/**
 * Remembers which endpoints are blocked by a used-up quota.
 *
 * Stored in the auth database because the web server and the sync worker both open it,
 * so they share the blocks and keep them over restarts. When the database is not
 * available, blocks only last as long as the process.
 */

import { createHash } from 'crypto';
import { getAuthDb } from '@/lib/auth/tokenDb';

const blockedUntilByKey = new Map<string, number>();

/** Changes with the configured API key, so a new key does not inherit the blocks of the old one. */
function getAppKey(): string {
  return createHash('sha256').update(process.env.SPOTIFY_CLIENT_ID ?? '').digest('base64url').slice(0, 16);
}

function withDb<T>(run: (db: ReturnType<typeof getAuthDb>) => T, fallback: T): T {
  try {
    return run(getAuthDb());
  } catch (error) {
    console.debug('[quota-blocks] database not available', error);
    return fallback;
  }
}

export function buildQuotaKey(providerId: string, credentialId: string, method: string, endpoint: string): string {
  return `${providerId}:${credentialId}:${method}:${endpoint}`;
}

export function saveQuotaBlock(quotaKey: string, blockedUntil: number): void {
  const now = Date.now();
  for (const [key, until] of blockedUntilByKey) {
    if (until <= now) blockedUntilByKey.delete(key);
  }
  blockedUntilByKey.set(quotaKey, blockedUntil);

  withDb((db) => {
    db.prepare('DELETE FROM quota_blocks WHERE blocked_until <= ?').run(now);
    db.prepare(`
      INSERT INTO quota_blocks (app_key, quota_key, blocked_until) VALUES (?, ?, ?)
      ON CONFLICT(app_key, quota_key) DO UPDATE SET blocked_until = excluded.blocked_until
    `).run(getAppKey(), quotaKey, Math.ceil(blockedUntil));
  }, undefined);
}

/** Milliseconds until requests with this key are allowed again, 0 when they are. */
export function getQuotaBlockMs(quotaKey: string): number {
  const stored = withDb((db) => {
    const row = db
      .prepare('SELECT blocked_until AS blockedUntil FROM quota_blocks WHERE app_key = ? AND quota_key = ?')
      .get(getAppKey(), quotaKey) as { blockedUntil: number } | undefined;
    return row?.blockedUntil ?? 0;
  }, 0);

  return Math.max(0, stored - Date.now(), (blockedUntilByKey.get(quotaKey) ?? 0) - Date.now());
}

/** Milliseconds until none of the endpoints is blocked for this API key. */
export function getLongestQuotaBlockMs(
  providerId: string,
  credentialId: string,
  endpoints: ReadonlyArray<{ method: string; path: string }>,
): number {
  return endpoints.reduce(
    (longest, { method, path }) => Math.max(
      longest,
      getQuotaBlockMs(buildQuotaKey(providerId, credentialId, method, path)),
    ),
    0,
  );
}
