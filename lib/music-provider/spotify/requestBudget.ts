/**
 * Counts how many requests an API key may send right now.
 *
 * Kept in the auth database, because the web server and the sync worker use the same keys
 * and Spotify sees their requests as one burst. When the database is not available, each
 * process counts on its own.
 */

import { getAuthDb } from '@/lib/auth/tokenDb';

export const REQUESTS_PER_SECOND = 8;
const BURST_SIZE = 16;

type Budget = { available: number; refilledAt: number };

const localBudgets = new Map<string, Budget>();

/** The budget after one more request, or null when fewer than `reserve` would be left. */
function spend(budget: Budget | undefined, reserve: number): Budget | null {
  const now = Date.now();
  // A time in the future means the clock was set back: start over instead of waiting for it.
  const isUsable = budget !== undefined && budget.refilledAt <= now;
  const available = isUsable
    ? Math.min(BURST_SIZE, budget.available + ((now - budget.refilledAt) / 1000) * REQUESTS_PER_SECOND)
    : BURST_SIZE;
  return available < 1 + reserve ? null : { available: available - 1, refilledAt: now };
}

function takeShared(key: string, reserve: number): boolean {
  const db = getAuthDb();
  // Immediate, so the other process cannot spend the same request between read and write
  return db.transaction(() => {
    const budget = db
      .prepare('SELECT available, refilled_at AS refilledAt FROM request_budgets WHERE credential_key = ?')
      .get(key) as Budget | undefined;
    const next = spend(budget, reserve);
    if (!next) return false;

    db.prepare(`
      INSERT INTO request_budgets (credential_key, available, refilled_at) VALUES (?, ?, ?)
      ON CONFLICT(credential_key) DO UPDATE SET available = excluded.available, refilled_at = excluded.refilled_at
    `).run(key, next.available, next.refilledAt);
    return true;
  }).immediate();
}

function takeLocal(key: string, reserve: number): boolean {
  const next = spend(localBudgets.get(key), reserve);
  if (!next) return false;
  localBudgets.set(key, next);
  return true;
}

/** Takes one request from the key's budget if at least `reserve` others are left. */
export function takeFromBudget(key: string, reserve: number): boolean {
  try {
    return takeShared(key, reserve);
  } catch (error) {
    console.debug('[request-budget] database not available', error);
    return takeLocal(key, reserve);
  }
}
