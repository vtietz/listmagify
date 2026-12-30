/**
 * DnD Mutation Handlers
 *
 * Extracted mutation logic from useDndOrchestrator for different drop scenarios.
 * Each handler returns true if the operation was handled, false otherwise.
 */

import type { Track } from '@/lib/music-provider/types';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { PanelConfig, TrackWithPositions } from '../model/types';
import { buildTracksWithPositions, getTrackPositions, isContiguousRange } from '../helpers';
import { logDebug } from '@/lib/utils/debug';

/**
 * Mutation functions passed from the hook
 */
export interface MutationHandlers {
  addTracks: {
    mutate: (params: {
      providerId?: MusicProviderId;
      playlistId: string;
      trackUris: string[];
      position: number;
    }, options?: { onSuccess?: () => void }) => void;
  };
  removeTracks: {
    mutate: (params: {
      providerId?: MusicProviderId;
      playlistId: string;
      tracks: TrackWithPositions[];
    }) => void;
  };
  reorderTracks: {
    mutate: (params: {
      providerId?: MusicProviderId;
      playlistId: string;
      fromIndex: number;
      toIndex: number;
      rangeLength?: number;
    }) => void;
  };
  moveTracks: {
    mutate: (params: {
      providerId?: MusicProviderId;
      playlistId: string;
      tracks: TrackWithPositions[];
      toIndex: number;
    }) => void;
  };
}

/**
 * Context for drop operations
 */
export interface DropContext {
  panels: PanelConfig[];
  mutations: MutationHandlers;
  selectedIndices: number[];
  orderedTracks: Track[];
  /** Optional callback to clear UI selection after drop (e.g., Last.fm selection) */
  clearSelection?: () => void;
}

/** Move a non-contiguous selection in front of `toIndex` within one playlist. */
function moveNonContiguousTracks(
  toIndex: number,
  dragTracks: Track[],
  providerId: MusicProviderId,
  playlistId: string,
  { mutations, orderedTracks }: DropContext
): void {
  logDebug('✅ REORDER non-contiguous:', dragTracks.map((t) => t.position), '→', toIndex);
  mutations.moveTracks.mutate({
    providerId,
    playlistId,
    tracks: buildTracksWithPositions(dragTracks, orderedTracks),
    toIndex,
  });
}

/**
 * Handle same panel, same playlist operations (always reorder/move)
 * Note: Intra-panel DND always moves items regardless of dndMode setting
 */
export function handleSamePanelDrop(
  effectiveMode: 'copy' | 'move',
  sourceIndex: number,
  targetIndex: number,
  dragTracks: Track[],
  dragTrackUris: string[],
  providerId: MusicProviderId,
  targetPlaylistId: string,
  context: DropContext
): boolean {
  const { mutations, selectedIndices, orderedTracks } = context;

  // Copy mode: add duplicates (should not happen for same panel, but keeping for safety)
  if (effectiveMode === 'copy') {
    logDebug('✅ COPY (add duplicate):', dragTrackUris.length, 'tracks →', targetIndex);
    mutations.addTracks.mutate({
      providerId,
      playlistId: targetPlaylistId,
      trackUris: dragTrackUris,
      position: targetIndex, // Use raw targetIndex for copy
    });
    return true;
  }

  // Move mode: reorder operations
  if (dragTracks.length === 1) {
    logDebug('✅ REORDER single:', sourceIndex, '→', targetIndex);
    console.debug('[DND] end: branch = single-item', {
      sourceIndex,
      targetIndex,
    });
    if (sourceIndex === targetIndex) return true;
    // Use raw targetIndex - the optimistic update in applyReorderToInfinitePages
    // already handles the insert position adjustment when moving forward
    mutations.reorderTracks.mutate({
      providerId,
      playlistId: targetPlaylistId,
      fromIndex: sourceIndex,
      toIndex: targetIndex,
    });
    return true;
  }

  const isContiguousSelection = isContiguousRange(dragTracks, orderedTracks);

  if (isContiguousSelection) {
    const indices =
      selectedIndices.length > 0
        ? selectedIndices.slice().sort((a, b) => a - b)
        : dragTracks
            .map((t) => orderedTracks.findIndex((ot) => (ot.id || ot.uri) === (t.id || t.uri)))
            .filter((i) => i >= 0)
            .sort((a, b) => a - b);

    // Use track positions (global playlist positions) not filtered indices
    const trackPositions = getTrackPositions(indices, orderedTracks);
    const fromIndex = trackPositions[0] ?? sourceIndex;
    const rangeLength = trackPositions.length || 1;

    logDebug('✅ REORDER contiguous:', trackPositions, '→', targetIndex, `(${rangeLength} tracks)`);
    console.debug('[DND] end: branch = contiguous', {
      fromIndex,
      toIndex: targetIndex,
      rangeLength,
      indices: trackPositions.slice(0, 25),
    });

    // Use raw targetIndex - the optimistic update in applyReorderToInfinitePages
    // already handles the insert position adjustment when moving forward
    mutations.reorderTracks.mutate({
      providerId,
      playlistId: targetPlaylistId,
      fromIndex,
      toIndex: targetIndex,
      rangeLength,
    });
    return true;
  }

  moveNonContiguousTracks(targetIndex, dragTracks, providerId, targetPlaylistId, context);
  return true;
}

