import { afterEach, expect, it, vi } from 'vitest';
import { ProviderAuthError } from '@/lib/providers/errors';
import {
  ACTIVE_GRACE_MS,
  getPlaybackPollInterval,
  IDLE_POLL_INTERVAL,
  IDLE_POLL_MAX_MS,
  notePlaybackActivity,
  POLL_INTERVAL,
  trackPlaybackActivity,
} from './useSpotifyPlayerHelpers';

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

it('polls less after playback stops, then not at all until the player is used', () => {
  vi.useFakeTimers();
  trackPlaybackActivity(true);
  trackPlaybackActivity(false);
  expect(getPlaybackPollInterval(null, 0)).toBe(POLL_INTERVAL);

  vi.advanceTimersByTime(ACTIVE_GRACE_MS);
  expect(getPlaybackPollInterval(null, 0)).toBe(IDLE_POLL_INTERVAL);

  vi.advanceTimersByTime(IDLE_POLL_MAX_MS);
  expect(getPlaybackPollInterval(null, 0)).toBe(false);

  notePlaybackActivity();
  expect(getPlaybackPollInterval(null, 0)).toBe(POLL_INTERVAL);
});
