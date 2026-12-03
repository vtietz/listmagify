/**
 * ListenBrainz HTTP client.
 *
 * Public reads (listens, feedback, stats) need no key. An optional user token
 * (LISTENBRAINZ_TOKEN, from https://listenbrainz.org/settings/) is sent as
 * `Authorization: Token <token>` and may raise rate limits.
 *
 * Respects the documented rate-limit headers (X-RateLimit-Remaining,
 * X-RateLimit-Reset-In) and always sends a User-Agent, which ListenBrainz
 * requires.
 *
 * Env:
 *   LISTENBRAINZ_IMPORT_ENABLED — opt-in: enabled only when exactly 'true'
 *   LISTENBRAINZ_TOKEN          — optional user token
 *   LISTENBRAINZ_USER_AGENT     — overrides the default User-Agent
 *   LISTENBRAINZ_API_BASE       — API root (default https://api.listenbrainz.org)
 */

const DEFAULT_API_BASE = 'https://api.listenbrainz.org';
/** Real ListenBrainz hosts; requests to them are refused in E2E mode (tests must use the mock). */
const REAL_LISTENBRAINZ_HOSTS = new Set(['api.listenbrainz.org', 'listenbrainz.org']);
const REQUEST_TIMEOUT_MS = 10_000;
/** Longest wait for a rate-limit window to reset before giving up with 429. */
const MAX_PRE_REQUEST_WAIT_MS = 2_000;
/** Longest wait before the single retry after a 429. */
const MAX_RETRY_AFTER_MS = 5_000;
const NETWORK_RETRY_DELAY_MS = 500;

export interface ListenBrainzConfig {
  enabled: boolean;
  token: string | undefined;
  userAgent: string;
  apiBase: string;
}

export function getListenBrainzConfig(): ListenBrainzConfig {
  const token = process.env.LISTENBRAINZ_TOKEN?.trim();
  const appUrl = process.env.NEXTAUTH_URL?.trim();

  return {
    enabled: process.env.LISTENBRAINZ_IMPORT_ENABLED === 'true',
    token: token ? token : undefined,
    userAgent: process.env.LISTENBRAINZ_USER_AGENT?.trim()
      || (appUrl ? `Listmagify/1.0 ( ${appUrl} )` : 'Listmagify/1.0'),
    apiBase: (process.env.LISTENBRAINZ_API_BASE?.trim() || DEFAULT_API_BASE).replace(/\/+$/, ''),
  };
}

export function isListenBrainzAvailable(): boolean {
  return getListenBrainzConfig().enabled;
}

/** Error returned by the ListenBrainz API (or the client's rate limiting). */
export class ListenBrainzApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ListenBrainzApiError';
  }
}

export type ListenBrainzResult<T> = { status: 204 } | { status: 200; data: T };

type QueryValue = string | number | boolean | undefined;

// ---------------------------------------------------------------------------
// Module state: rate-limit window and rejected token
// ---------------------------------------------------------------------------

let rateLimitRemaining: number | null = null;
let rateLimitResetAt = 0;
let tokenRejected = false;

