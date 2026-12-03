/**
 * ListenBrainz importer adapter: recent listens, loved tracks, top tracks.
 */

import { DEFAULT_LISTENBRAINZ_RANGE } from './ranges';
import type { ImportResponse, ListenBrainzFetchParams, ListenBrainzSourceKind } from '../types';
import { listenbrainzRequest } from './client';
import {
  buildListensPagination,
  buildOffsetPagination,
  LISTENBRAINZ_STATS_MAX_ITEMS,
  mapFeedbackItem,
  mapListen,
  mapNonNull,
  mapTopRecording,
  type ListenBrainzFeedbackResponse,
  type ListenBrainzListensResponse,
  type ListenBrainzTopRecordingsResponse,
} from './mappers';

const DEFAULT_LIMIT = 50;

function userPath(username: string): string {
  return encodeURIComponent(username.trim());
}

function pageOffset(page: number, limit: number): number {
  return (page - 1) * limit;
}

/** Recent listens, newest first. Pages by `max_ts` cursor. */
export async function fetchListenBrainzListens(params: ListenBrainzFetchParams): Promise<ImportResponse> {
  const { username, page = 1, limit = DEFAULT_LIMIT, maxTs } = params;
  const result = await listenbrainzRequest<ListenBrainzListensResponse>(
    `/1/user/${userPath(username)}/listens`,
    { count: limit, max_ts: maxTs },
  );

  const payload = result.status === 200 ? result.data.payload : undefined;
  const listens = payload?.listens ?? [];

  return {
    tracks: mapNonNull(listens, mapListen),
    pagination: buildListensPagination({ page, limit, listens, oldestListenTs: payload?.oldest_listen_ts }),
    source: 'listenbrainz-recent',
  };
}

/** Loved tracks (feedback score 1), most recently loved first. */
export async function fetchListenBrainzLoved(params: ListenBrainzFetchParams): Promise<ImportResponse> {
  const { username, page = 1, limit = DEFAULT_LIMIT } = params;
  const result = await listenbrainzRequest<ListenBrainzFeedbackResponse>(
    `/1/feedback/user/${userPath(username)}/get-feedback`,
    // metadata=true is required to get artist/track names
    { score: 1, count: limit, offset: pageOffset(page, limit), metadata: 'true' },
  );

  const data = result.status === 200 ? result.data : undefined;
  const feedback = data?.feedback ?? [];

  return {
    tracks: mapNonNull(feedback, mapFeedbackItem),
    pagination: buildOffsetPagination({ page, limit, returnedCount: feedback.length, total: data?.total_count }),
    source: 'listenbrainz-loved',
  };
}

/**
 * Top tracks for a stats range. ListenBrainz answers 204 when it has not
 * calculated statistics for the user yet; that is reported as a notice.
 */
export async function fetchListenBrainzTop(params: ListenBrainzFetchParams): Promise<ImportResponse> {
  const { username, page = 1, limit = DEFAULT_LIMIT, range = DEFAULT_LISTENBRAINZ_RANGE } = params;
  const result = await listenbrainzRequest<ListenBrainzTopRecordingsResponse>(
    `/1/stats/user/${userPath(username)}/recordings`,
    { count: limit, offset: pageOffset(page, limit), range },
  );

  if (result.status === 204) {
    return {
      tracks: [],
      pagination: { page, perPage: limit, totalPages: page },
      source: 'listenbrainz-top',
      notice: 'stats-pending',
    };
  }

  const payload = result.data.payload;
  const recordings = payload?.recordings ?? [];
  const total = payload?.total_recording_count;

  return {
    tracks: mapNonNull(recordings, mapTopRecording),
    pagination: buildOffsetPagination({
      page,
      limit,
      returnedCount: recordings.length,
      total: total === undefined ? undefined : Math.min(total, LISTENBRAINZ_STATS_MAX_ITEMS),
    }),
    source: 'listenbrainz-top',
  };
}

export async function fetchListenBrainzTracks(
  source: ListenBrainzSourceKind,
  params: ListenBrainzFetchParams,
): Promise<ImportResponse> {
  switch (source) {
    case 'recent':
      return fetchListenBrainzListens(params);
    case 'loved':
      return fetchListenBrainzLoved(params);
    case 'top':
      return fetchListenBrainzTop(params);
  }
}
