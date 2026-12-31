import { describe, expect, it } from 'vitest';
import type { MusicProviderId } from '@/lib/music-provider/types';
import { getRecommendationSeedContext } from './getRecommendationSeedContext';

function panel(providerId: MusicProviderId, playlistId: string | null, keys: string[]) {
  return { providerId, playlistId, selection: new Set(keys) };
}

describe('getRecommendationSeedContext', () => {
  it('returns no seeds when nothing is selected', () => {
    expect(getRecommendationSeedContext([panel('spotify', 'p1', [])])).toEqual({ selectedTrackIds: [] });
  });

  it('uses the provider and playlist of the panel holding the selection', () => {
    const context = getRecommendationSeedContext([
      panel('spotify', 'spotify-playlist', []),
      panel('tidal', 'tidal-playlist', ['123::4']),
    ]);

    expect(context).toEqual({
      selectedTrackIds: ['123'],
      providerId: 'tidal',
      playlistId: 'tidal-playlist',
    });
  });

  it('drops selections from panels of another provider and dedupes IDs', () => {
    const context = getRecommendationSeedContext([
      panel('tidal', 'a', ['1::0', '2::1']),
      panel('spotify', 'b', ['spotifyId::0']),
      panel('tidal', 'c', ['1::7']),
    ]);

    expect(context.selectedTrackIds).toEqual(['1', '2']);
    expect(context.providerId).toBe('tidal');
  });

  it('ignores malformed selection keys', () => {
    const context = getRecommendationSeedContext([panel('spotify', null, ['bogus', 'abc::1'])]);
    expect(context).toEqual({ selectedTrackIds: ['abc'], providerId: 'spotify' });
  });
});
