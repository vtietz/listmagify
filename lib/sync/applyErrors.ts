import { RateLimitError } from '@/lib/spotify/rateLimit';

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Errors of a sync that carries on after a failed batch. Also remembers when a used-up
 * quota resets, because the messages alone do not tell when trying again makes sense.
 */
export class ApplyErrors {
  readonly messages: string[] = [];
  /** Epoch milliseconds, undefined unless a quota was used up */
  quotaResetAt: number | undefined;

  add(message: string, cause?: unknown): void {
    this.messages.push(message);
    this.noteCause(cause);
  }

  /** For causes that are handled, or reported in another way. */
  noteCause(cause: unknown): void {
    if (cause instanceof RateLimitError && cause.isQuotaExceeded) {
      this.quotaResetAt = Math.max(this.quotaResetAt ?? 0, cause.retryAt.getTime());
    }
  }
}
