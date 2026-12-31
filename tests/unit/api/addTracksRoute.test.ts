import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withAddedTrackCount } from '@/lib/music-provider/partialAdd';
import { ProviderApiError } from '@/lib/music-provider/types';

const { provider, noteEdited } = vi.hoisted(() => ({
  provider: { addTracks: vi.fn() },
  noteEdited: vi.fn(),
}));

vi.mock('@/lib/auth/requireAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/requireAuth')>()),
  requireAuth: vi.fn(),
}));
vi.mock('@/app/api/_shared/provider', () => ({
  getMusicProviderHintFromRequest: () => 'spotify',
  resolveMusicProviderFromRequest: () => ({ providerId: 'spotify', provider }),
}));
vi.mock('@/lib/sync/syncSchedule', () => ({ noteSmartSyncPlaylistEdited: noteEdited }));
vi.mock('@/lib/metrics/api-helpers', () => ({ logTrackAdd: vi.fn().mockResolvedValue(undefined) }));

import { POST } from '@/app/api/playlists/[id]/tracks/add/route';

function add() {
  const request = new Request('http://localhost/api/playlists/p1/tracks/add', {
    method: 'POST',
    body: JSON.stringify({ trackUris: ['a', 'b', 'c'], position: 0 }),
  });
  return POST(request as unknown as NextRequest, { params: Promise.resolve({ id: 'p1' }) });
}

describe('POST /api/playlists/[id]/tracks/add', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('says how many tracks were added when only a part was', async () => {
    provider.addTracks.mockRejectedValue(withAddedTrackCount(new ProviderApiError('limited', 429, 'spotify'), 2));

    const response = await add();

    expect(response.status).toBe(207);
    expect(await response.json()).toMatchObject({ addedCount: 2, error: expect.stringContaining('2 of 3') });
    expect(noteEdited).toHaveBeenCalledWith('spotify', 'p1');
  });

  it('keeps the provider status when nothing was added', async () => {
    provider.addTracks.mockRejectedValue(new ProviderApiError('forbidden', 403, 'spotify'));

    const response = await add();

    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty('addedCount');
    expect(noteEdited).not.toHaveBeenCalled();
  });
});
