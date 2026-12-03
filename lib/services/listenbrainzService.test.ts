import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/importers/listenbrainz/adapter', () => ({
  fetchListenBrainzTracks: vi.fn(),
}));

import { isAppRouteError } from '@/lib/errors';
import { fetchListenBrainzTracks } from '@/lib/importers/listenbrainz/adapter';
import { ListenBrainzApiError } from '@/lib/importers/listenbrainz/client';
import {
  getListenBrainzHistory,
  mapListenBrainzError,
  parseListenBrainzQuery,
} from '@/lib/services/listenbrainzService';

const fetchTracks = vi.mocked(fetchListenBrainzTracks);
const savedEnabled = process.env.LISTENBRAINZ_IMPORT_ENABLED;

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

function statusOf(error: unknown): number | undefined {
  return isAppRouteError(error) ? error.status : undefined;
}

beforeEach(() => {
  process.env.LISTENBRAINZ_IMPORT_ENABLED = 'true';
  fetchTracks.mockReset();
});

afterEach(() => {
  if (savedEnabled === undefined) delete process.env.LISTENBRAINZ_IMPORT_ENABLED;
  else process.env.LISTENBRAINZ_IMPORT_ENABLED = savedEnabled;
});

describe('mapListenBrainzError', () => {
  it.each([
    [new ListenBrainzApiError('Cannot find user: x', 404), 404, 'ListenBrainz user not found'],
    [new ListenBrainzApiError('slow down', 429), 429, 'Rate limit exceeded'],
    [new ListenBrainzApiError('Invalid range', 400), 400, 'Invalid range'],
    [new ListenBrainzApiError('boom', 503), 502, 'boom'],
    [new TypeError('fetch failed'), 502, 'fetch failed'],
  ])('maps %s to %i', (error, status, message) => {
    const mapped = caught(() => mapListenBrainzError(error));
    expect(statusOf(mapped)).toBe(status);
    expect((mapped as Error).message).toContain(message);
  });
});

describe('parseListenBrainzQuery', () => {
  it('lowercases the user and reads the cursor for recent listens only', () => {
    const params = new URLSearchParams({ user: ' Alice ', cursor: '1700000000' });
    expect(parseListenBrainzQuery('recent', params)).toEqual({ username: 'alice', page: 1, limit: 50, maxTs: 1700000000 });
    expect(parseListenBrainzQuery('loved', params)).toEqual({ username: 'alice', page: 1, limit: 50 });
  });

  it('falls back to the default range for an invalid period', () => {
    const params = new URLSearchParams({ user: 'a', period: '7day' });
    expect(parseListenBrainzQuery('top', params).range).toBe('all_time');
    params.set('period', 'year');
    expect(parseListenBrainzQuery('top', params).range).toBe('year');
  });

  it('rejects an invalid cursor and a missing user with 400', () => {
    expect(statusOf(caught(() => parseListenBrainzQuery('recent', new URLSearchParams({ user: 'a', cursor: 'abc' }))))).toBe(400);
    expect(statusOf(caught(() => parseListenBrainzQuery('recent', new URLSearchParams())))).toBe(400);
  });
});

describe('getListenBrainzHistory', () => {
  it('returns 503 when ListenBrainz is disabled', async () => {
    process.env.LISTENBRAINZ_IMPORT_ENABLED = 'false';
    const error = await getListenBrainzHistory('recent', new URLSearchParams({ user: 'a' })).catch((e: unknown) => e);
    expect(statusOf(error)).toBe(503);
    expect(fetchTracks).not.toHaveBeenCalled();
  });

  it('adds the period for top tracks', async () => {
    fetchTracks.mockResolvedValue({ tracks: [], pagination: { page: 1, perPage: 50 }, source: 'listenbrainz-top' });
    const result = await getListenBrainzHistory('top', new URLSearchParams({ user: 'a', period: 'year' }));
    expect(result.period).toBe('year');
    expect(fetchTracks).toHaveBeenCalledWith('top', { username: 'a', page: 1, limit: 50, range: 'year' });
  });

  it('maps adapter errors', async () => {
    fetchTracks.mockRejectedValue(new ListenBrainzApiError('Cannot find user: a', 404));
    const error = await getListenBrainzHistory('loved', new URLSearchParams({ user: 'a' })).catch((e: unknown) => e);
    expect(statusOf(error)).toBe(404);
  });
});