/**
 * Handle cross-panel operations (same or different playlist)
 */
export function handleCrossPanelDrop(
  effectiveMode: 'copy' | 'move',
  sourceIndex: number,
  targetIndex: number,
  dragTracks: Track[],
  dragTrackUris: string[],
  sourceProviderId: MusicProviderId,
  targetProviderId: MusicProviderId,
  sourcePlaylistId: string,
  targetPlaylistId: string,
  sourcePanel: PanelConfig,
  context: DropContext
): boolean {
  const { mutations, selectedIndices, orderedTracks } = context;
  const isSamePlaylist = sourcePlaylistId === targetPlaylistId;

  logDebug('[DragEnd] Cross-panel operation:', {
    sourcePlaylistId,
    targetPlaylistId,
    sourceIsEditable: sourcePanel.isEditable,
    effectiveMode,
    samePlaylist: isSamePlaylist,
  });

  if (isSamePlaylist) {
    // Same playlist, different panels
    if (effectiveMode === 'copy') {
      logDebug('✅ COPY same playlist, cross-panel:', dragTrackUris.length, 'tracks →', targetIndex);
      mutations.addTracks.mutate({
        providerId: targetProviderId,
        playlistId: targetPlaylistId,
        trackUris: dragTrackUris,
        position: targetIndex, // Use raw targetIndex for copy (no adjustment needed)
      });
      return true;
    }

    // Move within same playlist across panels
    const isContiguousSelection = isContiguousRange(dragTracks, orderedTracks);

    if (isContiguousSelection && dragTracks.length > 1) {
      // Contiguous multi-track: use rangeLength reorder
      const indices =
        selectedIndices.length > 0
          ? selectedIndices.slice().sort((a, b) => a - b)
          : dragTracks
              .map((t) => orderedTracks.findIndex((ot) => (ot?.id || ot?.uri) === (t?.id || t?.uri)))
              .filter((i) => i >= 0)
              .sort((a, b) => a - b);

      const trackPositions = getTrackPositions(indices, orderedTracks);
      const fromIndex = trackPositions[0] ?? sourceIndex;
      const rangeLength = trackPositions.length || 1;

      logDebug('✅ REORDER cross-panel (contiguous):', trackPositions, '→', targetIndex, `(${rangeLength} tracks)`);
      // Use raw targetIndex - the optimistic update already handles the adjustment
      mutations.reorderTracks.mutate({
        providerId: targetProviderId,
        playlistId: targetPlaylistId,
        fromIndex,
        toIndex: targetIndex,
        rangeLength,
      });
    } else if (dragTracks.length > 1) {
      moveNonContiguousTracks(targetIndex, dragTracks, targetProviderId, targetPlaylistId, context);
    } else {
      logDebug('✅ REORDER cross-panel (single):', dragTracks.map((t) => t.position), '→', targetIndex);
      // Use raw targetIndex - the optimistic update already handles the adjustment
      mutations.reorderTracks.mutate({
        providerId: targetProviderId,
        playlistId: targetPlaylistId,
        fromIndex: sourceIndex,
        toIndex: targetIndex,
        rangeLength: 1,
      });
    }
    return true;
  }

  // Different playlists
  if (effectiveMode === 'copy') {
    // Copy to target at mouse position
    mutations.addTracks.mutate({
      providerId: targetProviderId,
      playlistId: targetPlaylistId,
      trackUris: dragTrackUris,
      position: targetIndex,
    });
  } else {
    // Move to target at mouse position
    mutations.addTracks.mutate(
      {
        providerId: targetProviderId,
        playlistId: targetPlaylistId,
        trackUris: dragTrackUris,
        position: targetIndex,
      },
      {
        onSuccess: () => {
          // Only remove from source if it's editable
          if (sourcePanel.isEditable) {
            // Build tracks with positions for precise removal (handles duplicate tracks)
            const tracksWithPositions = buildTracksWithPositions(dragTracks, orderedTracks);
            mutations.removeTracks.mutate({
              providerId: sourceProviderId,
              playlistId: sourcePlaylistId,
              tracks: tracksWithPositions,
            });
          }
        },
      }
    );
  }

  return true;
}
