import { NextRequest, NextResponse } from 'next/server';
import { listenbrainzErrorResponse } from '@/app/api/listenbrainz/_shared/errorResponse';
import { assertAuthenticated } from '@/app/api/_shared/guard';
import { getListenBrainzHistory } from '@/lib/services/listenbrainzService';

/**
 * GET /api/listenbrainz/top?user=username&period=all_time&page=1&limit=50
 *
 * Fetch top tracks of a ListenBrainz user for a stats range.
 * Returns notice "stats-pending" when ListenBrainz has not calculated stats yet.
 */
export async function GET(request: NextRequest) {
  try {
    await assertAuthenticated();
    const result = await getListenBrainzHistory('top', request.nextUrl.searchParams);

    return NextResponse.json({
      enabled: true,
      ...result,
    });
  } catch (error) {
    return listenbrainzErrorResponse(error, request);
  }
}
