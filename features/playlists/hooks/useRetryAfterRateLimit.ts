'use client';

import { useEffect } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { isRateLimitedError } from '@/lib/api/client';
import { loadPageOutsideDrag, reloadOutsideDrag } from '@/lib/spotify/mutations/reorderReload';

/** Used when the provider does not say how long to wait. */
const DEFAULT_RETRY_MS = 60_000;
const MIN_RETRY_MS = 1000;

function getRetryAfterMs(error: unknown): number | null {
  if (!isRateLimitedError(error)) return null;
  const { retryAfterMs } = error as { retryAfterMs?: number };
  return retryAfterMs ?? DEFAULT_RETRY_MS;
}

/** The parts of an infinite query's result that the retry needs. */
type FailedQuery = {
  error: unknown;
  /** Epoch milliseconds, so a remounted panel does not wait all over again */
  errorUpdatedAt: number;
  isFetchNextPageError: boolean;
  fetchNextPage: (options: { cancelRefetch: boolean }) => Promise<unknown>;
};

/**
 * Repeats the loading of a track list that failed because of a rate limit or used-up quota
 * once requests are allowed again, which can be hours later. Other errors are left alone.
 * Waits for the end of a drag, which relies on the list staying as it is.
 *
 * @param queryKey - must keep its identity between renders
 * @param isEnabled - false for a query that is only mounted, whose error may come from another panel
 */
export function useRetryAfterRateLimit(
  { error, errorUpdatedAt, isFetchNextPageError, fetchNextPage }: FailedQuery,
  queryKey: QueryKey,
  isEnabled: boolean,
): void {
  const queryClient = useQueryClient();
  const retryAfterMs = isEnabled ? getRetryAfterMs(error) : null;

  useEffect(() => {
    if (retryAfterMs === null) return undefined;

    let callOff = () => {};
    const retry = () => {
      if (isFetchNextPageError) {
        // Another panel with the same list may have asked for the page already
        callOff = loadPageOutsideDrag({ queryClient, queryKey, load: () => fetchNextPage({ cancelRefetch: false }) });
      } else {
        reloadOutsideDrag(queryClient, queryKey);
      }
    };
    const timer = setTimeout(retry, Math.max(MIN_RETRY_MS, errorUpdatedAt + retryAfterMs - Date.now()));
    return () => {
      clearTimeout(timer);
      callOff();
    };
  }, [retryAfterMs, errorUpdatedAt, isFetchNextPageError, fetchNextPage, queryClient, queryKey]);
}
