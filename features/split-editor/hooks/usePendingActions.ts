'use client';

import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { Track } from '@/lib/music-provider/types';
import type { TrackPayload } from '@features/dnd/model/types';
import { useAddTracks } from '@/lib/spotify/playlistMutations';
import { PartialAddError } from '@/lib/spotify/mutations/partialAddError';
import { toast } from '@/lib/ui/toast';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { applyAddToInfinitePages, applyRemoveToInfinitePages, type InfiniteData } from '@/lib/dnd/sortUtils';
import { usePendingStateStore, toPendingTrackUri, type PendingTrack } from './state';
import { groupAdjacentPending, toProviderPosition } from './pendingInsertPlan';
import { getMatchEngine } from '@/lib/matching/matchEngine';
import type { MatchCandidate } from '@/lib/matching/providers';

type PlaylistTracksPage = {
  tracks: Track[];
  snapshotId: string;
  total: number;
  nextCursor: string | null;
};

interface EnqueuePendingParams {
  targetPlaylistId: string;
  targetProviderId: MusicProviderId;
  insertPosition: number;
  payloads: TrackPayload[];
}

interface MatchedInsert {
  pendingId: string;
  targetProviderId: MusicProviderId;
  targetPlaylistId: string;
  candidate: MatchCandidate;
  /** Alternatives to keep offering if the add fails */
  candidateOptions?: MatchCandidate[] | undefined;
}

/**
 * Tail of the running inserts per playlist. Shared by all hook instances, because every
 * track row has its own and positions are only correct if inserts don't overlap.
 */
const insertQueues = new Map<string, Promise<void>>();

function runInPlaylistQueue(queueKey: string, task: () => Promise<void>): Promise<void> {
  const previous = insertQueues.get(queueKey) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (insertQueues.get(queueKey) === next) {
        insertQueues.delete(queueKey);
      }
    });

  insertQueues.set(queueKey, next);
  return next;
}

/**
 * Pending tracks whose add request is running, and whether the user canceled them meanwhile.
 * They keep their place until the outcome is known, because the add may still succeed.
 */
const insertsInFlight = new Map<string, { canceled: boolean }>();

function getProviderPosition(playlistId: string, position: number): number {
  return toProviderPosition(position, usePendingStateStore.getState().getPendingForPlaylist(playlistId));
}

