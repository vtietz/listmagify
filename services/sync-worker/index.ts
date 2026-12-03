/**
 * Standalone sync worker process.
 *
 * Runs the background sync scheduler and token keepalive loop
 * as a long-lived Node.js process, separate from the Next.js web server.
 *
 * Usage:
 *   Development: pnpm exec tsx services/sync-worker/index.ts
 *   Production:  node dist/services/sync-worker/index.js
 */

import { startScheduler, stopScheduler } from '@/lib/sync/scheduler';
import { startTokenKeepaliveLoop, stopTokenKeepaliveLoop } from '@/lib/auth/tokenKeepalive';
import { startPreviewWorkerLoop, stopPreviewWorkerLoop } from '@/lib/sync/previewWorker';
import { warnIfTokenEncryptionMissing } from '@/lib/auth/tokenEncryption';
import { startHeartbeat, stopHeartbeat } from './heartbeat';

function main(): void {
  warnIfTokenEncryptionMissing('sync-worker');

  console.debug('[sync-worker] starting', {
    SYNC_SCHEDULER_ENABLED: process.env.SYNC_SCHEDULER_ENABLED,
    TOKEN_KEEPALIVE_ENABLED: process.env.TOKEN_KEEPALIVE_ENABLED,
  });

  let started = false;

  if (process.env.SYNC_SCHEDULER_ENABLED === 'true') {
    startScheduler();
    started = true;
  }

  if (process.env.TOKEN_KEEPALIVE_ENABLED === 'true') {
    startTokenKeepaliveLoop();
    started = true;
  }

  if (process.env.SYNC_PREVIEW_WORKER_ENABLED !== 'false') {
    startPreviewWorkerLoop();
    started = true;
  }

  if (!started) {
    console.warn('[sync-worker] nothing enabled (set SYNC_SCHEDULER_ENABLED=true and/or TOKEN_KEEPALIVE_ENABLED=true)');
    process.exit(0);
  }

  startHeartbeat();
  console.debug('[sync-worker] running');
}

function shutdown(): void {
  console.debug('[sync-worker] shutting down...');
  stopScheduler();
  stopTokenKeepaliveLoop();
  stopPreviewWorkerLoop();
  stopHeartbeat();

  // Give in-flight operations a grace period, then exit
  setTimeout(() => {
    console.debug('[sync-worker] exit');
    process.exit(0);
  }, 2000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main();
