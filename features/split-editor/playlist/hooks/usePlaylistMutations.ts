/**
 * Hook for playlist mutations (remove, reorder, save order).
 */

'use client';

import { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getTrackSelectionKey } from '@/lib/dnd/selection';
import {
  useRemoveTracks,
  useReorderAllTracks,
  useReorderTracks,
} from '@/lib/spotify/playlistMutations';
import { getPendingIdFromUri } from '@features/split-editor/hooks/state';
import { savesOrderInPlace } from '@/lib/music-provider/capabilities';
import { toast } from '@/lib/ui/toast';
import { isReAddableUri } from '@/lib/music-provider/playlistEntries';
import { useSequentialMoves } from './useSequentialMoves';
import { computeMovePlan, type MovePlan } from '@/lib/utils/reorderMoves';
import type { Track } from '@/lib/music-provider/types';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { SortKey, SortDirection } from '@features/split-editor/playlist/hooks/usePlaylistSort';

interface UsePlaylistMutationsOptions {
  playlistId: string | null | undefined;
  providerId: MusicProviderId;
  panelId: string;
  isEditable: boolean;
  snapshotId: string | undefined;
  filteredTracks: Track[];
  sortedTracks: Track[];
  tracks: Track[];
  /** Every playlist track is loaded and no refetch is running */
  isFullyLoaded: boolean;
  selection: Set<string>;
  setSelection: (panelId: string, keys: string[]) => void;
  setSort: (panelId: string, key: SortKey, direction: SortDirection) => void;
  getSelectionBounds: () => {
    firstIndex: number;
    lastIndex: number;
    firstPosition: number;
    lastPosition: number;
  } | null;
}

type ReorderWindow = {
  fromIndex: number;
  rangeLength: number;
  lastIndex: number;
};

function getReorderWindow(
  trackPosition: number,
  bounds: ReturnType<UsePlaylistMutationsOptions['getSelectionBounds']>,
  selectionSize: number
): ReorderWindow {
  const hasMultiSelection = Boolean(bounds) && selectionSize > 1;
  const fromIndex = hasMultiSelection && bounds ? bounds.firstPosition : trackPosition;
  const rangeLength = hasMultiSelection && bounds ? bounds.lastPosition - bounds.firstPosition + 1 : 1;
  const lastIndex = fromIndex + rangeLength - 1;

  return { fromIndex, rangeLength, lastIndex };
}

function getTotalTracks(filteredTracks: Track[], tracksLength: number): number {
  const hasStablePositions = filteredTracks.some((t) => typeof t?.position === 'number');
  return hasStablePositions ? tracksLength : filteredTracks.length;
}

function canMoveBelowPlayPosition({
  playPosition,
  totalTracks,
  fromIndex,
  lastIndex,
}: {
  playPosition: number | undefined;
  totalTracks: number;
  fromIndex: number;
  lastIndex: number;
}) {
  if (typeof playPosition !== 'number') {
    return false;
  }

  if (playPosition < 0 || playPosition >= totalTracks) {
    return false;
  }

  return !(playPosition >= fromIndex && playPosition <= lastIndex);
}

function getMoveBelowTargetIndex(playPosition: number, fromIndex: number, rangeLength: number): number {
  const targetFirstIndex =
    playPosition < fromIndex
      ? playPosition + 1
      : playPosition - rangeLength + 1;

  if (targetFirstIndex > fromIndex) {
    return targetFirstIndex + rangeLength;
  }

  return targetFirstIndex;
}

