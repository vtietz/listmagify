import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils')>()),
  isPerPanelInlineLoginEnabled: () => true,
}));

import { apiFetch } from '@/lib/api/client';
import { useErrorStore } from '@/lib/errors/store';
import { useQuotaPauseStore } from '@/lib/errors/quotaPauseStore';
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
  useQuotaPauseStore.setState({ pauses: {} });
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

it('shows a used-up quota as a banner instead of a dialog', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000, quotaExceeded: true });

  await expect(apiFetch('/api/playlists/p1/tracks?provider=spotify')).rejects.toThrow();

  expect(useErrorStore.getState()).toMatchObject({ dialogOpen: false, errors: [] });
  const { pauses, dismiss, notePause } = useQuotaPauseStore.getState();
  expect(pauses.spotify).toMatchObject({
    isDismissed: false,
    error: { message: 'Spotify quota reached. Please wait 30 minutes before trying again.' },
  });

  dismiss('spotify');
  notePause('spotify', pauses.spotify!.error, pauses.spotify!.until + 1000);
  expect(useQuotaPauseStore.getState().pauses.spotify?.isDismissed).toBe(true);
  notePause('spotify', pauses.spotify!.error, pauses.spotify!.until + 3_600_000);
  expect(useQuotaPauseStore.getState().pauses.spotify?.isDismissed).toBe(false);
});

it('shows the rate limit message although inline login handles provider errors', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000 });

  await expect(apiFetch('/api/playlists/p1/tracks?provider=spotify')).rejects.toThrow();

  const { activeError, dialogOpen, errors } = useErrorStore.getState();
  expect(dialogOpen).toBe(true);
  expect(errors).toHaveLength(1);
  expect(activeError).toMatchObject({
    category: 'rate_limit',
    message: 'Spotify rate limit reached. Please wait 30 minutes before trying again.',
    requestPath: '/api/playlists/p1/tracks',
  });
});

it('reports a rate limit without a dialog when the request suppresses it', async () => {
  respondWith(429, 'rate_limited', { retryAfterMs: 1_800_000 });

  await expect(apiFetch('/api/player/state?provider=spotify', { suppressErrorDialog: true })).rejects.toThrow();

  expect(useErrorStore.getState().errors).toHaveLength(1);
  expect(useErrorStore.getState().dialogOpen).toBe(false);
});

it('still marks the provider as signed out on 401', async () => {
  respondWith(401, 'unauthenticated');

  await expect(apiFetch('/api/player/state?provider=spotify')).rejects.toThrow();
  expect(providerAuthRegistry.getState('spotify').code).toBe('unauthenticated');
});

it.each([
  ['while waiting for the answer', () => new Promise<Response>(() => {})],
  ['while reading the answer', async () => new Response(new ReadableStream())],
])('treats a request aborted %s as cancelled, not as a network problem', async (_when, answer) => {
  const controller = new AbortController();
  vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) => Promise.race([
    answer().then((response) => {
      vi.spyOn(response, 'json').mockImplementation(() => new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason));
      }));
      return response;
    }),
    new Promise<never>((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason));
    }),
  ])));

  const request = apiFetch('/api/playlists/p1/tracks?provider=spotify', { signal: controller.signal });
  setTimeout(() => controller.abort(), 10);

  await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  expect(providerAuthRegistry.getState('spotify').code).toBe('ok');
  expect(useErrorStore.getState().errors).toHaveLength(0);
});
