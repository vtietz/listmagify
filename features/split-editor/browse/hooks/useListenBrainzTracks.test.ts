import { describe, expect, it } from 'vitest';
import {
  buildListenBrainzRequestPath,
  flattenListenBrainzPages,
  getNextListenBrainzPageParam,
  LISTENBRAINZ_RECENT_MAX_PAGES,
  listenbrainzToTrack,
  type ListenBrainzResponse,
} from './useListenBrainzTracks';
import type { ImportPaginationMeta } from '@/lib/importers/types';

function page(pagination: ImportPaginationMeta, trackNames: string[] = []): ListenBrainzResponse {
  return {
    enabled: true,
    tracks: trackNames.map((trackName) => ({ artistName: 'A', trackName })),
    pagination,
    source: 'listenbrainz-recent',
  };
}

describe('getNextListenBrainzPageParam', () => {
  it('prefers the cursor', () => {
    expect(getNextListenBrainzPageParam(page({ page: 1, perPage: 50, nextCursor: '123' }), 'recent'))
      .toEqual({ page: 2, cursor: '123' });
  });

  it('stops recent listens at the soft page cap', () => {
    const last = page({ page: LISTENBRAINZ_RECENT_MAX_PAGES, perPage: 50, nextCursor: '123' });
    expect(getNextListenBrainzPageParam(last, 'recent')).toBeUndefined();
  });

  it('falls back to totalPages for offset sources', () => {
    expect(getNextListenBrainzPageParam(page({ page: 1, perPage: 50, totalPages: 3 }), 'loved')).toEqual({ page: 2 });
    expect(getNextListenBrainzPageParam(page({ page: 3, perPage: 50, totalPages: 3 }), 'top')).toBeUndefined();
    expect(getNextListenBrainzPageParam(page({ page: 1, perPage: 50 }), 'recent')).toBeUndefined();
  });
});

describe('buildListenBrainzRequestPath', () => {
  it('adds the cursor and omits the period for recent listens', () => {
    const path = buildListenBrainzRequestPath({
      source: 'recent',
      username: ' Alice ',
      pageParam: { page: 2, cursor: '99' },
      period: 'month',
    });
    expect(path).toBe('/api/listenbrainz/recent?user=alice&page=2&limit=50&cursor=99');
  });

  it('adds the period only for top tracks', () => {
    expect(buildListenBrainzRequestPath({ source: 'top', username: 'a', pageParam: { page: 1 }, period: 'year' }))
      .toBe('/api/listenbrainz/top?user=a&page=1&limit=50&period=year');
  });
});

describe('flattenListenBrainzPages', () => {
  it('uses a running index across short pages', () => {
    const flat = flattenListenBrainzPages([
      page({ page: 1, perPage: 50, nextCursor: '1' }, ['a', 'b']),
      page({ page: 2, perPage: 50 }, ['c']),
    ]);
    expect(flat.map((t) => t.globalIndex)).toEqual([0, 1, 2]);
  });

  it('maps to display tracks with a ListenBrainz URI', () => {
    const [dto] = flattenListenBrainzPages([page({ page: 1, perPage: 50 }, ['Song'])]);
    expect(listenbrainzToTrack(dto!)).toMatchObject({ uri: 'listenbrainz:A:Song', name: 'Song', position: 0 });
  });
});
