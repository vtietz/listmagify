import { describe, expect, it, vi } from 'vitest';
import { getAddedTrackCount } from '@/lib/music-provider/partialAdd';
import { createSpotifyProvider } from '@/lib/music-provider/spotify/provider';
import { createTidalProvider } from '@/lib/music-provider/tidal/provider';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe.each([
  ['spotify', createSpotifyProvider, 100],
  ['tidal', createTidalProvider, 20],
] as const)('%s addTracks', (id, createProvider, batchSize) => {
  async function addWithResponses(...statuses: number[]): Promise<unknown> {
    const fetchImpl = vi.fn<typeof fetch>();
    statuses.forEach((status) => fetchImpl.mockResolvedValueOnce(json(status, { snapshot_id: 's' })));
    const provider = createProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });
    const trackUris = Array.from({ length: batchSize + 1 }, (_, i) => `${id}:track:${i}`);
    return provider.addTracks({ playlistId: 'p', trackUris }).catch((error: unknown) => error);
  }

  it('reports the tracks added before a later request failed', async () => {
    const error = await addWithResponses(201, 400);

    expect(error).toMatchObject({ name: 'ProviderApiError', status: 400 });
    expect(getAddedTrackCount(error)).toBe(batchSize);
  });

  it('reports nothing added when the first request fails', async () => {
    expect(getAddedTrackCount(await addWithResponses(400))).toBe(0);
  });
});
