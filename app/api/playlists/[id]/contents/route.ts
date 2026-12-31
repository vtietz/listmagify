import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handlePlaylistOrderRequest } from '@/app/api/_shared/playlistOrderRoute';
import { MAX_IMPORT_ROWS } from '@/lib/playlist-csv/playlistCsv';
import { overwritePlaylist } from '@/lib/services/playlistOverwriteService';
import { noteSmartSyncPlaylistEdited } from '@/lib/sync/syncSchedule';

const bodySchema = z.object({
  expectedUris: z.array(z.string()),
  trackUris: z.array(z.string().min(1)).min(1).max(MAX_IMPORT_ROWS),
});

/**
 * PUT /api/playlists/[id]/contents
 *
 * Makes the playlist hold exactly the given tracks in the given order.
 *
 * Body: { expectedUris: string[] (current entries, '' for unavailable ones), trackUris: string[] }
 * Returns: { snapshotId: string | null }, 409 if the playlist is no longer `expectedUris`,
 *   or 422 if it holds entries that cannot be re-added
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handlePlaylistOrderRequest(request, params, bodySchema, async (target, { expectedUris, trackUris }) => {
    try {
      return await overwritePlaylist(target, expectedUris, trackUris);
    } finally {
      // A failure part way may have changed the playlist too.
      noteSmartSyncPlaylistEdited(target.providerId, target.playlistId);
    }
  });
}
