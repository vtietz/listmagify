import { NextRequest, NextResponse } from 'next/server';
import { listenbrainzErrorResponse } from '@/app/api/listenbrainz/_shared/errorResponse';
import { assertAuthenticated } from '@/app/api/_shared/guard';
import { getListenBrainzHistory } from '@/lib/services/listenbrainzService';

/**
 * GET /api/listenbrainz/recent?user=username&limit=50[&cursor=max_ts]
 *
 * Fetch recent listens of a ListenBrainz user, newest first.
 * Pages by cursor: pass the previous response's pagination.nextCursor.
 */
export async function GET(request: NextRequest) {
  try {
    await assertAuthenticated();
    const result = await getListenBrainzHistory('recent', request.nextUrl.searchParams);

    return NextResponse.json({
      enabled: true,
      ...result,
    });
  } catch (error) {
    return listenbrainzErrorResponse(error, request);
  }
}
