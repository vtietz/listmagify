/**
 * ListenBrainz browse hooks: availability status and an infinite track query.
 *
 * Recent listens page by timestamp cursor (`max_ts`); loved and top tracks
 * page by page number. Track DTOs share the Last.fm display/payload helpers,
 * since both are provider-less ImportedTrackDTOs matched at drop time.
 */

import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import {
  lastfmToTrack,
  type IndexedTrackDTO,
  type LastfmTrack,
} from '@features/split-editor/browse/hooks/useLastfmTracks';
import type {
  ImportNotice,
  ImportPaginationMeta,
  ImportedTrackDTO,
  ImportSource,
  ListenBrainzRange,
  ListenBrainzSourceKind,
} from '@/lib/importers/types';

export const LISTENBRAINZ_PAGE_SIZE = 50;

/**
 * ListenBrainz asks clients not to paginate through a user's entire history
 * via the listens endpoint, so infinite scroll stops after this many pages
 * (1000 listens) of recent listens.
 */
export const LISTENBRAINZ_RECENT_MAX_PAGES = 20;

export interface ListenBrainzResponse {
  enabled: boolean;
  tracks: ImportedTrackDTO[];
  pagination: ImportPaginationMeta;
  source: ImportSource;
  period?: ListenBrainzRange;
  notice?: ImportNotice;
}

export interface ListenBrainzPageParam {
  page: number;
  cursor?: string;
}

export function getNextListenBrainzPageParam(
  lastPage: ListenBrainzResponse,
  source: ListenBrainzSourceKind,
): ListenBrainzPageParam | undefined {
  const { page, totalPages, nextCursor } = lastPage.pagination;

  if (nextCursor) {
    if (source === 'recent' && page >= LISTENBRAINZ_RECENT_MAX_PAGES) {
      return undefined;
    }
    return { page: page + 1, cursor: nextCursor };
  }

  if (totalPages && page < totalPages) {
    return { page: page + 1 };
  }
  return undefined;
}

export function buildListenBrainzRequestPath(params: {
  source: ListenBrainzSourceKind;
  username: string;
  pageParam: ListenBrainzPageParam;
  period: ListenBrainzRange;
}): string {
  const { source, username, pageParam, period } = params;
  const query = new URLSearchParams({
    user: username.trim().toLowerCase(),
    page: String(pageParam.page),
    limit: String(LISTENBRAINZ_PAGE_SIZE),
  });
  if (pageParam.cursor) {
    query.set('cursor', pageParam.cursor);
  }
  if (source === 'top') {
    query.set('period', period);
  }
  return `/api/listenbrainz/${source}?${query}`;
}

/** Flattens pages with a running index (pages may be shorter than the page size). */
export function flattenListenBrainzPages(pages: ListenBrainzResponse[] | undefined): IndexedTrackDTO[] {
  if (!pages) return [];
  let globalIndex = 0;
  return pages.flatMap((page) => page.tracks.map((track) => ({ ...track, globalIndex: globalIndex++ })));
}

/** Display Track for a ListenBrainz DTO (same shape as Last.fm rows, own URI scheme). */
export function listenbrainzToTrack(dto: IndexedTrackDTO): LastfmTrack {
  return { ...lastfmToTrack(dto), uri: `listenbrainz:${dto.artistName}:${dto.trackName}` };
}

export function useListenBrainzStatus(): { listenbrainzEnabled: boolean; isStatusLoaded: boolean } {
  const { data, isFetched } = useQuery({
    queryKey: ['listenbrainz-status'],
    queryFn: async () => {
      try {
        const response = await fetch('/api/listenbrainz/status');
        if (!response.ok) return { enabled: false };
        const body = await response.json();
        return { enabled: body.enabled === true };
      } catch {
        return { enabled: false };
      }
    },
    staleTime: Infinity,
    retry: false,
  });

  return { listenbrainzEnabled: data?.enabled ?? false, isStatusLoaded: isFetched };
}

interface UseListenBrainzTracksParams {
  username: string;
  source: ListenBrainzSourceKind;
  period: ListenBrainzRange;
  enabled?: boolean;
}

export function useListenBrainzTracks({ username, source, period, enabled = true }: UseListenBrainzTracksParams) {
  const user = username.trim().toLowerCase();

  const query = useInfiniteQuery<
    ListenBrainzResponse,
    Error,
    { pages: ListenBrainzResponse[] },
    readonly unknown[],
    ListenBrainzPageParam
  >({
    queryKey: ['listenbrainz-browse', source, user, source === 'top' ? period : null],
    queryFn: ({ pageParam }) =>
      // Errors (e.g. unknown username) are shown inline in the browse list.
      apiFetch<ListenBrainzResponse>(
        buildListenBrainzRequestPath({ source, username: user, pageParam, period }),
        { suppressErrorDialog: true },
      ),
    initialPageParam: { page: 1 },
    getNextPageParam: (lastPage) => getNextListenBrainzPageParam(lastPage, source),
    enabled: enabled && user.length > 0,
    staleTime: 2 * 60 * 1000,
  });

  const allListenBrainzTracks = useMemo(() => flattenListenBrainzPages(query.data?.pages), [query.data?.pages]);
  const allTracks = useMemo(() => allListenBrainzTracks.map(listenbrainzToTrack), [allListenBrainzTracks]);
  const notice = query.data?.pages[0]?.notice;

  return {
    ...query,
    isFetchNextPageError: query.isFetchNextPageError,
    allListenBrainzTracks,
    allTracks,
    notice,
  };
}