/** Test helper: reset rate-limit and token state. */
export function _resetListenBrainzClientState(): void {
  rateLimitRemaining = null;
  rateLimitResetAt = 0;
  tokenRejected = false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSeconds(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function recordRateLimit(headers: Headers, now = Date.now()): void {
  const remaining = parseSeconds(headers.get('X-RateLimit-Remaining'));
  const resetIn = parseSeconds(headers.get('X-RateLimit-Reset-In'));
  if (remaining !== undefined) rateLimitRemaining = remaining;
  if (resetIn !== undefined) rateLimitResetAt = now + resetIn * 1000;
}

function retryAfterMs(headers: Headers): number | undefined {
  const seconds = parseSeconds(headers.get('X-RateLimit-Reset-In')) ?? parseSeconds(headers.get('Retry-After'));
  return seconds === undefined ? undefined : seconds * 1000;
}

function rateLimitError(waitMs: number | undefined): ListenBrainzApiError {
  return new ListenBrainzApiError('ListenBrainz rate limit exceeded', 429, waitMs);
}

/** Waits briefly for an exhausted rate-limit window, or fails fast with 429. */
async function waitForRateLimitWindow(now = Date.now()): Promise<void> {
  if (rateLimitRemaining !== 0 || rateLimitResetAt <= now) return;
  const waitMs = rateLimitResetAt - now;
  if (waitMs > MAX_PRE_REQUEST_WAIT_MS) {
    throw rateLimitError(waitMs);
  }
  await sleep(waitMs);
  rateLimitRemaining = null;
}

function assertHostAllowed(url: URL): void {
  if (process.env.E2E_MODE === '1' && REAL_LISTENBRAINZ_HOSTS.has(url.hostname)) {
    throw new Error(`[listenbrainz] Real ListenBrainz host is blocked in E2E mode: ${url.origin}`);
  }
}

function buildUrl(apiBase: string, path: string, query: Record<string, QueryValue>): string {
  const url = new URL(`${apiBase}${path}`);
  assertHostAllowed(url);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function buildHeaders(config: ListenBrainzConfig, useToken: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': config.userAgent,
    Accept: 'application/json',
  };
  if (useToken && config.token) {
    headers.Authorization = `Token ${config.token}`;
  }
  return headers;
}

async function readErrorMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      return (body as { error: string }).error;
    }
  } catch {
    // Not JSON; fall through to the raw text.
  }
  return text.trim() || `${response.status} ${response.statusText}`.trim();
}

/** Fetch with one retry on network errors (DNS, reset, timeout). */
async function fetchWithNetworkRetry(url: string, headers: Record<string, string>): Promise<Response> {
  try {
    return await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    console.warn('[listenbrainz] request failed, retrying once', error instanceof Error ? error.message : error);
    await sleep(NETWORK_RETRY_DELAY_MS);
    return fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  }
}

interface AttemptState {
  retriedRateLimit: boolean;
  retriedWithoutToken: boolean;
}

/** Decides whether a failed response should be retried; returns the delay or null. */
function retryDelayFor(response: Response, config: ListenBrainzConfig, state: AttemptState): number | null {
  if (response.status === 401 && config.token && !tokenRejected && !state.retriedWithoutToken) {
    console.warn('[listenbrainz] LISTENBRAINZ_TOKEN was rejected; continuing without a token');
    tokenRejected = true;
    state.retriedWithoutToken = true;
    return 0;
  }

  if (response.status === 429 && !state.retriedRateLimit) {
    const waitMs = retryAfterMs(response.headers) ?? 1000;
    if (waitMs <= MAX_RETRY_AFTER_MS) {
      state.retriedRateLimit = true;
      return waitMs;
    }
  }

  return null;
}

async function toResult<T>(response: Response): Promise<ListenBrainzResult<T>> {
  if (response.status === 204) {
    return { status: 204 };
  }

  if (response.status === 429) {
    throw rateLimitError(retryAfterMs(response.headers));
  }

  if (!response.ok) {
    throw new ListenBrainzApiError(await readErrorMessage(response), response.status);
  }

  return { status: 200, data: await response.json() as T };
}

/**
 * GET a ListenBrainz API path. Returns `{ status: 204 }` for No Content
 * (e.g. stats not calculated yet), otherwise the parsed JSON body.
 * Throws ListenBrainzApiError for HTTP errors and rate limiting.
 */
export async function listenbrainzRequest<T>(
  path: string,
  query: Record<string, QueryValue> = {},
): Promise<ListenBrainzResult<T>> {
  const config = getListenBrainzConfig();
  const url = buildUrl(config.apiBase, path, query);
  const state: AttemptState = { retriedRateLimit: false, retriedWithoutToken: false };

  for (;;) {
    await waitForRateLimitWindow();
    const response = await fetchWithNetworkRetry(url, buildHeaders(config, !tokenRejected));
    recordRateLimit(response.headers);

    const delay = retryDelayFor(response, config, state);
    if (delay === null) {
      return toResult<T>(response);
    }
    if (delay > 0) {
      await sleep(delay);
    }
  }
}

export const __listenbrainzClientTestUtils = {
  parseSeconds,
  buildUrl,
};
