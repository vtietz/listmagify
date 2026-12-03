import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetListenBrainzClientState,
  getListenBrainzConfig,
  isListenBrainzAvailable,
  ListenBrainzApiError,
  listenbrainzRequest,
} from './client';

const ENV_KEYS = [
  'LISTENBRAINZ_IMPORT_ENABLED',
  'LISTENBRAINZ_TOKEN',
  'LISTENBRAINZ_USER_AGENT',
  'LISTENBRAINZ_API_BASE',
  'NEXTAUTH_URL',
  'E2E_MODE',
] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function mockFetch(...responses: Array<Response | Error>) {
  const fn = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) fn.mockRejectedValueOnce(response);
    else fn.mockResolvedValueOnce(response);
  }
  vi.stubGlobal('fetch', fn);
  return fn;
}

function requestHeaders(fetchMock: ReturnType<typeof vi.fn>, call = 0): Record<string, string> {
  return (fetchMock.mock.calls[call]?.[1] as RequestInit).headers as Record<string, string>;
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  _resetListenBrainzClientState();
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function run<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if (!result.ok) throw result.error;
  return result.value;
}

describe('listenbrainz config', () => {
  it('is opt-in: enabled only for exactly "true"', () => {
    expect(isListenBrainzAvailable()).toBe(false);
    for (const value of ['false', '1', 'TRUE', 'yes', '']) {
      process.env.LISTENBRAINZ_IMPORT_ENABLED = value;
      expect(isListenBrainzAvailable()).toBe(false);
    }
    process.env.LISTENBRAINZ_IMPORT_ENABLED = 'true';
    expect(isListenBrainzAvailable()).toBe(true);
  });

  it('builds the default User-Agent from NEXTAUTH_URL and allows an override', () => {
    expect(getListenBrainzConfig().userAgent).toBe('Listmagify/1.0');
    process.env.NEXTAUTH_URL = 'https://example.org';
    expect(getListenBrainzConfig().userAgent).toBe('Listmagify/1.0 ( https://example.org )');
    process.env.LISTENBRAINZ_USER_AGENT = 'Custom/2.0';
    expect(getListenBrainzConfig().userAgent).toBe('Custom/2.0');
  });
});

describe('listenbrainzRequest', () => {
  it('sends User-Agent, encodes the path, and omits Authorization without a token', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { ok: 1 }));

    const result = await run(listenbrainzRequest(`/1/user/${encodeURIComponent('a b')}/listens`, { count: 5, max_ts: undefined }));

    expect(result).toEqual({ status: 200, data: { ok: 1 } });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.listenbrainz.org/1/user/a%20b/listens?count=5');
    expect(requestHeaders(fetchMock)['User-Agent']).toBe('Listmagify/1.0');
    expect(requestHeaders(fetchMock).Authorization).toBeUndefined();
  });

  it('refuses the real API host in E2E mode but allows a mock base', async () => {
    process.env.E2E_MODE = '1';
    const fetchMock = mockFetch(jsonResponse(200, { ok: 1 }));
    await expect(run(listenbrainzRequest('/1/x'))).rejects.toThrow('blocked in E2E mode');
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.LISTENBRAINZ_API_BASE = 'http://listenbrainz-mock:8083';
    await expect(run(listenbrainzRequest('/1/x'))).resolves.toEqual({ status: 200, data: { ok: 1 } });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://listenbrainz-mock:8083/1/x');
  });

  it('sends the token when configured', async () => {
    process.env.LISTENBRAINZ_TOKEN = 'secret';
    const fetchMock = mockFetch(jsonResponse(200, {}));
    await run(listenbrainzRequest('/1/x'));
    expect(requestHeaders(fetchMock).Authorization).toBe('Token secret');
  });

  it('passes 204 through', async () => {
    mockFetch(jsonResponse(204, null));
    await expect(run(listenbrainzRequest('/1/x'))).resolves.toEqual({ status: 204 });
  });

  it('throws an API error with the body message for 404', async () => {
    mockFetch(jsonResponse(404, { code: 404, error: 'Cannot find user: x' }));
    const error = await run(listenbrainzRequest('/1/x')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ListenBrainzApiError);
    expect(error).toMatchObject({ httpStatus: 404, message: 'Cannot find user: x' });
  });

  it('retries once after a short 429', async () => {
    const fetchMock = mockFetch(
      jsonResponse(429, { error: 'slow down' }, { 'X-RateLimit-Reset-In': '1' }),
      jsonResponse(200, { ok: true }),
    );
    await expect(run(listenbrainzRequest('/1/x'))).resolves.toEqual({ status: 200, data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails immediately on a long 429', async () => {
    const fetchMock = mockFetch(jsonResponse(429, { error: 'slow down' }, { 'X-RateLimit-Reset-In': '60' }));
    const error = await run(listenbrainzRequest('/1/x')).catch((e: unknown) => e);
    expect(error).toMatchObject({ httpStatus: 429, retryAfterMs: 60_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails fast while the rate-limit window is exhausted', async () => {
    const fetchMock = mockFetch(jsonResponse(200, {}, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset-In': '30' }));
    await run(listenbrainzRequest('/1/x'));
    const error = await run(listenbrainzRequest('/1/x')).catch((e: unknown) => e);
    expect(error).toMatchObject({ httpStatus: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries without the token after a 401', async () => {
    process.env.LISTENBRAINZ_TOKEN = 'bad';
    const fetchMock = mockFetch(jsonResponse(401, { error: 'Invalid token' }), jsonResponse(200, { ok: true }));
    await expect(run(listenbrainzRequest('/1/x'))).resolves.toEqual({ status: 200, data: { ok: true } });
    expect(requestHeaders(fetchMock, 0).Authorization).toBe('Token bad');
    expect(requestHeaders(fetchMock, 1).Authorization).toBeUndefined();
  });

  it('retries network errors once', async () => {
    const fetchMock = mockFetch(new TypeError('fetch failed'), jsonResponse(200, { ok: true }));
    await expect(run(listenbrainzRequest('/1/x'))).resolves.toEqual({ status: 200, data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
