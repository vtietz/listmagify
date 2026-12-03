import { NextRequest, NextResponse } from 'next/server';
import { getMusicProviderHintFromRequest } from '@/app/api/_shared/provider';
import { mapApiErrorToProviderAuthError, toProviderAuthErrorResponse } from '@/lib/api/errorHandler';
import { isAppRouteError, type AppRouteError } from '@/lib/errors';

/** Statuses passed through with the mapped message (user-correctable or retryable). */
const PASS_THROUGH_STATUSES = new Set([400, 404, 429]);
/** Session/auth failures are left to the shared provider-auth mapping. */
const AUTH_STATUSES = new Set([401, 403]);

function toRouteErrorResponse(error: AppRouteError): NextResponse {
  if (error.status === 503) {
    return NextResponse.json({ error: error.message, enabled: false, retryable: false }, { status: 503 });
  }

  if (PASS_THROUGH_STATUSES.has(error.status)) {
    return NextResponse.json(
      { error: error.message, retryable: error.status === 429 },
      { status: error.status },
    );
  }

  return NextResponse.json({ error: error.message, retryable: false }, { status: 500 });
}

/**
 * Shared error mapping for the ListenBrainz browse routes (recent, loved, top).
 * Adapter errors are already mapped to route errors by listenbrainzService;
 * those are answered directly, since the provider-auth mapping would treat a
 * ListenBrainz 429/503 as a music-provider session problem.
 */
export function listenbrainzErrorResponse(error: unknown, request: NextRequest): NextResponse {
  if (isAppRouteError(error) && !AUTH_STATUSES.has(error.status)) {
    return toRouteErrorResponse(error);
  }

  const authError = mapApiErrorToProviderAuthError(error, getMusicProviderHintFromRequest(request));
  if (authError) {
    return toProviderAuthErrorResponse(authError);
  }

  return NextResponse.json({ error: 'Internal server error', retryable: false }, { status: 500 });
}
