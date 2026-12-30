import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils')>()),
  isPerPanelInlineLoginEnabled: () => true,
}));

import { apiFetch } from '@/lib/api/client';
import { useErrorStore } from '@/lib/errors/store';
import { providerAuthRegistry } from '@/lib/providers/authRegistry';
import { createProviderAuthState } from '@/lib/providers/types';

function respondWith(status: number, code: string, extra: object = {}) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    JSON.stringify({ authError: true, provider: 'spotify', code, message: code, ...extra }),
    { status, headers: { 'content-type': 'application/json', ...(status === 429 ? { 'Retry-After': '1800' } : {}) } },
  )));
}

beforeEach(() => {
  useErrorStore.setState({ errors: [], activeError: null, dialogOpen: false });
  providerAuthRegistry.setState(createProviderAuthState('spotify', 'ok'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  providerAuthRegistry.reset();
});

it('keeps the provider connected when its quota is used up, and passes on the reset time', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000, quotaExceeded: true });

  await expect(apiFetch('/api/player/state?provider=spotify')).rejects.toMatchObject({
    code: 'rate_limited',
    retryAfterMs: 1_800_000,
    quotaExceeded: true,
  });
  expect(providerAuthRegistry.getState('spotify').code).toBe('ok');
});

it('shows the quota message although inline login handles provider errors', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000, quotaExceeded: true });

  await expect(apiFetch('/api/playlists/p1/tracks?provider=spotify')).rejects.toThrow();

  const { activeError, dialogOpen, errors } = useErrorStore.getState();
  expect(dialogOpen).toBe(true);
  expect(errors).toHaveLength(1);
  expect(activeError).toMatchObject({
    category: 'rate_limit',
    message: 'Spotify quota reached. Please wait 30 minutes before trying again.',
    requestPath: '/api/playlists/p1/tracks',
  });
});

it('reports a rate limit without a dialog when the request suppresses it', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000, quotaExceeded: true });

  await expect(apiFetch('/api/player/state?provider=spotify', { suppressErrorDialog: true })).rejects.toThrow();

  expect(useErrorStore.getState().errors).toHaveLength(1);
  expect(useErrorStore.getState().dialogOpen).toBe(false);
});

it('still marks the provider as signed out on 401', async () => {
  respondWith(401, 'unauthenticated');

  await expect(apiFetch('/api/player/state?provider=spotify')).rejects.toThrow();
  expect(providerAuthRegistry.getState('spotify').code).toBe('unauthenticated');
});
