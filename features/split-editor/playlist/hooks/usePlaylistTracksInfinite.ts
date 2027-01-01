/**
 * Infinite query hook for loading all playlist tracks.
 * 
 * This hook uses TanStack Query's useInfiniteQuery as the single source of truth
 * for playlist track data. Key features:
 * 
 * 1. Loads all pages (and keeps loading after refetches) for instant search
 * 2. Uses placeholderData to prevent undefined flashes during refetch
 * 3. Disables background refetches to prevent data resets during DnD
 * 4. Supports optimistic updates for reorder/add/remove operations
 */

'use client';

import { useEffect, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useRetryAfterRateLimit } from '@features/playlists/hooks/useRetryAfterRateLimit';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { getQuerySignal } from '@/lib/api/querySignal';
import { loadPageOutsideDrag } from '@/lib/spotify/mutations/reorderReload';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { Track } from '@/lib/music-provider/types';

interface PlaylistTracksPage {
  tracks: Track[];
  snapshotId: string;
  total: number;
  nextCursor: string | null;
}

// Re-export the InfiniteData type for use in mutations
export interface InfinitePlaylistData {
  pages: PlaylistTracksPage[];
  pageParams: (string | null)[];
}

interface UsePlaylistTracksInfiniteOptions {
  playlistId: string | null | undefined;
  providerId?: MusicProviderId;
  enabled?: boolean;
}

interface UsePlaylistTracksInfiniteResult {
  /** All tracks flattened from all pages */
  allTracks: Track[];
  /** Current snapshot ID from the latest page */
  snapshotId: string | undefined;
  /** Total track count from server */
  total: number;
  /** Whether initial page is loading */
  isLoading: boolean;
  /** Whether additional pages are being fetched */
  isFetchingNextPage: boolean;
  /** Whether data is being refetched (e.g., manual reload) */
  isRefetching: boolean;
  /** Whether all pages have been loaded */
  hasLoadedAll: boolean;
  /** Error if any */
  error: Error | null;
  /** Raw infinite data for direct cache manipulation */
  data: InfinitePlaylistData | undefined;
  /** Timestamp when data was last updated (for dependency tracking) */
  dataUpdatedAt: number;
}

function getPlaylistTracksQueryKey(
  playlistId: string | null | undefined,
  providerId: MusicProviderId
) {
  return playlistId
    ? playlistTracksInfiniteByProvider(playlistId, providerId)
    : (['playlist-tracks-infinite', null] as const);
}

function buildPlaylistTracksUrl(
  playlistId: string,
  providerId: MusicProviderId,
  pageParam: string | null
): string {
  if (pageParam) {
    return `/api/playlists/${playlistId}/tracks?nextCursor=${encodeURIComponent(pageParam)}&provider=${providerId}`;
  }

  return `/api/playlists/${playlistId}/tracks?provider=${providerId}`;
}

function createPlaylistTracksQueryFn(
  playlistId: string | null | undefined,
  providerId: MusicProviderId
): (context: { pageParam: string | null; signal: AbortSignal }) => Promise<PlaylistTracksPage> {
  return async (context) => {
    if (!playlistId) {
      throw new Error('No playlist ID');
    }

    const signal = await getQuerySignal(context);
    return apiFetch<PlaylistTracksPage>(buildPlaylistTracksUrl(playlistId, providerId, context.pageParam), { signal });
  };
}

/**
 * Whether another page should be loaded now. Re-evaluated after every fetch, so
 * refetches that end early (playlist grew, cache rebuilt from page 1) keep loading
 * until the server reports no further pages.
 */
function shouldLoadNextPage(params: {
  isEnabled: boolean;
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchNextPageError: boolean;
  isPlaceholderData: boolean;
}): boolean {
  return params.isEnabled
    && params.hasNextPage
    && !params.isFetching
    && !params.isFetchNextPageError
    && !params.isPlaceholderData;
}

function flattenTracksWithGlobalPositions(pages: PlaylistTracksPage[] | undefined): Track[] {
  if (!pages) {
    return [];
  }

  const tracks: Track[] = [];

  for (const page of pages) {
    for (const track of page.tracks) {
      tracks.push({
        ...track,
        position: tracks.length,
      });
    }
  }

  return tracks;
}

function shouldEnablePlaylistTracksQuery(enabled: boolean, playlistId: string | null | undefined): boolean {
  return enabled && !!playlistId;
}

