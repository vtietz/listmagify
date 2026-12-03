/**
 * Pure mappers from ListenBrainz API payloads to ImportedTrackDTO and pagination.
 *
 * Endpoint shapes (api.listenbrainz.org):
 * - GET /1/user/{user}/listens               → { payload: { count, listens[], latest_listen_ts, oldest_listen_ts } }
 * - GET /1/feedback/user/{user}/get-feedback → { feedback[], count, total_count, offset }
 * - GET /1/stats/user/{user}/recordings      → { payload: { recordings[], count, total_recording_count, offset, range } }
 */

import { buildPaginationMeta, buildTrackDTO } from '../dto';
import type { ImportedTrackDTO, ImportPaginationMeta } from '../types';

/** ListenBrainz keeps at most this many recordings per stats range. */
export const LISTENBRAINZ_STATS_MAX_ITEMS = 1000;

const MUSICBRAINZ_RECORDING_URL = 'https://musicbrainz.org/recording/';

interface ListenBrainzMbidMapping {
  recording_mbid?: string | null;
}

interface ListenBrainzAdditionalInfo {
  recording_mbid?: string | null;
  origin_url?: string | null;
}

export interface ListenBrainzTrackMetadata {
  artist_name?: string | null;
  track_name?: string | null;
  release_name?: string | null;
  additional_info?: ListenBrainzAdditionalInfo | null;
  mbid_mapping?: ListenBrainzMbidMapping | null;
}

export interface ListenBrainzListen {
  listened_at?: number | null;
  track_metadata?: ListenBrainzTrackMetadata | null;
}

export interface ListenBrainzListensPayload {
  count?: number;
  listens?: ListenBrainzListen[];
  latest_listen_ts?: number;
  oldest_listen_ts?: number;
}

export interface ListenBrainzListensResponse {
  payload?: ListenBrainzListensPayload;
}

export interface ListenBrainzFeedbackItem {
  created?: number | null;
  recording_mbid?: string | null;
  score?: number;
  track_metadata?: ListenBrainzTrackMetadata | null;
}

export interface ListenBrainzFeedbackResponse {
  feedback?: ListenBrainzFeedbackItem[];
  count?: number;
  total_count?: number;
  offset?: number;
}

export interface ListenBrainzTopRecording {
  artist_name?: string | null;
  track_name?: string | null;
  release_name?: string | null;
  listen_count?: number | null;
  recording_mbid?: string | null;
}

export interface ListenBrainzTopRecordingsPayload {
  recordings?: ListenBrainzTopRecording[];
  count?: number;
  total_recording_count?: number;
  offset?: number;
}

export interface ListenBrainzTopRecordingsResponse {
  payload?: ListenBrainzTopRecordingsPayload;
}

function text(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function recordingUrl(mbid: string | undefined): string | undefined {
  return mbid ? `${MUSICBRAINZ_RECORDING_URL}${mbid}` : undefined;
}

function metadataMbid(metadata: ListenBrainzTrackMetadata): string | undefined {
  return text(metadata.mbid_mapping?.recording_mbid) ?? text(metadata.additional_info?.recording_mbid);
}

/** Maps a listen; returns null when artist or track name is missing. */
export function mapListen(listen: ListenBrainzListen): ImportedTrackDTO | null {
  const metadata = listen.track_metadata;
  const artistName = text(metadata?.artist_name);
  const trackName = text(metadata?.track_name);
  if (!metadata || !artistName || !trackName) return null;

  const mbid = metadataMbid(metadata);
  return buildTrackDTO(
    { artistName, trackName },
    {
      albumName: text(metadata.release_name),
      mbid,
      playedAt: typeof listen.listened_at === 'number' ? listen.listened_at : undefined,
      sourceUrl: text(metadata.additional_info?.origin_url) ?? recordingUrl(mbid),
    },
  );
}

/**
 * Maps a loved-track feedback item (requested with metadata=true).
 * Returns null when ListenBrainz could not resolve the recording's metadata.
 */
export function mapFeedbackItem(item: ListenBrainzFeedbackItem): ImportedTrackDTO | null {
  const metadata = item.track_metadata;
  const artistName = text(metadata?.artist_name);
  const trackName = text(metadata?.track_name);
  if (!metadata || !artistName || !trackName) return null;

  const mbid = text(item.recording_mbid) ?? metadataMbid(metadata);
  return buildTrackDTO(
    { artistName, trackName },
    {
      albumName: text(metadata.release_name),
      mbid,
      // Loved date, shown in the same column as Last.fm's loved date
      playedAt: typeof item.created === 'number' ? item.created : undefined,
      sourceUrl: text(metadata.additional_info?.origin_url) ?? recordingUrl(mbid),
    },
  );
}

/** Maps a top-recordings stats row; returns null when artist or track name is missing. */
export function mapTopRecording(recording: ListenBrainzTopRecording): ImportedTrackDTO | null {
  const artistName = text(recording.artist_name);
  const trackName = text(recording.track_name);
  if (!artistName || !trackName) return null;

  const mbid = text(recording.recording_mbid);
  return buildTrackDTO(
    { artistName, trackName },
    {
      albumName: text(recording.release_name),
      mbid,
      playcount: typeof recording.listen_count === 'number' ? recording.listen_count : undefined,
      sourceUrl: recordingUrl(mbid),
    },
  );
}

export function mapNonNull<T>(items: T[] | undefined, mapper: (item: T) => ImportedTrackDTO | null): ImportedTrackDTO[] {
  return (items ?? []).map(mapper).filter((dto): dto is ImportedTrackDTO => dto !== null);
}

/**
 * Pagination for offset-based endpoints (loved, top).
 * @param returnedCount number of raw items the API returned for this page,
 *   before unusable items were dropped
 */
export function buildOffsetPagination(params: {
  page: number;
  limit: number;
  returnedCount: number;
  total: number | undefined;
}): ImportPaginationMeta {
  const { page, limit, returnedCount, total } = params;
  const isLastPage = returnedCount < limit || total === undefined;
  return buildPaginationMeta(
    { page, perPage: limit },
    {
      totalItems: total,
      totalPages: isLastPage ? page : Math.max(page, Math.ceil(total / limit)),
    },
  );
}

/**
 * Pagination for recent listens, which page by timestamp cursor (`max_ts`).
 * A next cursor is offered only when this page was full and older listens exist.
 *
 * Note: `max_ts` is exclusive, so listens sharing the same second across a page
 * boundary can be skipped. This is rare and accepted.
 */
export function buildListensPagination(params: {
  page: number;
  limit: number;
  listens: ListenBrainzListen[];
  oldestListenTs: number | undefined;
}): ImportPaginationMeta {
  const { page, limit, listens, oldestListenTs } = params;
  const lastListenedAt = listens[listens.length - 1]?.listened_at;
  const hasOlder = typeof lastListenedAt === 'number'
    && listens.length >= limit
    && (oldestListenTs === undefined || lastListenedAt > oldestListenTs);

  return buildPaginationMeta(
    { page, perPage: limit },
    hasOlder ? { nextCursor: String(lastListenedAt) } : { totalPages: page },
  );
}
