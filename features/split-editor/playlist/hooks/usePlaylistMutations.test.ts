import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { Track } from '@/lib/music-provider/types';

const removeMutate = vi.fn();
const reorderMutate = vi.fn();

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ getQueryData: vi.fn() }),
}));

vi.mock('@/lib/spotify/playlistMutations', () => ({
  useRemoveTracks: () => ({ mutate: removeMutate, isPending: false }),
  useReorderAllTracks: () => ({ mutate: vi.fn(), isPending: false }),
  useReorderTracks: () => ({ mutate: reorderMutate, isPending: false }),
}));

vi.mock('./useSequentialMoves', () => ({
  useSequentialMoves: () => ({ state: { isMoving: false }, executeMoves: vi.fn(), cancel: vi.fn() }),
}));

import { usePlaylistMutations } from './usePlaylistMutations';

function createTrack(id: string, position: number): Track {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: `Track ${id}`,
    artists: ['Artist'],
    artistObjects: [{ id: null, name: 'Artist' }],
    durationMs: 180000,
    position,
  };
}

const tracks = [createTrack('a', 0), createTrack('b', 1), createTrack('c', 2), createTrack('d', 3)];

function setup(selectedKeys: string[], bounds: { firstPosition: number; lastPosition: number } | null) {
  const setSelection = vi.fn();
  const { result } = renderHook(() =>
    usePlaylistMutations({
      playlistId: 'pl-1',
      providerId: 'spotify',
      panelId: 'panel-1',
      isEditable: true,
      snapshotId: 'snap-1',
      filteredTracks: tracks,
      sortedTracks: tracks,
      tracks,
      selection: new Set(selectedKeys),
      setSelection,
      setSort: vi.fn(),
      getSelectionBounds: () => (bounds
        ? { firstIndex: bounds.firstPosition, lastIndex: bounds.lastPosition, ...bounds }
        : null),
    })
  );
  return { result, setSelection };
}

describe('usePlaylistMutations row-scoped actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handleRemoveTrack removes the given track without any selection', () => {
    const { result } = setup([], null);

    result.current.handleRemoveTrack(tracks[2]!, 2);

    expect(removeMutate).toHaveBeenCalledWith(
      {
        playlistId: 'pl-1',
        providerId: 'spotify',
        tracks: [{ uri: 'spotify:track:c', positions: [2] }],
        snapshotId: 'snap-1',
      },
      expect.any(Object),
    );
  });

  it('handleRemoveTrack ignores a selection of other tracks', () => {
    const { result } = setup(['a::0', 'b::1'], { firstPosition: 0, lastPosition: 1 });

    result.current.handleRemoveTrack(tracks[3]!, 3);

    expect(removeMutate).toHaveBeenCalledTimes(1);
    expect(removeMutate.mock.calls[0]![0].tracks).toEqual([{ uri: 'spotify:track:d', positions: [3] }]);
  });

  it('handleDeleteSelected still does nothing without a selection', () => {
    const { result } = setup([], null);

    result.current.handleDeleteSelected();

    expect(removeMutate).not.toHaveBeenCalled();
  });

  it('buildTrackReorderActions moves only the clicked track despite a multi-selection', () => {
    const { result } = setup(['a::0', 'b::1'], { firstPosition: 0, lastPosition: 1 });

    result.current.buildTrackReorderActions(3).onMoveUp?.();

    expect(reorderMutate).toHaveBeenCalledWith(
      expect.objectContaining({ fromIndex: 3, toIndex: 2, rangeLength: 1 }),
    );
  });

  it('buildReorderActions still moves the whole selection range', () => {
    const { result } = setup(['b::1', 'c::2'], { firstPosition: 1, lastPosition: 2 });

    result.current.buildReorderActions(1).onMoveUp?.();

    expect(reorderMutate).toHaveBeenCalledWith(
      expect.objectContaining({ fromIndex: 1, toIndex: 0, rangeLength: 2 }),
    );
  });
});