export function usePendingActions() {
  const queryClient = useQueryClient();
  const matchedInsertBufferRef = useRef<Map<string, MatchedInsert[]>>(new Map());
  const matchedInsertTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const addTracks = useAddTracks();
  const addPending = usePendingStateStore((state) => state.addPending);
  const markUnresolved = usePendingStateStore((state) => state.markUnresolved);
  const removePending = usePendingStateStore((state) => state.removePending);
  const discardPending = usePendingStateStore((state) => state.discardPending);

  const removePendingTrackFromCache = useCallback((params: {
    providerId: MusicProviderId;
    playlistId: string;
    pendingTrackId: string;
  }) => {
    if (!queryClient) {
      return;
    }

    const queryKey = playlistTracksInfiniteByProvider(params.playlistId, params.providerId);
    const pendingUri = toPendingTrackUri(params.pendingTrackId);

    queryClient.setQueryData(queryKey, (current: InfiniteData<PlaylistTracksPage> | undefined) => {
      if (!current) {
        return current;
      }

      return applyRemoveToInfinitePages(current, [pendingUri]);
    });
  }, [queryClient]);

  const findPendingById = useCallback((pendingId: string) => {
    const byPlaylist = usePendingStateStore.getState().byPlaylist;
    for (const playlistState of Object.values(byPlaylist)) {
      const pending = playlistState.pending.find((item) => item.tempId === pendingId);
      if (pending) {
        return pending;
      }
    }
    return undefined;
  }, []);

  const upsertPendingTrackInCache = useCallback((params: {
    providerId: MusicProviderId;
    playlistId: string;
    pendingTrackId: string;
    payload: TrackPayload;
    position: number;
  }) => {
    if (!queryClient) {
      return;
    }

    const queryKey = playlistTracksInfiniteByProvider(params.playlistId, params.providerId);
    const pendingUri = toPendingTrackUri(params.pendingTrackId);

    queryClient.setQueryData(queryKey, (current: InfiniteData<PlaylistTracksPage> | undefined) => {
      if (!current) {
        return current;
      }

      const syntheticTrack: Track = {
        id: null,
        uri: pendingUri,
        name: params.payload.title,
        artists: params.payload.artists,
        durationMs: Math.max(0, params.payload.durationSec * 1000),
        position: params.position,
        album: params.payload.album
          ? {
              name: params.payload.album,
              image: params.payload.coverUrl ? { url: params.payload.coverUrl } : null,
              releaseDate: params.payload.year ? String(params.payload.year) : null,
              releaseDatePrecision: params.payload.year ? 'year' : null,
            }
          : null,
      };

      return applyAddToInfinitePages(current, [syntheticTrack], params.position);
    });
  }, [queryClient]);

  const discardPendingTrack = useCallback((pending: PendingTrack) => {
    discardPending(pending.tempId);
    removePendingTrackFromCache({
      providerId: pending.targetProvider,
      playlistId: pending.targetPlaylistId,
      pendingTrackId: pending.tempId,
    });
  }, [discardPending, removePendingTrackFromCache]);

  const settleFailedInsert = useCallback((entry: MatchedInsert) => {
    const pending = findPendingById(entry.pendingId);
    if (pending && insertsInFlight.get(entry.pendingId)?.canceled) {
      discardPendingTrack(pending);
      return;
    }

    markUnresolved(entry.pendingId, 'Failed to add matched track', entry.candidate, entry.candidateOptions);
  }, [discardPendingTrack, findPendingById, markUnresolved]);

  const insertMatchedGroup = useCallback(async (group: MatchedInsert[]) => {
    // Read positions now: earlier inserts, new drops and cancellations may have changed them
    const active = group.flatMap((entry) => {
      const pending = findPendingById(entry.pendingId);
      return pending ? [{ ...entry, position: pending.position }] : [];
    });
    const first = active[0];
    if (!first) {
      return;
    }

    active.forEach((entry) => insertsInFlight.set(entry.pendingId, { canceled: false }));
    let addedCount = active.length;
    try {
      await addTracks.mutateAsync({
        providerId: first.targetProviderId,
        playlistId: first.targetPlaylistId,
        trackUris: active.map((entry) => entry.candidate.trackUri),
        position: getProviderPosition(first.targetPlaylistId, first.position),
      });
    } catch (error) {
      addedCount = error instanceof PartialAddError ? error.addedCount : 0;
    }

    active.slice(0, addedCount).forEach((entry) => removePending(entry.pendingId));
    active.slice(addedCount).forEach(settleFailedInsert);
    active.forEach((entry) => insertsInFlight.delete(entry.pendingId));
  }, [addTracks, findPendingById, removePending, settleFailedInsert]);

  const processMatchedInsertBatch = useCallback(async (batch: MatchedInsert[]) => {
    const positioned = batch.flatMap((entry) => {
      const pending = findPendingById(entry.pendingId);
      return pending ? [{ ...entry, tempId: entry.pendingId, position: pending.position }] : [];
    });

    for (const group of groupAdjacentPending(positioned)) {
      await insertMatchedGroup(group);
    }
  }, [findPendingById, insertMatchedGroup]);

  const enqueueMatchedInsert = useCallback((entry: MatchedInsert) => {
    const queueKey = `${entry.targetProviderId}:${entry.targetPlaylistId}`;
    const currentBatch = matchedInsertBufferRef.current.get(queueKey) ?? [];
    matchedInsertBufferRef.current.set(queueKey, [...currentBatch, entry]);

    const existingTimer = matchedInsertTimerRef.current.get(queueKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      matchedInsertTimerRef.current.delete(queueKey);
      const buffered = matchedInsertBufferRef.current.get(queueKey) ?? [];
      matchedInsertBufferRef.current.delete(queueKey);

      void runInPlaylistQueue(queueKey, () => processMatchedInsertBatch(buffered));
    }, 75);

    matchedInsertTimerRef.current.set(queueKey, timer);
  }, [processMatchedInsertBatch]);

  const enqueuePendingFromBrowseDrop = useCallback((params: EnqueuePendingParams): boolean => {
    if (params.payloads.length === 0) {
      return false;
    }

    const pendingTracks = addPending({
      targetPlaylistId: params.targetPlaylistId,
      targetProvider: params.targetProviderId,
      sourcePanel: 'browse',
      position: params.insertPosition,
      payloads: params.payloads,
    });

    pendingTracks.forEach((pendingTrack) => {
      upsertPendingTrackInCache({
        providerId: params.targetProviderId,
        playlistId: params.targetPlaylistId,
        pendingTrackId: pendingTrack.tempId,
        payload: pendingTrack.sourceMeta,
        position: pendingTrack.position,
      });
    });

    const engine = getMatchEngine();

    pendingTracks.forEach((pendingTrack) => {
      engine.enqueue({
        pendingId: pendingTrack.tempId,
        payload: pendingTrack.sourceMeta,
        targetProvider: params.targetProviderId,
        onMatched: async (candidate) => {
          if (!findPendingById(pendingTrack.tempId)) {
            return;
          }

          enqueueMatchedInsert({
            pendingId: pendingTrack.tempId,
            targetProviderId: params.targetProviderId,
            targetPlaylistId: params.targetPlaylistId,
            candidate,
          });
        },
        onNeedsManualCheck: (candidate, candidates) => {
          if (!findPendingById(pendingTrack.tempId)) {
            return;
          }
          markUnresolved(pendingTrack.tempId, 'Needs manual review', candidate, candidates);
        },
        onUnresolved: (reason, candidates) => {
          if (!findPendingById(pendingTrack.tempId)) {
            return;
          }
          markUnresolved(
            pendingTrack.tempId,
            reason,
            candidates?.[0],
            candidates,
          );
        },
        onError: () => {
          if (!findPendingById(pendingTrack.tempId)) {
            return;
          }
          markUnresolved(pendingTrack.tempId, 'Matching request failed');
        },
      });
    });

    return true;
  }, [
    addPending,
    markUnresolved,
    upsertPendingTrackInCache,
    findPendingById,
    enqueueMatchedInsert,
  ]);

  const cancelPendingById = useCallback((pendingId: string) => {
    const pending = findPendingById(pendingId);
    if (!pending) {
      return;
    }

    const inFlight = insertsInFlight.get(pendingId);
    if (inFlight) {
      inFlight.canceled = true;
      toast.info('This track is already being added');
      return;
    }

    getMatchEngine().cancel(pendingId);
    discardPendingTrack(pending);
  }, [findPendingById, discardPendingTrack]);

  const resolvePendingWithCandidate = useCallback(async (pendingId: string, candidate: MatchCandidate) => {
    const pending = findPendingById(pendingId);
    if (!pending) {
      return;
    }

    getMatchEngine().cancel(pendingId);

    await runInPlaylistQueue(`${pending.targetProvider}:${pending.targetPlaylistId}`, () => insertMatchedGroup([{
      pendingId,
      targetProviderId: pending.targetProvider,
      targetPlaylistId: pending.targetPlaylistId,
      candidate,
      candidateOptions: pending.candidateOptions,
    }]));
  }, [findPendingById, insertMatchedGroup]);

  return {
    enqueuePendingFromBrowseDrop,
    cancelPendingById,
    resolvePendingWithCandidate,
  };
}
