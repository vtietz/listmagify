/**
 * Shared types for listening-history importers (Last.fm, ListenBrainz)
 */

/**
 * Normalized track data from an external source (Last.fm, etc.)
 */
export interface ImportedTrackDTO {
  /** Artist name */
  artistName: string;
  /** Track name */
  trackName: string;
  /** Album name (optional) */
  albumName?: string;
  /** MusicBrainz ID (optional) */
  mbid?: string;
  /** When the track was played/scrobbled (Unix timestamp) */
  playedAt?: number;
  /** Play count (for top tracks) */
  playcount?: number;
  /** URL to the track on the source service */
  sourceUrl?: string;
  /** Whether track is currently playing (for recent tracks) */
  nowPlaying?: boolean;
}

/**
 * Result of matching an imported track to a provider track.
 */
export interface MatchResult {
  /** Original imported track */
  imported: ImportedTrackDTO;
  /** Matched provider track (preferred provider-neutral field) */
  matchedTrack?: MatchedTrack;
  /** Matched Spotify track (if found) */
  spotifyTrack?: SpotifyMatchedTrack;
  /** Match confidence: 'high', 'medium', 'low', 'none' */
  confidence: MatchConfidence;
  /** Match score (0-100) */
  score: number;
  /** Alternative candidates for manual selection */
  candidates?: MatchedTrack[];
}

export type MatchConfidence = 'high' | 'medium' | 'low' | 'none';

/**
 * Provider track data relevant for matching
 */
export interface MatchedTrack {
  id: string;
  uri: string;
  name: string;
  artists: string[];
  album?: {
    id?: string | null;
    name?: string | null;
  };
  durationMs: number;
  popularity?: number;
}

// Backward-compatible alias for existing imports and UI usage.
export type SpotifyMatchedTrack = MatchedTrack;

/**
 * Pagination metadata for imported tracks
 */
export interface ImportPaginationMeta {
  page: number;
  perPage: number;
  totalPages?: number;
  totalItems?: number;
  /**
   * Opaque cursor for the next page, for services that paginate by cursor
   * instead of page number (ListenBrainz recent listens: a `max_ts`).
   */
  nextCursor?: string;
}

/** Non-error notices an import source can attach to an otherwise empty response. */
export type ImportNotice = 'stats-pending';

/**
 * Response from a track import source
 */
export interface ImportResponse {
  tracks: ImportedTrackDTO[];
  pagination: ImportPaginationMeta;
  source: ImportSource;
  notice?: ImportNotice;
}

export type ImportSource =
  | 'lastfm-recent'
  | 'lastfm-loved'
  | 'lastfm-top'
  | 'lastfm-weekly'
  | 'listenbrainz-recent'
  | 'listenbrainz-loved'
  | 'listenbrainz-top';

/**
 * Stats ranges for ListenBrainz top tracks. Calendar ranges, not rolling windows:
 * `week` is the previous calendar week, `this_week` the current one.
 */
export type ListenBrainzRange =
  | 'this_week'
  | 'week'
  | 'this_month'
  | 'month'
  | 'quarter'
  | 'half_yearly'
  | 'this_year'
  | 'year'
  | 'all_time';

/**
 * Period options for Last.fm top tracks
 */
export type LastfmPeriod = 'overall' | '7day' | '1month' | '3month' | '6month' | '12month';

/**
 * Parameters for fetching Last.fm tracks
 */
export interface LastfmFetchParams {
  username: string;
  page?: number;
  limit?: number;
  /** Period for top tracks */
  period?: LastfmPeriod;
  /** From/to timestamps for weekly charts */
  from?: number;
  to?: number;
}

/** ListenBrainz track lists (no weekly chart, unlike Last.fm). */
export type ListenBrainzSourceKind = 'recent' | 'loved' | 'top';

/**
 * Parameters for fetching ListenBrainz tracks
 */
export interface ListenBrainzFetchParams {
  username: string;
  page?: number;
  limit?: number;
  /** Exclusive upper timestamp for recent listens (cursor) */
  maxTs?: number;
  /** Stats range for top tracks */
  range?: ListenBrainzRange;
}
