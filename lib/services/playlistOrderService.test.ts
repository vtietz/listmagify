import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaylistPositionConflictError, type MusicProvider, type MusicProviderId } from '@/lib/music-provider/types';
import { movePlaylistTracks, replacePlaylistOrder, verifyPlaylistOrder } from '@/lib/services/playlistOrderService';

const provider = {
  getPlaylistEntries: vi.fn(),
  getPlaylistDetails: vi.fn(),
  reorderTracks: vi.fn(),
  replacePlaylistTracks: vi.fn(),
};

const applyPlaylistOrder = vi.fn();

function target(providerId: MusicProviderId) {
  const current = providerId === 'tidal' ? { ...provider, applyPlaylistOrder } : provider;
  return { provider: current as unknown as MusicProvider, providerId, playlistId: 'p' };
}

const uris = (providerId: MusicProviderId, ids: string) => [...ids].map((id) => `${providerId}:track:${id}`);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('verifyPlaylistOrder', () => {
  it('returns the version to move against when nothing changed', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: ['a', null], snapshotId: 's1' });

    await expect(verifyPlaylistOrder(target('spotify'), ['a', ''])).resolves.toEqual({ snapshotId: 's1' });
  });

  it.each([[['x', 'a', 'b']], [['b', 'a']], [['a']]])('rejects a playlist that is now %j', async (current) => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: current, snapshotId: 's2' });

    await expect(verifyPlaylistOrder(target('spotify'), ['a', 'b'])).rejects.toBeInstanceOf(PlaylistPositionConflictError);
  });
});

describe('movePlaylistTracks', () => {
  it('moves entries in place, each against the previous version', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('spotify', 'abacd'), snapshotId: 's0' });
    provider.getPlaylistDetails.mockResolvedValue({ snapshotId: 's0' });
    provider.reorderTracks.mockResolvedValueOnce({ snapshotId: 's1' }).mockResolvedValueOnce({ snapshotId: 's2' });

    const result = await movePlaylistTracks(
      target('spotify'),
      [{ uri: 'spotify:track:a', positions: [0] }, { uri: 'spotify:track:c', positions: [3] }],
      5,
    );

    expect(provider.reorderTracks.mock.calls.map(([payload]) => payload)).toEqual([
      { playlistId: 'p', fromIndex: 3, toIndex: 5, snapshotId: 's0' },
      { playlistId: 'p', fromIndex: 0, toIndex: 4, snapshotId: 's1' },
    ]);
    expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
    expect(result).toEqual({ snapshotId: 's2' });
  });

  it('passes the final order once to a provider that works out the moves itself', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('tidal', 'abcde'), snapshotId: null });

    await movePlaylistTracks(
      target('tidal'),
      [{ uri: 'tidal:track:a', positions: [0] }, { uri: 'tidal:track:c', positions: [2] }],
      4,
    );

    expect(applyPlaylistOrder).toHaveBeenCalledExactlyOnceWith('p', {
      expectedUris: uris('tidal', 'abcde'),
      order: [1, 3, 0, 2, 4],
    });
    expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
  });

  it('moves the selected one of two duplicates', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('tidal', 'aba'), snapshotId: null });

    await movePlaylistTracks(target('tidal'), [{ uri: 'tidal:track:a', positions: [0] }], 3);

    expect(applyPlaylistOrder).toHaveBeenCalledExactlyOnceWith('p', { expectedUris: uris('tidal', 'aba'), order: [1, 2, 0] });
  });

  it('writes nothing when the playlist changed while its entries were read', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('spotify', 'abc'), snapshotId: 's0' });
    provider.getPlaylistDetails.mockResolvedValue({ snapshotId: 's1' });

    await expect(
      movePlaylistTracks(target('spotify'), [{ uri: 'spotify:track:a', positions: [0] }], 3)
    ).rejects.toBeInstanceOf(PlaylistPositionConflictError);
    expect(provider.reorderTracks).not.toHaveBeenCalled();
  });

  it('writes nothing when a track is no longer at its position', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('spotify', 'xab'), snapshotId: 's0' });

    await expect(
      movePlaylistTracks(target('spotify'), [{ uri: 'spotify:track:a', positions: [0] }], 3)
    ).rejects.toBeInstanceOf(PlaylistPositionConflictError);
    expect(provider.reorderTracks).not.toHaveBeenCalled();
  });
});

describe('replacePlaylistOrder', () => {
  it('tells duplicates apart by position', async () => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('tidal', 'aba'), snapshotId: null });

    await replacePlaylistOrder(target('tidal'), uris('tidal', 'baa'), [1, 2, 0]);

    expect(applyPlaylistOrder).toHaveBeenCalledExactlyOnceWith('p', { expectedUris: uris('tidal', 'aba'), order: [1, 2, 0] });
  });

  it.each([
    ['the order changed elsewhere', 'bca', [2, 1, 0]],
    ['a position is repeated', 'abc', [2, 1, 1]],
    ['a track was added', 'abcd', [2, 1, 0]],
  ])('writes nothing when %s', async (_label, current, positions) => {
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('tidal', current), snapshotId: null });

    await expect(
      replacePlaylistOrder(target('tidal'), uris('tidal', 'cba'), positions)
    ).rejects.toBeInstanceOf(PlaylistPositionConflictError);
    expect(applyPlaylistOrder).not.toHaveBeenCalled();
  });
});
