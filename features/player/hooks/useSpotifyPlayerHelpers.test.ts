import { afterEach, expect, it, vi } from 'vitest';
import { ProviderAuthError } from '@/lib/providers/errors';
import { getPlaybackPollInterval, POLL_INTERVAL } from './useSpotifyPlayerHelpers';

afterEach(() => {
  vi.useRealTimers();
});

it('pauses polling until the reported reset time', () => {
  vi.useFakeTimers();
  const error = new ProviderAuthError('spotify', 'rate_limited', 'Quota exceeded', 1_800_000);
  const failedAt = Date.now();

  expect(getPlaybackPollInterval(error, failedAt)).toBe(1_800_000);
  vi.advanceTimersByTime(600_000);
  expect(getPlaybackPollInterval(error, failedAt)).toBe(1_200_000);
  vi.advanceTimersByTime(1_200_000);
  expect(getPlaybackPollInterval(error, failedAt)).toBe(POLL_INTERVAL);
});

it.each([null, new Error('Server error')])('polls normally after %s', (error) => {
  expect(getPlaybackPollInterval(error, 0)).toBe(POLL_INTERVAL);
});
