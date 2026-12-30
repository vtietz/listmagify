/**
 * Hook for checking if tracks already exist in playlists.
 * Uses React Query's cached data for efficient lookups.
 */

import { useCallback } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';

interface PlaylistTracksPage {
  tracks: Track[];
  snapshotId: string;
  total: number;
  nextCursor: string | null;
}

type InfinitePlaylistData = InfiniteData<PlaylistTracksPage>;

export interface PlaylistRef {
  playlistId: string;
  providerId: MusicProviderId;
}

export interface TrackPosition {
  /** Track URI */
  uri: string;
  /** Position in playlist */
  position: number;
}

export interface DuplicateCheckResult {
  /** Playlist ID */
  playlistId: string;
  /** Playlist name (if available in cache) */
  playlistName?: string;
  /** Track URIs that already exist in this playlist */
  existingUris: string[];
  /** Track URIs that don't exist in this playlist */
  newUris: string[];
  /** Positions of existing tracks (for move operations) */
  existingPositions: TrackPosition[];
}

/**
 * Hook that provides functions to check if tracks exist in playlists.
 */
export function usePlaylistTrackCheck() {
  const queryClient = useQueryClient();

  /**
   * Get all track URIs currently cached for a playlist.
   */
  const getPlaylistTrackUris = useCallback((playlistId: string, providerId: MusicProviderId): Set<string> => {
    const data = queryClient.getQueryData<InfinitePlaylistData>(
      playlistTracksInfiniteByProvider(playlistId, providerId)
    );

    if (!data?.pages) {
      return new Set();
    }

    const uris = new Set<string>();
    for (const page of data.pages) {
      for (const track of page.tracks) {
        if (track.uri) {
          uris.add(track.uri);
        }
      }
    }

    return uris;
  }, [queryClient]);

  /**
   * Get track positions for given URIs in a playlist.
   */
  const getTrackPositions = useCallback((
    playlistId: string,
    providerId: MusicProviderId,
    trackUris: string[]
  ): TrackPosition[] => {
    const data = queryClient.getQueryData<InfinitePlaylistData>(
      playlistTracksInfiniteByProvider(playlistId, providerId)
    );

    if (!data?.pages) {
      return [];
    }

    const uriSet = new Set(trackUris);
    const positions: TrackPosition[] = [];

    // Cached positions can be relative to their page, so count across pages instead.
    data.pages.flatMap((page) => page.tracks).forEach((track, position) => {
      if (track.uri && uriSet.has(track.uri)) {
        positions.push({ uri: track.uri, position });
      }
    });

    return positions;
  }, [queryClient]);

  /**
   * Check which track URIs already exist in a playlist.
   */
  const checkDuplicates = useCallback((
    { playlistId, providerId }: PlaylistRef,
    trackUris: string[]
  ): DuplicateCheckResult => {
    const existingUris = getPlaylistTrackUris(playlistId, providerId);

    const duplicates: string[] = [];
    const newTracks: string[] = [];

    for (const uri of trackUris) {
      if (existingUris.has(uri)) {
        duplicates.push(uri);
      } else {
        newTracks.push(uri);
      }
    }

    // Get positions for existing tracks
    const existingPositions = getTrackPositions(playlistId, providerId, duplicates);

    return {
      playlistId,
      existingUris: duplicates,
      newUris: newTracks,
      existingPositions,
    };
  }, [getPlaylistTrackUris, getTrackPositions]);

  /**
   * Check duplicates across multiple playlists.
   */
  const checkDuplicatesMultiple = useCallback((
    playlists: PlaylistRef[],
    trackUris: string[]
  ): DuplicateCheckResult[] => {
    return playlists.map((playlist) => checkDuplicates(playlist, trackUris));
  }, [checkDuplicates]);

  /**
   * Check if any of the given track URIs exist in any of the given playlists.
   * Returns summary info about duplicates found.
   */
  const checkForAnyDuplicates = useCallback((
    playlists: PlaylistRef[],
    trackUris: string[]
  ): {
    hasDuplicates: boolean;
    results: DuplicateCheckResult[];
    totalDuplicateCount: number;
    playlistsWithDuplicates: string[];
  } => {
    const results = checkDuplicatesMultiple(playlists, trackUris);
    const playlistsWithDuplicates = results
      .filter(r => r.existingUris.length > 0)
      .map(r => r.playlistId);

    return {
      hasDuplicates: playlistsWithDuplicates.length > 0,
      results,
      totalDuplicateCount: results.reduce((sum, r) => sum + r.existingUris.length, 0),
      playlistsWithDuplicates,
    };
  }, [checkDuplicatesMultiple]);

  return {
    getPlaylistTrackUris,
    getTrackPositions,
    checkDuplicates,
    checkDuplicatesMultiple,
    checkForAnyDuplicates,
  };
}
