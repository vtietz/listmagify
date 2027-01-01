import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb } from '@/lib/metrics/db';
import { getProviderRequestStats } from '@/lib/metrics/providerRequests';
import { createSpotifyProvider } from '@/lib/music-provider/spotify/provider';

const PLAYLIST = '37i9dQZF1DXcBWIGoYBM5M';

beforeEach(() => {
  vi.stubEnv('STATS_ENABLED', 'true');
});

afterEach(() => {
  closeDb();
  vi.unstubAllEnvs();
});

it('counts Spotify requests per endpoint, with first and following pages together', async () => {
  const provider = createSpotifyProvider({
    fetchImpl: async () => new Response('{}'),
    getSession: async () => ({ accessToken: 't', user: { id: 'u' }, credentialId: 'count-test' }),
    priority: 'background',
  });

  await provider.fetch(`/playlists/${PLAYLIST}/items?limit=50`);
  await provider.fetch(`https://api.spotify.com/v1/playlists/${PLAYLIST}/items?offset=50`);
  await provider.fetch('/tracks?ids=a,b,c');

  expect(getProviderRequestStats()).toEqual([
    {
      provider: 'spotify', source: 'background', endpoint: 'GET /playlists/{id}/items',
      currentHour: 2, lastDay: 2, itemsLastDay: 2, rateLimitedLastDay: 0,
    },
    {
      provider: 'spotify', source: 'background', endpoint: 'GET /tracks',
      currentHour: 1, lastDay: 1, itemsLastDay: 3, rateLimitedLastDay: 0,
    },
  ]);
});
