import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';

const removeMutate = vi.fn();
const reorderMutate = vi.fn();
const reorderAllMutate = vi.fn();
const executeMoves = vi.fn();
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));

vi.mock('@/lib/ui/toast', () => ({ toast }));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ getQueryData: vi.fn() }),
}));

vi.mock('@/lib/spotify/playlistMutations', () => ({
  useRemoveTracks: () => ({ mutate: removeMutate, isPending: false }),
  useReorderAllTracks: () => ({ mutate: reorderAllMutate, isPending: false }),
  useReorderTracks: () => ({ mutate: reorderMutate, isPending: false }),
}));

vi.mock('./useSequentialMoves', () => ({
  useSequentialMoves: () => ({ state: { isMoving: false }, execute: executeMoves, cancel: vi.fn() }),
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
      isFullyLoaded: true,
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

describe('usePlaylistMutations save current order', () => {
  const [a, b, c, d] = tracks as [Track, Track, Track, Track];
  const reversed = [d, c, b, a];

  function setupSave(
    sortedTracks: Track[],
    options: { providerId?: MusicProviderId; isFullyLoaded?: boolean } = {},
  ) {
    const setSort = vi.fn();
    const { result } = renderHook(() =>
      usePlaylistMutations({
        playlistId: 'pl-1',
        providerId: options.providerId ?? 'spotify',
        panelId: 'panel-1',
        isEditable: true,
        snapshotId: undefined, // Spotify's items endpoint does not return one
        filteredTracks: sortedTracks,
        sortedTracks,
        tracks: sortedTracks,
        isFullyLoaded: options.isFullyLoaded ?? true,
        selection: new Set<string>(),
        setSelection: vi.fn(),
        setSort,
        getSelectionBounds: () => null,
      })
    );
    return { result, setSort };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    executeMoves.mockResolvedValue(true);
  });

  it('asks how to save a freshly loaded Spotify playlist, then moves tracks', async () => {
    const { result, setSort } = setupSave(reversed);

    act(() => result.current.handleSaveCurrentOrder());
    expect(result.current.saveOrderDialogOpen).toBe(true);
    expect(result.current.movePlan?.totalMoves).toBe(3);

    await act(() => result.current.handleSaveWithPreserveDates());
    expect(executeMoves).toHaveBeenCalledWith(expect.objectContaining({
      moves: [expect.anything(), expect.anything(), expect.anything()],
      expectedUris: tracks.map((track) => track.uri), // the current order, not the desired one
    }));
    expect(setSort).toHaveBeenCalledWith('panel-1', 'position', 'asc');
  });

  it('saves a small change directly', async () => {
    const { result } = setupSave([b, c, d, a]);

    await act(async () => result.current.handleSaveCurrentOrder());

    expect(result.current.saveOrderDialogOpen).toBe(false);
    expect(executeMoves).toHaveBeenCalledWith(expect.objectContaining({ moves: [{ fromIndex: 0, toIndex: 4 }] }));
  });

  it('says so when the order is already saved', () => {
    const { result } = setupSave(tracks);

    act(() => result.current.handleSaveCurrentOrder());

    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('already saved'));
    expect(executeMoves).not.toHaveBeenCalled();
  });

  it('refuses to save while tracks are still loading', () => {
    const { result } = setupSave(reversed, { isFullyLoaded: false });

    act(() => result.current.handleSaveCurrentOrder());
    act(() => result.current.handleSaveWithReplace());

    expect(toast.info).toHaveBeenCalledTimes(2);
    expect(result.current.saveOrderDialogOpen).toBe(false);
    expect(reorderAllMutate).not.toHaveBeenCalled();
  });

  it('replaces the order on TIDAL', () => {
    const tidal = reversed.map((track) => ({ ...track, uri: `tidal:track:${track.id}` }));
    const { result } = setupSave(tidal, { providerId: 'tidal' });

    act(() => result.current.handleSaveCurrentOrder());

    expect(reorderAllMutate).toHaveBeenCalledWith(
      {
        playlistId: 'pl-1',
        providerId: 'tidal',
        trackUris: ['tidal:track:d', 'tidal:track:c', 'tidal:track:b', 'tidal:track:a'],
        positions: [3, 2, 1, 0],
      },
      expect.any(Object),
    );
  });

  it.each(['spotify:local:artist:album:title:180', ''])('never replaces a playlist containing %j', (uri) => {
    const { result } = setupSave([d, c, b, { ...a, uri }]);

    expect(result.current.unreplaceableCount).toBe(1);
    act(() => result.current.handleSaveWithReplace());

    expect(reorderAllMutate).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it('leaves out pending rows that are not in the playlist yet', () => {
    const pending = { ...createTrack('p', 1), uri: 'pending:1' };
    const { result } = setupSave([d, pending, c, b, a]);

    act(() => result.current.handleSaveWithReplace());

    expect(reorderAllMutate.mock.calls[0]![0].trackUris).toEqual(reversed.map((track) => track.uri));
  });

  it('sends the provider when moving below the play position', () => {
    const { result } = setupSave(tracks, { providerId: 'tidal' });

    result.current.buildTrackReorderActions(0, 2).onMoveBelowPlayPosition?.();

    expect(reorderMutate).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'tidal', toIndex: 3 }));
  });
});
