import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handlePlaylistOrderRequest } from '@/app/api/_shared/playlistOrderRoute';
import { verifyPlaylistOrder } from '@/lib/services/playlistOrderService';

const bodySchema = z.object({ uris: z.array(z.string()).min(1) });

/**
 * POST /api/playlists/[id]/verify-order
 *
 * Checks that the playlist still has the given order before index-based moves.
 *
 * Body: { uris: string[] } (every entry in order, '' for unavailable ones)
 * Returns: { snapshotId: string | null }, or 409 if the playlist changed
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handlePlaylistOrderRequest(request, params, bodySchema, (target, { uris }) =>
    verifyPlaylistOrder(target, uris)
  );
}
