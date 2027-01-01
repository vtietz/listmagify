/**
 * Hook for the virtual "Liked Songs" playlist.
 * 
 * Uses the same saved tracks API endpoint as the index service,
 * providing infinite query pagination for the virtual playlist panel.
 */

'use client';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { apiFetch } from '@/lib/api/client';
import { loadPageOutsideDrag } from '@/lib/spotify/mutations/reorderReload';
import { getQuerySignal } from '@/lib/api/querySignal';
import { useRetryAfterRateLimit } from './useRetryAfterRateLimit';
import { useSavedTracksStore } from './useSavedTracksIndex';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { DEFAULT_MUSIC_PROVIDER_ID } from '@/lib/music-provider/providerId';
import {
  LIKED_SONGS_PLAYLIST_ID,
  isLikedSongsPlaylist,
} from '@/lib/sync/likedSongs';

export { LIKED_SONGS_PLAYLIST_ID, isLikedSongsPlaylist };

/**
 * Virtual playlist metadata
 */
export const LIKED_SONGS_METADATA = {
  id: LIKED_SONGS_PLAYLIST_ID,
  name: 'Liked Songs',
  description: 'Your saved tracks',
  ownerName: 'You',
  image: null, // Could use a heart icon or Spotify's liked songs artwork
  isPublic: false,
};

const LIKED_PLAYLIST_METADATA_BY_PROVIDER: Record<MusicProviderId, typeof LIKED_SONGS_METADATA> = {
  spotify: LIKED_SONGS_METADATA,
  tidal: {
    ...LIKED_SONGS_METADATA,
    name: 'My Tracks',
    description: 'Tracks saved to your collection',
  },
};

export function getLikedPlaylistMetadata(providerId: MusicProviderId): typeof LIKED_SONGS_METADATA {
  return LIKED_PLAYLIST_METADATA_BY_PROVIDER[providerId];
}

interface LikedTracksPage {
  tracks: Track[];
  total: number;
  nextCursor: string | null;
}

interface UseLikedVirtualPlaylistResult {
  /** All tracks flattened from all pages */
  allTracks: Track[];
  /** Total track count */
  total: number;
  /** Whether initial page is loading */
  isLoading: boolean;
  /** Whether additional pages are being fetched */
  isFetchingNextPage: boolean;
  /** Whether query is currently refetching */
  isRefetching: boolean;
  /** Whether all pages have been loaded */
  hasLoadedAll: boolean;
  /** Error if any */
  error: Error | null;
  /** Fetch next page manually */
  fetchNextPage: () => void;
  /** Whether there's a next page */
  hasNextPage: boolean;
  /** Timestamp when data was last updated */
  dataUpdatedAt: number;
}

interface UseLikedVirtualPlaylistOptions {
  enabled?: boolean;
}

/**
 * Query key for liked virtual playlist
 */
export const likedPlaylistKey = (providerId: MusicProviderId) => ['liked-virtual-playlist', providerId] as const;

type PagedQuery = {
  data: { pages: unknown[] } | undefined;
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: (options: { cancelRefetch: boolean }) => Promise<unknown>;
};

/** Loads the remaining pages one after the other; a failed page stops this. */
function useLoadRemainingPages(
  { data, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage }: PagedQuery,
  queryKey: ReturnType<typeof likedPlaylistKey>,
  isEnabled: boolean,
): void {
  const queryClient = useQueryClient();
  const pageCount = data?.pages.length ?? 0;
  const shouldLoadNextPage = isEnabled && hasNextPage && !isFetching && !isFetchNextPageError;

  useEffect(() => {
    if (!shouldLoadNextPage) return undefined;
    return loadPageOutsideDrag({ queryClient, queryKey, load: () => fetchNextPage({ cancelRefetch: false }) });
  }, [shouldLoadNextPage, pageCount, queryClient, queryKey, fetchNextPage]);
}

/**
 * Hook for loading the virtual "Liked Songs" playlist with infinite pagination.
 * 
 * This provides the track data for the virtual playlist panel while also
 * feeding the global saved tracks index for heart icon rendering.
 * 
 * @example
 * ```tsx
 * const { allTracks, isLoading, hasLoadedAll } = useLikedVirtualPlaylist();
 * ```
 */
export function useLikedVirtualPlaylist(
  providerId: MusicProviderId = DEFAULT_MUSIC_PROVIDER_ID,
  options?: UseLikedVirtualPlaylistOptions,
): UseLikedVirtualPlaylistResult {
  const { enabled = true } = options ?? {};
  const addToLikedSet = useSavedTracksStore((state) => state.addToLikedSet);
  const setTotal = useSavedTracksStore((state) => state.setTotal);

  const queryKey = useMemo(() => likedPlaylistKey(providerId), [providerId]);
  const queryResult = useInfiniteQuery({
    queryKey,
    queryFn: async (context: { pageParam: string | null; signal: AbortSignal }): Promise<LikedTracksPage> => {
      const { pageParam } = context;
      const url = pageParam
        ? `/api/liked/tracks?provider=${providerId}&limit=50&nextCursor=${encodeURIComponent(pageParam)}`
        : `/api/liked/tracks?provider=${providerId}&limit=50`;

      const response = await apiFetch<LikedTracksPage>(url, { signal: await getQuerySignal(context) });

      // Also feed the global liked set for heart icon rendering
      const ids = response.tracks
        .map(t => t.id)
        .filter((id): id is string => id !== null);
      
      if (ids.length > 0) {
        addToLikedSet(ids);
      }
      setTotal(response.total);

      return response;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: LikedTracksPage) => lastPage.nextCursor,
    enabled,
    staleTime: 5 * 60 * 1000, // 5 minutes
    gcTime: 10 * 60 * 1000, // 10 minutes
  });
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isRefetching,
    isLoading,
    error,
    dataUpdatedAt,
  } = queryResult;

  // Flatten all pages into a single track array with positions
  const allTracks = useMemo(() => {
    if (!data?.pages) return [];
    
    let position = 0;
    return data.pages.flatMap((page: LikedTracksPage) =>
      page.tracks.map((track: Track) => ({
        ...track,
        position: position++,
        originalPosition: track.position ?? position - 1,
      }))
    );
  }, [data?.pages]);

  // Get total from the latest page
  const total = data?.pages?.[data.pages.length - 1]?.total ?? 0;

  // Determine if all pages are loaded
  const hasLoadedAll = !hasNextPage && !isLoading;

  useRetryAfterRateLimit(queryResult, queryKey, enabled);
  useLoadRemainingPages(queryResult, queryKey, enabled);

  return {
    allTracks,
    total,
    isLoading,
    isFetchingNextPage,
    isRefetching,
    hasLoadedAll,
    error: error as Error | null,
    fetchNextPage,
    hasNextPage: hasNextPage ?? false,
    dataUpdatedAt,
  };
}

