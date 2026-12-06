import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { POST as appendixPost } from '../playlist-appendix/route';

const { seedRecs, appendixRecs } = vi.hoisted(() => ({
  seedRecs: vi.fn(),
  appendixRecs: vi.fn(),
}));

vi.mock('@/lib/recs', () => ({ isRecsAvailable: () => true }));
vi.mock('@/app/api/_shared/guard', () => ({ assertAuthenticated: vi.fn() }));
vi.mock('@/app/api/_shared/provider', () => ({
  resolveMusicProviderFromRequest: () => ({ providerId: 'spotify' }),
  getMusicProviderHintFromRequest: () => 'spotify',
}));
vi.mock('@/lib/api/errorHandler', () => ({
  mapApiErrorToProviderAuthError: () => null,
  toProviderAuthErrorResponse: vi.fn(),
}));
vi.mock('@/lib/services/recommendationService', () => ({
  getSeedRecs: seedRecs,
  getAppendixRecs: appendixRecs,
}));

const result = {
  recommendations: [{ trackId: 'artist-song', score: 0, rank: 1, basis: 'same_artist' }],
  warnings: ['Some track details are unavailable.'],
};

beforeEach(() => {
  seedRecs.mockResolvedValue(result);
  appendixRecs.mockResolvedValue(result);
});

describe('recommendation response contracts', () => {
  it.each([
    ['seed GET', () => GET({
      nextUrl: new URL('http://localhost/api/recs/seed?seedTrackIds=seed'),
    } as NextRequest)],
    ['seed POST', () => POST(new Request('http://localhost/api/recs/seed', {
      method: 'POST', body: JSON.stringify({ seedTrackIds: ['seed'] }),
    }) as NextRequest)],
    ['appendix POST', () => appendixPost(new Request('http://localhost/api/recs/playlist-appendix', {
      method: 'POST', body: JSON.stringify({ playlistId: 'playlist', trackIds: ['seed'] }),
    }) as NextRequest)],
  ])('preserves recommendations and exposes warnings for %s', async (_name, request) => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...result, enabled: true });
  });
});
