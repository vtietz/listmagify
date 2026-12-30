import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handlePlaylistOrderRequest } from '@/app/api/_shared/playlistOrderRoute';
import { logTrackReorder } from '@/lib/metrics/api-helpers';
import { movePlaylistTracks } from '@/lib/services/playlistOrderService';
import { noteSmartSyncPlaylistEdited } from '@/lib/sync/syncSchedule';

const indexSchema = z.number().int().nonnegative();
const bodySchema = z.object({
  tracks: z.array(z.object({ uri: z.string(), positions: z.array(indexSchema).min(1) })).min(1),
  toIndex: indexSchema,
});

/**
 * PUT /api/playlists/[id]/move-tracks
 *
 * Moves several, possibly scattered, tracks in front of one position.
 *
 * Body: { tracks: Array<{ uri: string, positions: number[] }>, toIndex: number }
 * Returns: { snapshotId: string | null }, or 409 if the playlist changed
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handlePlaylistOrderRequest(request, params, bodySchema, async (target, { tracks, toIndex }) => {
    const result = await movePlaylistTracks(target, tracks, toIndex);
    const movedCount = tracks.reduce((count, track) => count + track.positions.length, 0);
    logTrackReorder(target.playlistId, movedCount).catch(() => {});
    noteSmartSyncPlaylistEdited(target.providerId, target.playlistId);
    return result;
  });
}
