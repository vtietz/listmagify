import { describe, expect, it, vi } from 'vitest';
import type { Track } from '@/lib/music-provider/types';
import { handleCrossPanelDrop, handleSamePanelDrop, type DropContext } from './mutations';

const orderedTracks: Track[] = ['a', 'b', 'c', 'd', 'e'].map((id, position) => ({
  id,
  uri: `spotify:track:${id}`,
  name: id,
  artists: [],
  durationMs: 1,
  position,
}));
const dragTracks = [orderedTracks[0]!, orderedTracks[2]!];
const dragUris = dragTracks.map((track) => track.uri);

function createContext() {
  const mutations = {
    addTracks: { mutate: vi.fn() },
    removeTracks: { mutate: vi.fn() },
    reorderTracks: { mutate: vi.fn() },
    moveTracks: { mutate: vi.fn() },
  };
  const context: DropContext = { panels: [], selectedIndices: [0, 2], orderedTracks, mutations };
  return { mutations, context };
}

describe('non-contiguous move within a playlist', () => {
  it.each([
    ['the same panel', (context: DropContext) =>
      handleSamePanelDrop('move', 0, 4, dragTracks, dragUris, 'spotify', 'p', context)],
    ['another panel', (context: DropContext) =>
      handleCrossPanelDrop(
        'move', 0, 4, dragTracks, dragUris, 'spotify', 'spotify', 'p', 'p',
        {} as Parameters<typeof handleCrossPanelDrop>[9], context,
      )],
  ])('moves every selected track in place when dropped on %s', (_label, drop) => {
    const { mutations, context } = createContext();

    drop(context);

    expect(mutations.moveTracks.mutate).toHaveBeenCalledWith({
      providerId: 'spotify',
      playlistId: 'p',
      tracks: [{ uri: 'spotify:track:a', positions: [0] }, { uri: 'spotify:track:c', positions: [2] }],
      toIndex: 4,
    });
    expect(mutations.addTracks.mutate).not.toHaveBeenCalled();
    expect(mutations.removeTracks.mutate).not.toHaveBeenCalled();
  });
});
