/**
 * Hook for moving several, possibly scattered, tracks to one position in a playlist.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { applyReorderToInfinitePages } from '@/lib/dnd/sortUtils';
import { DEFAULT_MUSIC_PROVIDER_ID } from '@/lib/music-provider/providerId';
import { planMovesToTarget } from '@/lib/sync/reorderMoves';
import { toast } from '@/lib/ui/toast';
import { cancelPlaylistQueries, rollbackPlaylistCaches, snapshotPlaylistCaches } from './helpers';
import { finishReorder, reloadOutsideDrag } from './reorderReload';
import type { InfinitePlaylistData, MoveTracksParams } from './types';

export function useMoveTracks() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ playlistId, providerId = DEFAULT_MUSIC_PROVIDER_ID, tracks, toIndex }: MoveTracksParams) =>
      apiFetch<{ snapshotId: string | null }>(
        `/api/playlists/${playlistId}/move-tracks?provider=${providerId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tracks, toIndex }),
          suppressErrorDialog: true,
        }
      ),
    onMutate: async ({ playlistId, providerId = DEFAULT_MUSIC_PROVIDER_ID, tracks, toIndex }: MoveTracksParams) => {
      await cancelPlaylistQueries(queryClient, playlistId, providerId);
      const previous = snapshotPlaylistCaches(queryClient, playlistId, providerId);

      if (previous.previousInfiniteData) {
        const moves = planMovesToTarget(tracks.flatMap((track) => track.positions), toIndex);
        queryClient.setQueryData(
          playlistTracksInfiniteByProvider(playlistId, providerId),
          moves.reduce<Parameters<typeof applyReorderToInfinitePages>[0]>(
            (data, move) => applyReorderToInfinitePages(data, move.fromIndex, move.toIndex),
            previous.previousInfiniteData
          )
        );
      }

      return previous;
    },
    onSuccess: ({ snapshotId }: { snapshotId: string | null }, { playlistId, providerId = DEFAULT_MUSIC_PROVIDER_ID }: MoveTracksParams) => {
      finishReorder(queryClient, playlistId, providerId, snapshotId);
    },
    onError: (
      error: Error,
      { playlistId, providerId = DEFAULT_MUSIC_PROVIDER_ID }: MoveTracksParams,
      context: { previousInfiniteData: InfinitePlaylistData | undefined } | undefined
    ) => {
      if (context?.previousInfiniteData) {
        rollbackPlaylistCaches(queryClient, playlistId, providerId, {
          previousInfiniteData: context.previousInfiniteData,
        });
      }
      // Some of the moves may have been applied: show the playlist's real state
      reloadOutsideDrag(queryClient, playlistTracksInfiniteByProvider(playlistId, providerId));
      toast.error(`Failed to move tracks: ${error.message}`);
    },
  });
}
