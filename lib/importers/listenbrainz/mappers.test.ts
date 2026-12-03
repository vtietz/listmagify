import { describe, expect, it } from 'vitest';
import {
  buildListensPagination,
  buildOffsetPagination,
  mapFeedbackItem,
  mapListen,
  mapTopRecording,
} from './mappers';

describe('listenbrainz mappers', () => {
  it('maps a listen with mbid mapping and origin url', () => {
    const dto = mapListen({
      listened_at: 1700000000,
      track_metadata: {
        artist_name: 'Queen',
        track_name: 'Bohemian Rhapsody',
        release_name: 'A Night at the Opera',
        additional_info: { origin_url: 'https://open.spotify.com/track/abc' },
        mbid_mapping: { recording_mbid: 'rec-1' },
      },
    });

    expect(dto).toEqual({
      artistName: 'Queen',
      trackName: 'Bohemian Rhapsody',
      albumName: 'A Night at the Opera',
      mbid: 'rec-1',
      playedAt: 1700000000,
      sourceUrl: 'https://open.spotify.com/track/abc',
    });
  });

  it('maps a listen without mapping or release and falls back to the MusicBrainz url', () => {
    expect(mapListen({
      listened_at: 5,
      track_metadata: { artist_name: 'A', track_name: 'T', additional_info: { recording_mbid: 'rec-2' } },
    })).toEqual({ artistName: 'A', trackName: 'T', mbid: 'rec-2', playedAt: 5, sourceUrl: 'https://musicbrainz.org/recording/rec-2' });

    expect(mapListen({ listened_at: 5, track_metadata: { artist_name: 'A', track_name: 'T' } }))
      .toEqual({ artistName: 'A', trackName: 'T', playedAt: 5 });
  });

  it('drops listens and feedback without usable names', () => {
    expect(mapListen({ listened_at: 1, track_metadata: { artist_name: 'A', track_name: ' ' } })).toBeNull();
    expect(mapFeedbackItem({ created: 1, recording_mbid: 'x', track_metadata: null })).toBeNull();
  });

  it('maps loved feedback with the loved date', () => {
    expect(mapFeedbackItem({
      created: 1600000000,
      recording_mbid: 'rec-3',
      track_metadata: { artist_name: 'B', track_name: 'U', release_name: 'R' },
    })).toEqual({
      artistName: 'B',
      trackName: 'U',
      albumName: 'R',
      mbid: 'rec-3',
      playedAt: 1600000000,
      sourceUrl: 'https://musicbrainz.org/recording/rec-3',
    });
  });

  it('maps top recordings listen_count to playcount', () => {
    expect(mapTopRecording({ artist_name: 'C', track_name: 'V', listen_count: 42 }))
      .toEqual({ artistName: 'C', trackName: 'V', playcount: 42 });
  });

  describe('buildOffsetPagination', () => {
    it('detects the last page from a short page', () => {
      expect(buildOffsetPagination({ page: 2, limit: 50, returnedCount: 10, total: 200 }))
        .toEqual({ page: 2, perPage: 50, totalItems: 200, totalPages: 2 });
    });

    it('computes total pages from the total for full pages', () => {
      expect(buildOffsetPagination({ page: 1, limit: 50, returnedCount: 50, total: 120 }))
        .toEqual({ page: 1, perPage: 50, totalItems: 120, totalPages: 3 });
    });
  });

  describe('buildListensPagination', () => {
    const listens = (timestamps: number[]) => timestamps.map((listened_at) => ({ listened_at }));

    it('offers the last listened_at as cursor for a full page with older listens', () => {
      expect(buildListensPagination({ page: 1, limit: 2, listens: listens([30, 20]), oldestListenTs: 10 }))
        .toEqual({ page: 1, perPage: 2, nextCursor: '20' });
    });

    it('stops at a short page', () => {
      expect(buildListensPagination({ page: 3, limit: 2, listens: listens([30]), oldestListenTs: 10 }))
        .toEqual({ page: 3, perPage: 2, totalPages: 3 });
    });

    it('stops when the oldest listen is reached', () => {
      expect(buildListensPagination({ page: 1, limit: 2, listens: listens([30, 10]), oldestListenTs: 10 }))
        .toEqual({ page: 1, perPage: 2, totalPages: 1 });
    });

    it('stops for an empty page', () => {
      expect(buildListensPagination({ page: 1, limit: 2, listens: [], oldestListenTs: undefined }))
        .toEqual({ page: 1, perPage: 2, totalPages: 1 });
    });
  });
});
