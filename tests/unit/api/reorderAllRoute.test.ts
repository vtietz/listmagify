import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => ({
  getPlaylistEntries: vi.fn(),
  replacePlaylistTracks: vi.fn(),
}));

vi.mock('@/lib/auth/requireAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/requireAuth')>()),
  requireAuth: vi.fn(),
}));
vi.mock('@/app/api/_shared/provider', () => ({
  getMusicProviderHintFromRequest: () => 'spotify',
  resolveMusicProviderFromRequest: () => ({ providerId: 'spotify', provider }),
}));
vi.mock('@/lib/sync/syncSchedule', () => ({ noteSmartSyncPlaylistEdited: vi.fn() }));

import { PUT } from '@/app/api/playlists/[id]/reorder-all/route';

const uris = (...ids: string[]) => ids.map((id) => `spotify:track:${id}`);

function putOrder(trackUris: string[]) {
  const request = new Request('http://localhost/api/playlists/p1/reorder-all', {
    method: 'PUT',
    body: JSON.stringify({ trackUris }),
  });
  return PUT(request as unknown as NextRequest, { params: Promise.resolve({ id: 'p1' }) });
}

describe('PUT /api/playlists/[id]/reorder-all', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    provider.getPlaylistEntries.mockResolvedValue({ uris: uris('a', 'b', 'a'), snapshotId: 's' });
    provider.replacePlaylistTracks.mockResolvedValue({ snapshotId: 'next' });
  });

  it('writes a reordering of the current tracks', async () => {
    const response = await putOrder(uris('b', 'a', 'a'));

    expect(response.status).toBe(200);
    expect(provider.replacePlaylistTracks).toHaveBeenCalledWith('p1', uris('b', 'a', 'a'));
  });

  it.each([
    ['is missing a track', ['b', 'a']],
    ['has an extra track', ['a', 'b', 'a', 'c']],
    ['has different duplicates', ['a', 'b', 'b']],
  ])('returns 409 without writing when the list %s', async (_label, ids) => {
    const response = await putOrder(uris(...ids));

    expect(response.status).toBe(409);
    expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
  });

  it.each([
    ['unavailable', null],
    ['local', 'spotify:local:artist:album:title:180'],
  ])('refuses to drop an %s entry', async (_label, entry) => {
    const [a, b] = uris('a', 'b');
    provider.getPlaylistEntries.mockResolvedValue({ uris: [a, entry, b], snapshotId: 's' });

    const response = await putOrder([b!, a!]);

    expect(response.status).toBe(422);
    expect(provider.replacePlaylistTracks).not.toHaveBeenCalled();
  });
});
