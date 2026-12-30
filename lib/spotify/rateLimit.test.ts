import { afterEach, describe, expect, it, vi } from 'vitest';
import { withRateLimitRetry } from '@/lib/spotify/rateLimit';

function tooManyRequests(reason: string | undefined, retryAfter?: string): Response {
  return new Response(JSON.stringify({ error: { status: 429, message: 'Too many requests', reason } }), {
    status: 429,
    headers: retryAfter ? { 'Retry-After': retryAfter } : {},
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('withRateLimitRetry', () => {
  it('stops at once when the quota is used up and sends nothing to that endpoint until it resets', async () => {
    vi.useFakeTimers();
    const context = { providerId: 'spotify', retryScope: 'quota-test', quotaKey: 'key:GET:/me/player' };
    const fetchFactory = vi.fn(async () => tooManyRequests('QUOTA_EXCEEDED', '1800'));

    await expect(withRateLimitRetry(fetchFactory, {}, context)).rejects.toMatchObject({
      isQuotaExceeded: true,
      retryAfterMs: 1_800_000,
      message: 'Spotify quota exceeded. Retry after 30 minutes.',
    });
    vi.advanceTimersByTime(600_000);
    await expect(withRateLimitRetry(fetchFactory, {}, context)).rejects.toMatchObject({
      isQuotaExceeded: true,
      retryAfterMs: 1_200_000,
    });
    expect(fetchFactory).toHaveBeenCalledTimes(1);

    const otherEndpoint = { ...context, quotaKey: 'key:GET:/me/playlists' };
    await expect(withRateLimitRetry(async () => new Response('{}'), {}, otherEndpoint)).resolves.toMatchObject({ ok: true });

    vi.advanceTimersByTime(1_200_000);
    await expect(withRateLimitRetry(async () => new Response('{}'), {}, context)).resolves.toMatchObject({ ok: true });
  });

  it('assumes an hour when a quota error does not say how long it lasts', async () => {
    await expect(
      withRateLimitRetry(async () => tooManyRequests('QUOTA_EXCEEDED'), {}, { retryScope: 'quota-default' }),
    ).rejects.toMatchObject({ retryAfterMs: 3_600_000 });
  });

  it('still retries ordinary rate limits', async () => {
    const fetchFactory = vi.fn<() => Promise<Response>>()
      .mockResolvedValueOnce(tooManyRequests(undefined, '0'))
      .mockResolvedValueOnce(new Response('{}'));

    await expect(withRateLimitRetry(fetchFactory, {}, { retryScope: 'rate-test' })).resolves.toMatchObject({ ok: true });
    expect(fetchFactory).toHaveBeenCalledTimes(2);
  });
});
