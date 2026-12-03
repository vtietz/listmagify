/**
 * Shared DTO builders for listening-history importers.
 *
 * Only defined optional properties are set, as required by
 * `exactOptionalPropertyTypes`.
 */

import type { ImportedTrackDTO, ImportPaginationMeta } from './types';

export function buildTrackDTO(base: { artistName: string; trackName: string }, optionals: {
  albumName?: string | undefined;
  mbid?: string | undefined;
  playedAt?: number | undefined;
  playcount?: number | undefined;
  sourceUrl?: string | undefined;
  nowPlaying?: boolean | undefined;
}): ImportedTrackDTO {
  const result: ImportedTrackDTO = { ...base };
  if (optionals.albumName !== undefined) result.albumName = optionals.albumName;
  if (optionals.mbid !== undefined) result.mbid = optionals.mbid;
  if (optionals.playedAt !== undefined) result.playedAt = optionals.playedAt;
  if (optionals.playcount !== undefined) result.playcount = optionals.playcount;
  if (optionals.sourceUrl !== undefined) result.sourceUrl = optionals.sourceUrl;
  if (optionals.nowPlaying !== undefined) result.nowPlaying = optionals.nowPlaying;
  return result;
}

export function buildPaginationMeta(base: { page: number; perPage: number }, optionals: {
  totalPages?: number | undefined;
  totalItems?: number | undefined;
  nextCursor?: string | undefined;
}): ImportPaginationMeta {
  const result: ImportPaginationMeta = { ...base };
  if (optionals.totalPages !== undefined) result.totalPages = optionals.totalPages;
  if (optionals.totalItems !== undefined) result.totalItems = optionals.totalItems;
  if (optionals.nextCursor !== undefined) result.nextCursor = optionals.nextCursor;
  return result;
}
