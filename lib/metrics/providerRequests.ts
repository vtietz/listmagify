/**
 * Counts the requests sent to provider APIs per hour and endpoint. Providers do not
 * publish their quotas, so this is the only way to see what uses them up.
 */

import { execute, queryAll } from './db';

const RETENTION_DAYS = 30;

export type ProviderRequest = {
  provider: string;
  /** 'interactive' or 'background' */
  source: string;
  /** Method and path without IDs, e.g. "GET /playlists/{id}/items" */
  endpoint: string;
  /** Entries requested by ID; Spotify charges some endpoints per entry */
  itemCount: number;
  isRateLimited: boolean;
};

export type ProviderRequestStats = {
  provider: string;
  source: string;
  endpoint: string;
  currentHour: number;
  lastDay: number;
  itemsLastDay: number;
  rateLimitedLastDay: number;
};

let prunedDay = '';

function toHour(date: Date): string {
  return date.toISOString().slice(0, 13);
}

function hoursAgo(hours: number): string {
  return toHour(new Date(Date.now() - hours * 60 * 60 * 1000));
}

function pruneOncePerDay(): void {
  const today = new Date().toISOString().slice(0, 10);
  if (prunedDay === today) return;
  prunedDay = today;
  execute('DELETE FROM provider_requests WHERE hour < ?', [hoursAgo(RETENTION_DAYS * 24)]);
}

/** Never throws: counting must not break the request it counts. */
export function countProviderRequest(request: ProviderRequest): void {
  try {
    pruneOncePerDay();
    execute(
      `INSERT INTO provider_requests (hour, provider, source, endpoint, requests, items, rate_limited)
       VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(hour, provider, source, endpoint) DO UPDATE SET
         requests = requests + 1,
         items = items + excluded.items,
         rate_limited = rate_limited + excluded.rate_limited`,
      [
        toHour(new Date()),
        request.provider,
        request.source,
        request.endpoint,
        request.itemCount,
        request.isRateLimited ? 1 : 0,
      ],
    );
  } catch (error) {
    console.warn('[metrics] failed to count provider request', error);
  }
}

/** Requests per endpoint in clock hours: the current one, and the last 24 including it. */
export function getProviderRequestStats(): ProviderRequestStats[] {
  return queryAll<ProviderRequestStats>(
    `SELECT provider, source, endpoint,
       SUM(CASE WHEN hour = ? THEN requests ELSE 0 END) AS currentHour,
       SUM(requests) AS lastDay,
       SUM(items) AS itemsLastDay,
       SUM(rate_limited) AS rateLimitedLastDay
     FROM provider_requests
     WHERE hour >= ?
     GROUP BY provider, source, endpoint
     ORDER BY lastDay DESC`,
    [hoursAgo(0), hoursAgo(23)],
  );
}
