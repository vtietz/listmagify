/**
 * Hook for fetching playlist metadata and permissions.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { playlistMetaByProvider } from '@/lib/api/queryKeys';
import { getLikedPlaylistMetadata, isLikedSongsPlaylist } from '@features/playlists/hooks/useLikedVirtualPlaylist';
import { useProviderQueryEnabled } from '@features/auth/hooks/useProviderQueryEnabled';
import { useProviderUserId } from '@shared/hooks/useProviderUserId';
import type { MusicProviderId } from '@/lib/music-provider/types';

type PlaylistMetaData = {
  id: string;
  name: string;
  description: string;
  owner: { id: string; displayName: string };
  collaborative: boolean;
  tracksTotal: number;
  isPublic: boolean;
};

/** Undefined until the playlist and, where it matters, the user are known. */
function resolveIsEditable(playlist: PlaylistMetaData | undefined, userId: string | undefined): boolean | undefined {
  if (!playlist) return undefined;
  if (playlist.collaborative) return true;
  return userId === undefined ? undefined : playlist.owner?.id === userId;
}

export function usePlaylistMetaPermissions(
  playlistId: string | null | undefined,
  providerId: MusicProviderId
) {
  const isProviderReady = useProviderQueryEnabled(providerId);
  const isLikedPlaylist = isLikedSongsPlaylist(playlistId);
  const likedPlaylistMetadata = getLikedPlaylistMetadata(providerId);

  const [playlistName, setPlaylistName] = useState<string>('');
  const [playlistDescription, setPlaylistDescription] = useState<string>('');
  const [playlistIsPublic, setPlaylistIsPublic] = useState<boolean>(false);

  // Playlist metadata query
  const { data: playlistMetaData } = useQuery({
    queryKey:
      playlistId && !isLikedPlaylist
        ? playlistMetaByProvider(playlistId, providerId)
        : ['playlist', null],
    queryFn: async () => {
      if (!playlistId || isLikedPlaylist) throw new Error('No playlist ID');
      return apiFetch<PlaylistMetaData>(`/api/playlists/${playlistId}?provider=${providerId}`);
    },
    enabled: !!playlistId && !isLikedPlaylist && isProviderReady,
    staleTime: 60000,
  });

  // Update name/description from metadata
  useEffect(() => {
    if (isLikedPlaylist) {
      setPlaylistName(likedPlaylistMetadata.name);
      setPlaylistDescription(likedPlaylistMetadata.description ?? '');
      setPlaylistIsPublic(false);
    } else if (playlistMetaData?.name) {
      setPlaylistName(playlistMetaData.name);
      setPlaylistDescription(playlistMetaData.description ?? '');
      setPlaylistIsPublic(playlistMetaData.isPublic ?? false);
    }
  }, [playlistMetaData, isLikedPlaylist, likedPlaylistMetadata]);

  // The metadata names the owner, so permissions need no request of their own.
  const userId = useProviderUserId(providerId, !!playlistId && !isLikedPlaylist && isProviderReady);
  const canEdit = resolveIsEditable(playlistMetaData, userId);
  const permissionsData = useMemo(
    () => (canEdit === undefined ? undefined : { isEditable: canEdit }),
    [canEdit],
  );

  // Liked songs are never editable
  const isEditable = isLikedPlaylist ? false : (permissionsData?.isEditable || false);

  return {
    playlistName,
    playlistDescription,
    playlistIsPublic,
    isEditable,
    permissionsData,
    isLikedPlaylist,
  };
}
