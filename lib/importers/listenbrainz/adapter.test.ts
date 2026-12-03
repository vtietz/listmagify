import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  listenbrainzRequest: vi.fn(),
}));

import { listenbrainzRequest } from './client';
import { fetchListenBrainzTracks } from './adapter';

const request = vi.mocked(listenbrainzRequest);

beforeEach(() => {
  request.mockReset();
});

describe('listenbrainz adapter', () => {
  it('requests recent listens with count and an optional max_ts cursor', async () => {
    request.mockResolvedValue({
      status: 200,
      data: {
        payload: {
          listens: [
            { listened_at: 30, track_metadata: { artist_name: 'A', track_name: 'T1' } },
            { listened_at: 20, track_metadata: { artist_name: 'A', track_name: 'T2' } },
          ],
          oldest_listen_ts: 1,
        },
      },
    });

    const result = await fetchListenBrainzTracks('recent', { username: 'User Name', page: 2, limit: 2, maxTs: 40 });

    expect(request).toHaveBeenCalledWith('/1/user/User%20Name/listens', { count: 2, max_ts: 40 });
    expect(result.source).toBe('listenbrainz-recent');
    expect(result.tracks.map((t) => t.trackName)).toEqual(['T1', 'T2']);
    expect(result.pagination).toEqual({ page: 2, perPage: 2, nextCursor: '20' });
  });

  it('requests loved feedback with metadata and offset paging', async () => {
    request.mockResolvedValue({
      status: 200,
      data: {
        feedback: [
          { created: 5, recording_mbid: 'm1', track_metadata: { artist_name: 'A', track_name: 'T' } },
          { created: 6, recording_mbid: 'm2', track_metadata: null },
        ],
        total_count: 2,
      },
    });

    const result = await fetchListenBrainzTracks('loved', { username: 'u', page: 3, limit: 25 });

    expect(request).toHaveBeenCalledWith('/1/feedback/user/u/get-feedback', {
      score: 1,
      count: 25,
      offset: 50,
      metadata: 'true',
    });
    expect(result.tracks).toHaveLength(1);
    expect(result.pagination).toMatchObject({ page: 3, totalPages: 3, totalItems: 2 });
  });

  it('requests top recordings for a range and clamps the total to 1000', async () => {
    request.mockResolvedValue({
      status: 200,
      data: {
        payload: {
          recordings: Array.from({ length: 50 }, (_, i) => ({ artist_name: 'A', track_name: `T${i}`, listen_count: 50 - i })),
          total_recording_count: 5000,
        },
      },
    });

    const result = await fetchListenBrainzTracks('top', { username: 'u', page: 1, limit: 50, range: 'year' });

    expect(request).toHaveBeenCalledWith('/1/stats/user/u/recordings', { count: 50, offset: 0, range: 'year' });
    expect(result.pagination).toMatchObject({ totalItems: 1000, totalPages: 20 });
    expect(result.tracks[0]?.playcount).toBe(50);
  });

  it('reports stats-pending for a 204 top response', async () => {
    request.mockResolvedValue({ status: 204 });

    const result = await fetchListenBrainzTracks('top', { username: 'u' });

    expect(result).toEqual({
      tracks: [],
      pagination: { page: 1, perPage: 50, totalPages: 1 },
      source: 'listenbrainz-top',
      notice: 'stats-pending',
    });
    expect(request).toHaveBeenCalledWith('/1/stats/user/u/recordings', { count: 50, offset: 0, range: 'all_time' });
  });
});
