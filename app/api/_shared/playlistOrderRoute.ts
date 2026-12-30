import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/requireAuth';
import { getMusicProviderHintFromRequest, resolveMusicProviderFromRequest } from '@/app/api/_shared/provider';
import { mapApiErrorToProviderAuthError, toProviderAuthErrorResponse } from '@/lib/api/errorHandler';
import { isAppRouteError } from '@/lib/errors';
import { ProviderApiError, type MusicProvider, type MusicProviderId } from '@/lib/music-provider/types';
import { parsePlaylistId } from '@/lib/services/playlistService';

type PlaylistOrderHandler<T> = (
  target: { provider: MusicProvider; providerId: MusicProviderId; playlistId: string },
  body: T
) => Promise<{ snapshotId: string | null }>;

function toErrorResponse(error: unknown, request: NextRequest): NextResponse {
  const authError = mapApiErrorToProviderAuthError(error, getMusicProviderHintFromRequest(request));
  if (authError) {
    return toProviderAuthErrorResponse(authError);
  }

  if (error instanceof ProviderApiError) {
    return NextResponse.json({ error: error.message, details: error.details }, { status: error.status });
  }

  if (isAppRouteError(error)) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error('[api/playlists/order] Error:', error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
}

/** Authenticates, validates the body and maps errors for playlist order endpoints. */
export async function handlePlaylistOrderRequest<T>(
  request: NextRequest,
  params: Promise<{ id: string }>,
  schema: z.ZodType<T>,
  handler: PlaylistOrderHandler<T>
): Promise<NextResponse> {
  try {
    await requireAuth();
    const playlistId = parsePlaylistId((await params).id);
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { provider, providerId } = resolveMusicProviderFromRequest(request);
    return NextResponse.json(await handler({ provider, providerId, playlistId }, body.data));
  } catch (error) {
    return toErrorResponse(error, request);
  }
}
