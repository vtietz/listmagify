/**
 * Liveness heartbeat for the sync worker container health check.
 *
 * Touches a file on a fixed interval; the health check fails when the file
 * goes stale, which means the event loop is blocked or the process is wedged.
 */
import { writeFileSync } from 'node:fs';

// Keep the default in sync with the sync-worker healthcheck in docker/docker-compose.prod.yml.
export const HEARTBEAT_FILE = process.env.SYNC_WORKER_HEARTBEAT_FILE || '/tmp/sync-worker-heartbeat';
const HEARTBEAT_INTERVAL_MS = 30_000;

let intervalId: ReturnType<typeof setInterval> | null = null;

function beat(): void {
  try {
    writeFileSync(HEARTBEAT_FILE, String(Date.now()));
  } catch (error) {
    console.warn('[sync-worker] heartbeat write failed', error);
  }
}

export function startHeartbeat(): void {
  if (intervalId) return;
  beat();
  intervalId = setInterval(beat, HEARTBEAT_INTERVAL_MS);
}

export function stopHeartbeat(): void {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