export function usePlaylistMutations({
  playlistId,
  providerId,
  panelId,
  isEditable,
  snapshotId,
  filteredTracks,
  sortedTracks,
  tracks,
  isFullyLoaded,
  selection,
  setSelection,
  setSort,
  getSelectionBounds,
}: UsePlaylistMutationsOptions) {
  const queryClient = useQueryClient();
  const removeTracks = useRemoveTracks();
  const reorderAllTracks = useReorderAllTracks();
  const reorderTracks = useReorderTracks();
  const sequentialMoves = useSequentialMoves();

  // Save order dialog state
  const [saveOrderDialogOpen, setSaveOrderDialogOpen] = useState(false);
  const [movePlan, setMovePlan] = useState<MovePlan | null>(null);

  // Delete selected tracks
  const handleDeleteSelected = useCallback(() => {
    if (!playlistId || selection.size === 0) return;
    const uriToPositions = new Map<string, number[]>();
    filteredTracks.forEach((track: Track, index: number) => {
      const key = getTrackSelectionKey(track, index);
      if (selection.has(key)) {
        const position = track.position ?? index;
        const positions = uriToPositions.get(track.uri) || [];
        positions.push(position);
        uriToPositions.set(track.uri, positions);
      }
    });

    const tracksToRemove: Array<{ uri: string; positions: number[] }> = [];
    uriToPositions.forEach((positions, uri) => {
      tracksToRemove.push({ uri, positions });
    });

    if (tracksToRemove.length === 0) return;
    const mutationParams = snapshotId
      ? { playlistId, providerId, tracks: tracksToRemove, snapshotId }
      : { playlistId, providerId, tracks: tracksToRemove };

    removeTracks.mutate(mutationParams, {
      onSuccess: () => setSelection(panelId, []),
    });
  }, [
    playlistId,
    providerId,
    selection,
    filteredTracks,
    removeTracks,
    snapshotId,
    panelId,
    setSelection,
  ]);

  // Remove one specific track (row context menu): independent of selection.
  const handleRemoveTrack = useCallback((track: Track, position: number) => {
    if (!playlistId) return;
    const tracksToRemove = [{ uri: track.uri, positions: [position] }];
    const mutationParams = snapshotId
      ? { playlistId, providerId, tracks: tracksToRemove, snapshotId }
      : { playlistId, providerId, tracks: tracksToRemove };

    // Positions shift after a removal, so position-based selection keys go stale.
    removeTracks.mutate(mutationParams, {
      onSuccess: () => setSelection(panelId, []),
    });
  }, [playlistId, providerId, snapshotId, removeTracks, panelId, setSelection]);

  // Delete handler that auto-selects next track after deletion
  const handleDeleteWithAutoSelect = useCallback(
    (nextIndexToSelect: number | null) => {
      if (!playlistId || selection.size === 0) return;
      const uriToPositions = new Map<string, number[]>();
      filteredTracks.forEach((track: Track, index: number) => {
        const key = getTrackSelectionKey(track, index);
        if (selection.has(key)) {
          const position = track.position ?? index;
          const positions = uriToPositions.get(track.uri) || [];
          positions.push(position);
          uriToPositions.set(track.uri, positions);
        }
      });

      const tracksToRemove: Array<{ uri: string; positions: number[] }> = [];
      uriToPositions.forEach((positions, uri) => {
        tracksToRemove.push({ uri, positions });
      });

      if (tracksToRemove.length === 0) return;
      const mutationParams = snapshotId
        ? { playlistId, providerId, tracks: tracksToRemove, snapshotId }
        : { playlistId, providerId, tracks: tracksToRemove };

      removeTracks.mutate(mutationParams, {
        onSuccess: () => {
          if (nextIndexToSelect !== null && nextIndexToSelect >= 0) {
            setTimeout(() => {
              const newTracks = queryClient.getQueryData<{
                pages: Array<{ items: Track[] }>;
              }>(['playlist', providerId, playlistId, 'tracks']);
              const allTracks = newTracks?.pages?.flatMap((p) => p.items) || [];
              if (allTracks.length > 0 && nextIndexToSelect < allTracks.length) {
                const trackToSelect = allTracks[nextIndexToSelect];
                if (trackToSelect) {
                  const newKey = getTrackSelectionKey(
                    trackToSelect,
                    nextIndexToSelect
                  );
                  setSelection(panelId, [newKey]);
                }
              } else if (allTracks.length > 0) {
                const lastIndex = allTracks.length - 1;
                const trackToSelect = allTracks[lastIndex];
                if (trackToSelect) {
                  const newKey = getTrackSelectionKey(trackToSelect, lastIndex);
                  setSelection(panelId, [newKey]);
                }
              } else {
                setSelection(panelId, []);
              }
            }, 100);
          } else {
            setSelection(panelId, []);
          }
        },
      });
    },
    [
      playlistId,
      providerId,
      selection,
      filteredTracks,
      removeTracks,
      snapshotId,
      panelId,
      setSelection,
      queryClient,
    ]
  );

  // Pending rows are placeholders for tracks that are not in the playlist yet.
  const tracksToSave = useMemo(
    () => sortedTracks.filter((track) => getPendingIdFromUri(track.uri) === null),
    [sortedTracks]
  );
  const unreplaceableCount = useMemo(
    () => tracksToSave.filter((track) => !isReAddableUri(track.uri, providerId)).length,
    [tracksToSave, providerId]
  );

  // Saving an incomplete track list would truncate or scramble the playlist.
  const canSaveNow = useCallback((): boolean => {
    if (isFullyLoaded) return true;
    toast.info('Not all tracks are loaded yet. Wait for loading to finish or reload the playlist.');
    return false;
  }, [isFullyLoaded]);

  // Replace all tracks (fast, resets added_at)
  const handleSaveWithReplace = useCallback(() => {
    if (!playlistId || !isEditable) return;
    setSaveOrderDialogOpen(false);
    if (!canSaveNow()) return;

    if (unreplaceableCount > 0) {
      toast.error(
        `Order not saved: replacing would remove ${unreplaceableCount} local or unavailable track${unreplaceableCount > 1 ? 's' : ''}.`
      );
      return;
    }

    // Result toasts are shown by useReorderAllTracks
    reorderAllTracks.mutate(
      {
        playlistId,
        providerId,
        trackUris: tracksToSave.map((track) => track.uri),
        // Tells duplicates of a track apart
        ...(computeMovePlan(tracksToSave) ? { positions: tracksToSave.map((track) => track.position!) } : {}),
      },
      { onSuccess: () => setSort(panelId, 'position', 'asc') }
    );
  }, [
    panelId,
    playlistId,
    providerId,
    isEditable,
    canSaveNow,
    unreplaceableCount,
    tracksToSave,
    reorderAllTracks,
    setSort,
  ]);

  // Plan from the tracks currently shown; reports why nothing can be saved.
  const planSave = useCallback((): MovePlan | null => {
    if (!canSaveNow()) return null;

    const plan = computeMovePlan(tracksToSave);
    if (!plan) {
      toast.error('Could not determine the current order. Reload the playlist and try again.');
      return null;
    }

    if (plan.totalMoves === 0) {
      toast.info('Playlist is already saved in this order');
      return null;
    }

    return plan;
  }, [canSaveNow, tracksToSave]);

  const executeMoves = useCallback(async (plan: MovePlan) => {
    if (!playlistId) return;

    const expectedUris = [...tracksToSave]
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((track) => track.uri);
    const success = await sequentialMoves.execute({ playlistId, providerId, expectedUris, moves: plan.moves });
    if (success) {
      setSort(panelId, 'position', 'asc');
      setMovePlan(null);
    }
  }, [playlistId, providerId, panelId, tracksToSave, sequentialMoves, setSort]);

  // Sequential moves (slower, preserves added_at). Re-planned on confirm because the
  // playlist may have been refetched while the dialog was open.
  const handleSaveWithPreserveDates = useCallback(async () => {
    if (!playlistId || !isEditable) return;
    setSaveOrderDialogOpen(false);

    const plan = planSave();
    if (plan) await executeMoves(plan);
  }, [playlistId, isEditable, planSave, executeMoves]);

  // Cancel in-progress sequential moves
  const handleCancelMoves = useCallback(() => {
    sequentialMoves.cancel();
  }, [sequentialMoves]);

  // Save current sorted order — auto-detect whether to show dialog
  const handleSaveCurrentOrder = useCallback(() => {
    if (!playlistId || !isEditable) return;

    const plan = planSave();
    if (!plan) return;

    // Dates are kept either way, so there is nothing to ask
    if (savesOrderInPlace(providerId)) {
      handleSaveWithReplace();
      return;
    }

    // Few moves — preserve dates without asking
    if (plan.totalMoves <= 2) {
      void executeMoves(plan);
      return;
    }

    setMovePlan(plan);
    setSaveOrderDialogOpen(true);
  }, [playlistId, providerId, isEditable, planSave, executeMoves, handleSaveWithReplace]);

  // Build reorder actions for a contiguous range starting at fromIndex
  const createReorderActions = useCallback(
    ({ fromIndex, rangeLength, lastIndex }: ReorderWindow, playPosition?: number) => {
      if (!playlistId || !isEditable) return {};

      const totalTracks = getTotalTracks(filteredTracks, tracks.length);
      const canMoveBelow = canMoveBelowPlayPosition({
        playPosition,
        totalTracks,
        fromIndex,
        lastIndex,
      });

      const makeReorderAction = (toIndex: number) => () => {
        reorderTracks.mutate({
          playlistId,
          providerId,
          fromIndex,
          toIndex,
          rangeLength,
        });
      };

      const actions: {
        onMoveUp?: () => void;
        onMoveDown?: () => void;
        onMoveToTop?: () => void;
        onMoveToBottom?: () => void;
        onMoveBelowPlayPosition?: () => void;
      } = {};

      if (fromIndex > 0) {
        actions.onMoveUp = makeReorderAction(fromIndex - 1);
        actions.onMoveToTop = makeReorderAction(0);
      }

      if (lastIndex < totalTracks - 1) {
        actions.onMoveDown = makeReorderAction(fromIndex + rangeLength + 1);
        actions.onMoveToBottom = makeReorderAction(totalTracks);
      }

      if (canMoveBelow && typeof playPosition === 'number') {
        actions.onMoveBelowPlayPosition = () => {
          const targetFirstIndex =
            playPosition < fromIndex ? playPosition + 1 : playPosition - rangeLength + 1;
          if (targetFirstIndex === fromIndex) {
            return;
          }

          const toIndex = getMoveBelowTargetIndex(playPosition, fromIndex, rangeLength);

          reorderTracks.mutate({
            playlistId,
            providerId,
            fromIndex,
            toIndex,
            rangeLength,
          });
        };
      }

      return actions;
    },
    [
      playlistId,
      providerId,
      isEditable,
      filteredTracks,
      tracks.length,
      reorderTracks,
    ]
  );

  // Reorder actions for the current selection (selection menu)
  const buildReorderActions = useCallback(
    (trackPosition: number, playPosition?: number) => (
      createReorderActions(getReorderWindow(trackPosition, getSelectionBounds(), selection.size), playPosition)
    ),
    [createReorderActions, getSelectionBounds, selection.size],
  );

  // Reorder actions for a single track (row context menu): ignores selection
  const buildTrackReorderActions = useCallback(
    (trackPosition: number, playPosition?: number) => (
      createReorderActions(getReorderWindow(trackPosition, null, 0), playPosition)
    ),
    [createReorderActions],
  );

  return {
    removeTracks,
    reorderAllTracks,
    reorderTracks,
    handleDeleteSelected,
    handleRemoveTrack,
    handleDeleteWithAutoSelect,
    handleSaveCurrentOrder,
    buildReorderActions,
    buildTrackReorderActions,
    isSavingOrder: reorderAllTracks.isPending || sequentialMoves.state.isMoving,

    // Preserve dates flow
    saveOrderDialogOpen,
    setSaveOrderDialogOpen,
    movePlan,
    unreplaceableCount,
    sequentialMoveState: sequentialMoves.state,
    handleSaveWithReplace,
    handleSaveWithPreserveDates,
    handleCancelMoves,
  };
}
