/**
 * Hook for making a playlist hold exactly the given tracks.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import type { MusicProviderId } from '@/lib/music-provider/types';
import { eventBus } from '@/lib/sync/eventBus';
import { toast } from '@/lib/ui/toast';

interface OverwritePlaylistParams {
  providerId: MusicProviderId;
  playlistId: string;
  /** Every current entry in order, '' for unavailable ones */
  expectedUris: string[];
  trackUris: string[];
}

export function useOverwritePlaylist() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ playlistId, providerId, expectedUris, trackUris }: OverwritePlaylistParams) =>
      apiFetch<{ snapshotId: string | null }>(`/api/playlists/${playlistId}/contents?provider=${providerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedUris, trackUris }),
        suppressErrorDialog: true,
      }),
    onError: (error: Error) => {
      toast.error(`Failed to overwrite playlist: ${error.message}`);
    },
    // Also after an error: some of the changes may have been applied
    onSettled: async (_data: unknown, _error: Error | null, { playlistId, providerId }: OverwritePlaylistParams) => {
      eventBus.emit('playlist:update', { playlistId, providerId, cause: 'reorder' });
      await queryClient.invalidateQueries({ queryKey: playlistTracksInfiniteByProvider(playlistId, providerId) });
    },
  });
}
