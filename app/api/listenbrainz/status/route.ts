import { NextResponse } from 'next/server';
import { isListenBrainzAvailable } from '@/lib/importers/listenbrainz/client';

/**
 * GET /api/listenbrainz/status
 *
 * Returns whether ListenBrainz import is enabled (no API calls made).
 * Public endpoint — no auth required since it only checks server config.
 */
export async function GET() {
  return NextResponse.json({
    enabled: isListenBrainzAvailable(),
  });
}
