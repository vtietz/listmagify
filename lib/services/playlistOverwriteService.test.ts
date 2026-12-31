import { describe, expect, it, vi } from 'vitest';
import {
  PlaylistPositionConflictError,
  type AddTracksPayload,
  type MusicProvider,
  type PlaylistOrder,
  type PositionedTrackRemoval,
  type ReorderTracksPayload,
} from '@/lib/music-provider/types';
import { overwritePlaylist } from './playlistOverwriteService';

const uris = (ids: string) => [...ids].map((id) => `spotify:track:${id}`);

/** A provider backed by an in-memory playlist. */
function createTarget(initial: Array<string | null>, appliesOrder = false) {
  let entries = [...initial];
  const result = { snapshotId: 's' };
  const provider = {
    getPlaylistEntries: vi.fn(async () => ({ uris: [...entries], snapshotId: 's0' })),
    addTracks: vi.fn(async ({ trackUris }: AddTracksPayload) => {
      entries.push(...trackUris);
      return result;
    }),
    removePlaylistTracksAtPositions: vi.fn(async (_id: string, removals: PositionedTrackRemoval[]) => {
      const positions = new Set(removals.flatMap((removal) => {
        removal.positions.forEach((position) => expect(entries[position]).toBe(removal.uri));
        return removal.positions;
      }));
      entries = entries.filter((_, index) => !positions.has(index));
      return result;
    }),
    reorderTracks: vi.fn(async ({ fromIndex, toIndex }: ReorderTracksPayload) => {
      const moved = entries.splice(fromIndex, 1);
      entries.splice(toIndex > fromIndex ? toIndex - 1 : toIndex, 0, ...moved);
      return result;
    }),
    replacePlaylistTracks: vi.fn(async (_id: string, trackUris: string[]) => {
      entries = [...trackUris];
      return result;
    }),
    ...(appliesOrder ? {
      applyPlaylistOrder: vi.fn(async (_id: string, { expectedUris, order }: PlaylistOrder) => {
        expect(entries).toEqual(expectedUris);
        entries = order.map((index) => expectedUris[index]!);
        return result;
      }),
    } : {}),
  };
  const target = { provider: provider as unknown as MusicProvider, providerId: 'spotify' as const, playlistId: 'p' };
  return { target, provider, current: () => entries };
}

describe('overwritePlaylist', () => {
  it.each([false, true])('always ends with the requested tracks (provider orders itself: %s)', async (appliesOrder) => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 16807) % 2147483647) % max;
    const randomIds = (min: number) => Array.from({ length: min + random(12) }, () => 'abcdefgh'[random(8)]).join('');

    for (let run = 0; run < 200; run++) {
      const before = uris(randomIds(0));
      const desired = uris(randomIds(1));
      const { target, provider, current } = createTarget(before, appliesOrder);
      await overwritePlaylist(target, before, desired);
      expect(current()).toEqual(desired);
      expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
    }
  });

  it('writes nothing when the playlist already matches', async () => {
    const { target, provider } = createTarget(uris('aba'));
    await expect(overwritePlaylist(target, uris('aba'), uris('aba'))).resolves.toEqual({ snapshotId: 's0' });
    expect(provider.addTracks).not.toHaveBeenCalled();
    expect(provider.reorderTracks).not.toHaveBeenCalled();
  });

  it('replaces once when too many moves would be needed', async () => {
    const before = Array.from({ length: 80 }, (_, index) => `spotify:track:${index}`);
    const { target, provider, current } = createTarget(before);
    await overwritePlaylist(target, before, [...before].reverse());
    expect(provider.replacePlaylistTracks).toHaveBeenCalledOnce();
    expect(provider.reorderTracks).not.toHaveBeenCalled();
    expect(current()).toEqual([...before].reverse());
  });

  it('never replaces a playlist that needs several requests, so a failure loses no tracks', async () => {
    const before = Array.from({ length: 150 }, (_, index) => `spotify:track:${index}`);
    const desired = [...before].reverse();
    const { target, provider, current } = createTarget(before);
    await overwritePlaylist(target, before, desired);
    expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
    expect(current()).toEqual(desired);

    const failing = createTarget(before);
    const reorder = failing.provider.reorderTracks.getMockImplementation()!;
    failing.provider.reorderTracks.mockImplementation(async (payload) => {
      if (failing.provider.reorderTracks.mock.calls.length > 60) throw new Error('offline');
      return reorder(payload);
    });
    await expect(overwritePlaylist(failing.target, before, desired)).rejects.toThrow('offline');
    expect([...failing.current()].sort()).toEqual([...before].sort());
  });

  it('rejects a concurrent overwrite planned for the same contents', async () => {
    const { target, current } = createTarget(uris('a'));
    const results = await Promise.allSettled([
      overwritePlaylist(target, uris('a'), uris('ab')),
      overwritePlaylist(target, uris('a'), uris('ac')),
    ]);
    expect(results[0].status).toBe('fulfilled');
    expect(results[1]).toMatchObject({ status: 'rejected', reason: expect.any(PlaylistPositionConflictError) });
    expect(current()).toEqual(uris('ab'));
    // A rejected overwrite does not block the next one.
    await overwritePlaylist(target, uris('ab'), uris('c'));
    expect(current()).toEqual(uris('c'));
  });

  it('writes nothing when the playlist changed or would lose entries', async () => {
    const changed = createTarget(uris('ab'));
    await expect(overwritePlaylist(changed.target, uris('a'), uris('c'))).rejects.toBeInstanceOf(PlaylistPositionConflictError);
    const unavailable = createTarget([null]);
    await expect(overwritePlaylist(unavailable.target, [''], uris('c'))).rejects.toMatchObject({ status: 422 });
    const foreign = createTarget(uris('a'));
    await expect(overwritePlaylist(foreign.target, uris('a'), ['tidal:track:1'])).rejects.toMatchObject({ status: 400 });

    for (const { provider } of [changed, unavailable, foreign]) {
      expect(provider.addTracks).not.toHaveBeenCalled();
      expect(provider.removePlaylistTracksAtPositions).not.toHaveBeenCalled();
    }
  });
});
