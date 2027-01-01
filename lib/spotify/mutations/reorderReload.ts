/**
 * Moves show their result at once, without waiting for the server. Tracks moved elsewhere
 * in the meantime would stay unnoticed, and the next move would then pick the wrong track,
 * because providers move by position. So the tracks are loaded again once the user stops
 * moving them: one load for a whole series of moves.
 */

import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import type { MusicProviderId } from '@/lib/music-provider/types';
import { eventBus } from '@/lib/sync/eventBus';
import { updateBothSnapshotIds } from './helpers';

const RELOAD_DELAY_MS = 3000;
const PAGE_CHECK_INTERVAL_MS = 250;

type Reload = { queryClient: QueryClient; queryKey: QueryKey };
type PageLoad = Reload & { load: () => Promise<unknown>; isNeeded: boolean };

const waiting = new Map<string, { reload: Reload; timer: ReturnType<typeof setTimeout> | undefined }>();
const running = new Map<string, Reload>();
const waitingPages = new Set<PageLoad>();
const runningPages = new Set<PageLoad>();
let pageTimer: ReturnType<typeof setTimeout> | undefined;
let activeDrags = 0;

const getKey = ({ queryKey }: Reload) => JSON.stringify(queryKey);

async function run(reload: Reload): Promise<void> {
  // A change still being saved would be missing from the loaded tracks.
  if (reload.queryClient.isMutating() > 0) {
    wait(reload);
    return;
  }

  const key = getKey(reload);
  waiting.delete(key);
  running.set(key, reload);
  await reload.queryClient.invalidateQueries({ queryKey: reload.queryKey });
  if (running.get(key) === reload) running.delete(key);
}

/** Starts the delay (again). During a drag it only starts once the drag has ended. */
function wait(reload: Reload, delayMs = RELOAD_DELAY_MS): void {
  const key = getKey(reload);
  clearTimeout(waiting.get(key)?.timer);
  const timer = activeDrags > 0 ? undefined : setTimeout(() => void run(reload), delayMs);
  waiting.set(key, { reload, timer });
}

/** Loads a track list again right away, or after the drag if there is one. */
export function reloadOutsideDrag(queryClient: QueryClient, queryKey: QueryKey): void {
  wait({ queryClient, queryKey }, 0);
}

/** Starts the waiting page loads, unless a drag or an unsaved change is in the way. */
function startWaitingPages(): void {
  if (activeDrags > 0) return;
  for (const page of [...waitingPages]) {
    // The loaded page is added to the list as it was before, which would undo a move being saved.
    if (page.queryClient.isMutating() > 0) {
      pageTimer ??= setTimeout(() => {
        pageTimer = undefined;
        startWaitingPages();
      }, PAGE_CHECK_INTERVAL_MS);
      continue;
    }
    waitingPages.delete(page);
    runningPages.add(page);
    void page.load().finally(() => runningPages.delete(page));
  }
}

/**
 * Loads the next page of a track list now, or after the drag if there is one. A drag that
 * starts meanwhile cancels the page and has it loaded afterwards.
 *
 * Returns a function for when the caller no longer needs the page: a load already running
 * goes on, but is not repeated after a drag.
 */
export function loadPageOutsideDrag(page: Omit<PageLoad, 'isNeeded'>): () => void {
  const load: PageLoad = { ...page, isNeeded: true };
  waitingPages.add(load);
  startWaitingPages();
  return () => {
    load.isNeeded = false;
    waitingPages.delete(load);
  };
}

/**
 * Holds reloads and further pages back during a drag, which refers to tracks by their position in the
 * list. Returns a function to call when the drag has ended.
 */
export function holdReorderReloads(): () => void {
  activeDrags += 1;
  for (const { reload } of [...waiting.values()]) wait(reload);
  for (const [key, reload] of [...running]) {
    running.delete(key);
    void reload.queryClient.cancelQueries({ queryKey: reload.queryKey });
    wait(reload);
  }
  for (const page of [...runningPages]) {
    runningPages.delete(page);
    void page.queryClient.cancelQueries({ queryKey: page.queryKey });
    if (page.isNeeded) waitingPages.add(page);
  }

  return () => {
    activeDrags -= 1;
    for (const { reload } of [...waiting.values()]) wait(reload);
    startWaitingPages();
  };
}

/** Keeps the tracks as moved in the cache for now and has them loaded again later. */
export function finishReorder(
  queryClient: QueryClient,
  playlistId: string,
  providerId: MusicProviderId,
  snapshotId: string | null,
): void {
  if (snapshotId) {
    updateBothSnapshotIds(queryClient, playlistId, providerId, { snapshotId });
  }
  eventBus.emit('playlist:update', { playlistId, providerId, cause: 'reorder', isReloadScheduled: true });
  wait({ queryClient, queryKey: playlistTracksInfiniteByProvider(playlistId, providerId) });
}
