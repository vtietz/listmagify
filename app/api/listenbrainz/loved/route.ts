import { NextRequest, NextResponse } from 'next/server';
import { listenbrainzErrorResponse } from '@/app/api/listenbrainz/_shared/errorResponse';
import { assertAuthenticated } from '@/app/api/_shared/guard';
import { getListenBrainzHistory } from '@/lib/services/listenbrainzService';

/**
 * GET /api/listenbrainz/loved?user=username&page=1&limit=50
 *
 * Fetch loved tracks of a ListenBrainz user.
 */
export async function GET(request: NextRequest) {
  try {
    await assertAuthenticated();
    const result = await getListenBrainzHistory('loved', request.nextUrl.searchParams);

    return NextResponse.json({
      enabled: true,
      ...result,
    });
  } catch (error) {
    return listenbrainzErrorResponse(error, request);
  }
}
