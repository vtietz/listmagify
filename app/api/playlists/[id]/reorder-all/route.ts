import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/requireAuth";
import { getMusicProviderHintFromRequest, resolveMusicProviderFromRequest } from '@/app/api/_shared/provider';
import { noteSmartSyncPlaylistEdited } from '@/lib/sync/syncSchedule';
import { ProviderApiError } from '@/lib/music-provider/types';
import { replacePlaylistOrder } from '@/lib/services/playlistOrderService';
import { mapApiErrorToProviderAuthError, toProviderAuthErrorResponse } from '@/lib/api/errorHandler';

type ReorderAllInput = {
  playlistId: string;
  trackUris: string[];
  positions?: number[];
};

function isPositionList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((position) => Number.isInteger(position) && position >= 0);
}

async function parseReorderAllInput(
  request: NextRequest,
  params: Promise<{ id: string }>
): Promise<ReorderAllInput | NextResponse> {
  const { id: playlistId } = await params;

  if (!playlistId || typeof playlistId !== "string") {
    return NextResponse.json({ error: "Invalid playlist ID" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const { trackUris, positions } = body;

  if (!Array.isArray(trackUris) || trackUris.length === 0) {
    return NextResponse.json(
      { error: "trackUris must be a non-empty array" },
      { status: 400 }
    );
  }

  if (!trackUris.every((uri: unknown) => typeof uri === "string" && uri.length > 0)) {
    const invalidUris = trackUris.filter((uri: unknown) => typeof uri !== "string" || uri.length === 0);
    console.error(`[api/playlists/reorder-all] Invalid URIs found:`, invalidUris.slice(0, 10));
    return NextResponse.json(
      {
        error: "All trackUris must be non-empty strings",
        details: `Found ${invalidUris.length} invalid URI(s).`
      },
      { status: 400 }
    );
  }

  const uniqueUris = new Set(trackUris);
  if (uniqueUris.size !== trackUris.length) {
    console.warn(
      `[api/playlists/reorder-all] Duplicate URIs detected in request. ` +
      `${trackUris.length} URIs provided, ${uniqueUris.size} unique. This is normal for playlists with duplicate tracks.`
    );
  }

  if (positions !== undefined && !isPositionList(positions)) {
    return NextResponse.json({ error: "positions must be an array of non-negative integers" }, { status: 400 });
  }

  return { playlistId, trackUris, ...(positions ? { positions } : {}) };
}

function mapReorderAllThrownError(error: unknown): NextResponse {
  const authError = mapApiErrorToProviderAuthError(error);
  if (authError) {
    return toProviderAuthErrorResponse(authError);
  }

  if (error instanceof ProviderApiError) {
    let errorMessage = error.message;
    if (error.status === 400) {
      errorMessage = 'Invalid request. Some tracks may not be available in this provider catalog.';
    } else if (error.status === 403) {
      errorMessage = "You don't have permission to modify this playlist.";
    } else if (error.status === 404) {
      errorMessage = 'Playlist not found.';
    }

    return NextResponse.json({ error: errorMessage, details: error.details }, { status: error.status });
  }

  console.error("[api/playlists/reorder-all] Error:", error);

  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}

/**
 * PUT /api/playlists/[id]/reorder-all
 * 
 * Reorders all tracks in a playlist to match the provided order.
 * Providers that can move entries in few requests do so; the others replace the
 * contents in batches (e.g. Spotify: PUT with the first 100, then POST the rest).
 *
 * Returns 409 without writing when trackUris is not a reordering of the playlist's
 * current tracks, and 422 when the playlist holds entries that cannot be re-added,
 * because replacing would then lose or resurrect tracks.
 * 
 * With `positions` (the current position of each track), duplicates are told apart
 * and 409 is also returned when the current order is no longer the one the client saw.
 *
 * Body: { trackUris: string[], positions?: number[] }
 * Returns: { snapshotId: string } on success
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAuth();
    const { providerId, provider } = resolveMusicProviderFromRequest(request);

    const parsedInput = await parseReorderAllInput(request, params);
    if (parsedInput instanceof NextResponse) {
      return parsedInput;
    }

    const { playlistId, trackUris, positions } = parsedInput;
    const reordered = await replacePlaylistOrder({ provider, providerId, playlistId }, trackUris, positions);
    noteSmartSyncPlaylistEdited(providerId, playlistId);
    return NextResponse.json({ snapshotId: reordered.snapshotId });
  } catch (error) {
    const authError = mapApiErrorToProviderAuthError(error, getMusicProviderHintFromRequest(request));
    if (authError) {
      return toProviderAuthErrorResponse(authError);
    }

    return mapReorderAllThrownError(error);
  }
}
