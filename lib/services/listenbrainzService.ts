/**
 * ListenBrainz listening-history service: query parsing, adapter dispatch,
 * and error mapping to route errors.
 */

import { z } from 'zod';
import { isAppRouteError, routeErrors } from '@/lib/errors';
import { fetchListenBrainzTracks } from '@/lib/importers/listenbrainz/adapter';
import { isListenBrainzAvailable, ListenBrainzApiError } from '@/lib/importers/listenbrainz/client';
import { DEFAULT_LISTENBRAINZ_RANGE, LISTENBRAINZ_RANGES } from '@/lib/importers/listenbrainz/ranges';
import type {
  ImportResponse,
  ListenBrainzFetchParams,
  ListenBrainzRange,
  ListenBrainzSourceKind,
} from '@/lib/importers/types';

export type ListenBrainzHistoryResult = ImportResponse & { period?: ListenBrainzRange };

const listenbrainzQuerySchema = z.object({
  user: z.string().trim().min(1, 'Username is required').transform((value) => value.toLowerCase()),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(25).max(100).default(50),
  cursor: z.coerce.number().int().positive('Invalid cursor').optional(),
});

/** Parses `user`, `page`, `limit`, optional `cursor` (recent) and `period` (top). */
export function parseListenBrainzQuery(
  source: ListenBrainzSourceKind,
  searchParams: URLSearchParams,
): ListenBrainzFetchParams {
  const cursor = searchParams.get('cursor');
  const parsed = listenbrainzQuerySchema.safeParse({
    user: searchParams.get('user') ?? '',
    page: searchParams.get('page') ?? '1',
    limit: searchParams.get('limit') ?? '50',
    ...(cursor ? { cursor } : {}),
  });

  if (!parsed.success) {
    throw routeErrors.validation(parsed.error.issues[0]?.message ?? 'Invalid query');
  }

  const { user, page, limit } = parsed.data;
  const params: ListenBrainzFetchParams = { username: user, page, limit };
  if (source === 'recent' && parsed.data.cursor !== undefined) {
    params.maxTs = parsed.data.cursor;
  }
  if (source === 'top') {
    params.range = parseListenBrainzRange(searchParams);
  }
  return params;
}

export function parseListenBrainzRange(searchParams: URLSearchParams): ListenBrainzRange {
  const value = searchParams.get('period');
  return value !== null && (LISTENBRAINZ_RANGES as readonly string[]).includes(value)
    ? value as ListenBrainzRange
    : DEFAULT_LISTENBRAINZ_RANGE;
}

export function assertListenBrainzAvailable(): void {
  if (!isListenBrainzAvailable()) {
    throw routeErrors.featureDisabled('ListenBrainz import is not enabled');
  }
}

/** Maps adapter errors to route errors (404 unknown user, 429, 400, 502 otherwise). */
export function mapListenBrainzError(error: unknown): never {
  if (isAppRouteError(error)) throw error;

  const message = error instanceof Error ? error.message : 'Internal server error';
  if (error instanceof ListenBrainzApiError) {
    if (error.httpStatus === 404) {
      throw routeErrors.notFound('ListenBrainz user not found. Check the username spelling.');
    }
    if (error.httpStatus === 429) {
      throw routeErrors.rateLimit('Rate limit exceeded. Please try again later.');
    }
    if (error.httpStatus === 400) {
      throw routeErrors.validation(message);
    }
  }
  throw routeErrors.upstreamFailure(message);
}

/** Fetches a ListenBrainz track list; errors are mapped to route errors. */
export async function getListenBrainzHistory(
  source: ListenBrainzSourceKind,
  searchParams: URLSearchParams,
): Promise<ListenBrainzHistoryResult> {
  assertListenBrainzAvailable();
  const params = parseListenBrainzQuery(source, searchParams);

  try {
    const result = await fetchListenBrainzTracks(source, params);
    return params.range ? { ...result, period: params.range } : result;
  } catch (error) {
    return mapListenBrainzError(error);
  }
}
