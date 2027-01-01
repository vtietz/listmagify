/**
 * ErrorPanel - Renders appropriate error states for playlist loading failures.
 *
 * Handles different error types:
 * - AccessTokenExpiredError / unauthorized: prompts sign-in
 * - Rate limit or used-up quota: asks to wait
 * - Not found: displays "playlist not found" message
 * - Generic errors: displays error message
 */

'use client';

import { AlertCircle } from 'lucide-react';
import { ApiError, AccessTokenExpiredError, isRateLimitedError } from '@/lib/api/client';
import { ProviderAuthError } from '@/lib/providers/errors';
import { SignInButton } from '@/components/auth/SignInButton';
import type { PlaylistPanelError } from './types';

interface ErrorPanelProps {
  /** The error to display */
  error: PlaylistPanelError;
  /** Callback URL for sign-in redirect (defaults to /split-editor) */
  signInCallbackUrl?: string;
}

function isSessionError(error: PlaylistPanelError): boolean {
  return error instanceof AccessTokenExpiredError ||
    error instanceof ProviderAuthError ||
    (error instanceof ApiError && (error.isUnauthorized || error.isForbidden));
}

export function ErrorPanel({
  error,
  signInCallbackUrl = '/split-editor',
}: ErrorPanelProps) {
  const isRateLimited = isRateLimitedError(error);
  const isSessionExpired = !isRateLimited && isSessionError(error);

  const isNotFound = error instanceof ApiError && error.isNotFound;

  return (
    <div className="p-4 flex flex-col items-center justify-center text-center gap-3">
      <AlertCircle className="h-8 w-8 text-red-500" />

      {isRateLimited ? (
        <>
          <p className="font-medium">Playlist can&apos;t be loaded right now</p>
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : 'Too many requests.'}
          </p>
        </>
      ) : isSessionExpired ? (
        <>
          <p className="text-red-500 font-medium">Session expired</p>
          <p className="text-sm text-muted-foreground">
            Please sign in again to access your playlists.
          </p>
          <SignInButton
            callbackUrl={signInCallbackUrl}
            className="inline-flex items-center justify-center rounded-md bg-primary text-primary-foreground px-3 py-1.5 text-sm font-medium hover:bg-primary/90 transition-colors"
          />
        </>
      ) : isNotFound ? (
        <>
          <p className="text-red-500 font-medium">Playlist not found</p>
          <p className="text-sm text-muted-foreground">
            This playlist may have been deleted or you don&apos;t have access to it.
          </p>
        </>
      ) : (
        <p className="text-red-500">
          Failed to load playlist:{' '}
          {error instanceof Error ? error.message : 'Unknown error'}
        </p>
      )}
    </div>
  );
}
