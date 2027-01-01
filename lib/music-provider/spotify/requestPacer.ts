/**
 * Spreads out bursts of requests per API key, since Spotify rate limits bursts even
 * when the overall traffic is low. Requests a user waits for go before background work.
 */

import { REQUESTS_PER_SECOND, takeFromBudget } from '@/lib/music-provider/spotify/requestBudget';

export type RequestPriority = 'interactive' | 'background';

/**
 * Requests background work leaves over. Waiting users take every request that becomes
 * available, so the sync worker holds back even when they wait in the web server.
 */
const INTERACTIVE_RESERVE = 4;

type Lane = {
  waiting: Record<RequestPriority, Array<() => void>>;
  timer: ReturnType<typeof setTimeout> | null;
};

const lanes = new Map<string, Lane>();

function getLane(key: string): Lane {
  let lane = lanes.get(key);
  if (!lane) {
    lane = { waiting: { interactive: [], background: [] }, timer: null };
    lanes.set(key, lane);
  }
  return lane;
}

function takeNext(key: string, { waiting }: Lane): (() => void) | undefined {
  if (waiting.interactive.length > 0) {
    return takeFromBudget(key, 0) ? waiting.interactive.shift() : undefined;
  }
  if (waiting.background.length > 0) {
    return takeFromBudget(key, INTERACTIVE_RESERVE) ? waiting.background.shift() : undefined;
  }
  return undefined;
}

function startWaiting(key: string, lane: Lane): void {
  for (let start = takeNext(key, lane); start; start = takeNext(key, lane)) {
    start();
  }

  const isAnyoneWaiting = lane.waiting.interactive.length + lane.waiting.background.length > 0;
  if (isAnyoneWaiting && !lane.timer) {
    lane.timer = setTimeout(() => {
      lane.timer = null;
      startWaiting(key, lane);
    }, Math.ceil(1000 / REQUESTS_PER_SECOND));
  }
}

/** Resolves when a request with this API key may be sent. */
export function waitForTurn(key: string, priority: RequestPriority): Promise<void> {
  const lane = getLane(key);
  return new Promise((resolve) => {
    lane.waiting[priority].push(resolve);
    startWaiting(key, lane);
  });
}