function getSnapshotId(data: InfiniteData<PlaylistTracksPage> | undefined): string | undefined {
  const pages = data?.pages;
  if (!pages || pages.length === 0) {
    return undefined;
  }

  return pages[pages.length - 1]?.snapshotId;
}

function getTotalTracks(data: InfiniteData<PlaylistTracksPage> | undefined): number {
  return data?.pages[0]?.total ?? 0;
}

function getHasLoadedAll(
  data: InfiniteData<PlaylistTracksPage> | undefined,
  hasNextPage: boolean | undefined,
  isFetchingNextPage: boolean
): boolean {
  return !!data && !hasNextPage && !isFetchingNextPage;
}

/**
 * Hook for loading all playlist tracks using infinite query.
 * 
 * Uses TanStack Query's useInfiniteQuery as the authoritative data source.
 * Automatically loads all pages for instant client-side search.
 * 
 * @example
 * ```tsx
 * const { allTracks, isLoading, hasLoadedAll } = usePlaylistTracksInfinite({
 *   playlistId: 'abc123',
 * });
 * ```
 */
export function usePlaylistTracksInfinite({
  playlistId,
  providerId = 'spotify',
  enabled = true,
}: UsePlaylistTracksInfiniteOptions): UsePlaylistTracksInfiniteResult {
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => getPlaylistTracksQueryKey(playlistId, providerId), [playlistId, providerId]);
  const isEnabled = shouldEnablePlaylistTracksQuery(enabled, playlistId);
  const queryResult = useInfiniteQuery<
    PlaylistTracksPage,
    Error,
    InfiniteData<PlaylistTracksPage>,
    readonly unknown[],
    string | null
  >({
    queryKey,
    queryFn: createPlaylistTracksQueryFn(playlistId, providerId),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: PlaylistTracksPage) => lastPage.nextCursor,
    enabled: isEnabled,
    staleTime: 30000, // 30 seconds
    // Keep previous data only while a playlist is still selected.
    // Avoid carrying stale tracks across provider switches that clear playlistId.
    ...(playlistId
      ? {
          placeholderData: (prev: InfiniteData<PlaylistTracksPage> | undefined) => prev,
        }
      : {}),
    // Disable automatic background refetches to prevent data resets during DnD
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Disable structural sharing to ensure position updates trigger re-renders
    structuralSharing: false,
  });

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    isPlaceholderData,
    isLoading,
    isRefetching,
    error,
    dataUpdatedAt,
  } = queryResult;

  // Keep loading pages until the server reports none left (all tracks are needed
  // client-side for search, sorting and DnD positions).
  const pageCount = data?.pages.length ?? 0;
  useEffect(() => {
    if (!shouldLoadNextPage({
      isEnabled,
      hasNextPage: Boolean(hasNextPage),
      isFetching,
      isFetchNextPageError,
      isPlaceholderData,
    })) {
      return undefined;
    }

    return loadPageOutsideDrag({ queryClient, queryKey, load: () => fetchNextPage({ cancelRefetch: false }) });
  }, [queryClient, queryKey, isEnabled, pageCount, hasNextPage, isFetching, isFetchNextPageError, isPlaceholderData, fetchNextPage]);

  // A failed page stops the loading above, so it has to be asked for again.
  useRetryAfterRateLimit(queryResult, queryKey, isEnabled);

  // Flatten all pages into a single tracks array with stable reference
  // Include dataUpdatedAt in deps to trigger re-memoization when cache is updated via setQueryData
  const pages = data?.pages;
  const allTracks = useMemo(() => {
    void dataUpdatedAt;
    return flattenTracksWithGlobalPositions(pages);
  }, [pages, dataUpdatedAt]);

  // Get latest snapshot ID from most recent page
  const snapshotId = getSnapshotId(data);
  
  // Get total from first page (Spotify returns total in all pages)
  const total = getTotalTracks(data);
  
  // Check if all pages have been loaded
  const hasLoadedAll = getHasLoadedAll(data, hasNextPage, isFetchingNextPage);

  return {
    allTracks,
    snapshotId,
    total,
    isLoading,
    isFetchingNextPage,
    isRefetching,
    hasLoadedAll,
    error: error as Error | null,
    data,
    dataUpdatedAt,
  };
}

/**
 * Helper to get the query key for a playlist's infinite tracks query.
 * Useful for cache manipulation in mutations.
 */
export function getPlaylistTracksInfiniteKey(
  playlistId: string,
  providerId: MusicProviderId = 'spotify'
) {
  return playlistTracksInfiniteByProvider(playlistId, providerId);
}
