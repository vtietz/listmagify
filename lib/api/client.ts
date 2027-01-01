/**
 * Centralized API client with automatic error handling.
 * All client-side API calls should use this instead of raw fetch.
 */

import { toast } from "@/lib/ui/toast";
import { reportError, useErrorStore } from "@/lib/errors/store";
import { useQuotaPauseStore } from "@/lib/errors/quotaPauseStore";
import { createRateLimitError, createAppError } from "@/lib/errors/types";
import type { AppError } from "@/lib/errors/types";
import { describeHttpError, type ResponseSource } from "@/lib/errors/httpErrorHints";
import { getProviderDisplayName } from '@/lib/music-provider/providerLabels';
import { isPerPanelInlineLoginEnabled } from '@/lib/utils';
import { providerAuthRegistry } from '@/lib/providers/authRegistry';
import {
  DEFAULT_MUSIC_PROVIDER_ID,
  isMusicProviderId,
} from '@/lib/music-provider/providerId';
import {
  ProviderAuthError,
  isAuthError,
  isProviderAuthErrorPayload,
} from '@/lib/providers/errors';
import type { ProviderAuthCode } from '@/lib/providers/types';
import type { MusicProviderId } from '@/lib/music-provider/types';

interface FetchOptions extends RequestInit {
  /**
   * When true, suppresses the generic error dialog for non-OK responses.
   * Use this in mutations that handle their own error UI (e.g. toast in onError).
   */
  suppressErrorDialog?: boolean;
}

type RequestErrorContext = {
  requestPath: string;
  method: string;
  providerId: MusicProviderId;
};

const PROVIDER_STORAGE_KEY = 'music-provider-id';
const PROVIDER_MISMATCH_RELOAD_KEY = 'provider-mismatch-reload-attempted';

function getCurrentProviderId(): MusicProviderId {
  if (typeof window === 'undefined') {
    return DEFAULT_MUSIC_PROVIDER_ID;
  }

  const fromQuery = new URLSearchParams(window.location.search).get('provider');
  if (isMusicProviderId(fromQuery)) {
    window.localStorage.setItem(PROVIDER_STORAGE_KEY, fromQuery);
    return fromQuery;
  }

  const fromStorage = window.localStorage.getItem(PROVIDER_STORAGE_KEY);
  if (isMusicProviderId(fromStorage)) {
    return fromStorage;
  }

  return DEFAULT_MUSIC_PROVIDER_ID;
}

/** Provider the request actually targets (an explicit `provider` query param wins). */
function getRequestProviderId(resolvedUrl: string, fallback: MusicProviderId): MusicProviderId {
  const query = resolvedUrl.split('?')[1];
  const fromQuery = query ? new URLSearchParams(query).get('provider') : null;
  return isMusicProviderId(fromQuery) ? fromQuery : fallback;
}

function withProviderOnApiUrl(url: string, providerId: MusicProviderId): string {
  if (!url.startsWith('/api/')) {
    return url;
  }

  const [rawPath, query] = url.split('?');
  const path = rawPath ?? url;
  const params = new URLSearchParams(query ?? '');
  if (!params.has('provider')) {
    params.set('provider', providerId);
  }

  const serialized = params.toString();
  return serialized.length > 0 ? `${path}?${serialized}` : path;
}

/**
 * Custom error for access token expiration.
 * Components should handle this by showing a sign-in prompt.
 * Navigation is handled by middleware, not client code.
 */
export class AccessTokenExpiredError extends Error {
  constructor(message = "Access token expired") {
    super(message);
    this.name = "AccessTokenExpiredError";
  }
}

function getProviderAuthCodeFromStatus(status: number, errorValue: string | undefined): ProviderAuthCode | null {
  const normalizedError = (errorValue ?? '').toLowerCase();

  if (status === 401) {
    if (normalizedError.includes('token_expired') || normalizedError.includes('refresh')) {
      return 'expired';
    }

    return 'unauthenticated';
  }

  if (status === 403) {
    return 'insufficient_scope';
  }

  if (status === 429) {
    return 'rate_limited';
  }

  if (status >= 500 && status <= 599) {
    return 'provider_unavailable';
  }

  return null;
}

function parseRetryAfterMs(response: Response, data: any): number | undefined {
  if (typeof data?.retryAfterMs === 'number') {
    return data.retryAfterMs;
  }

  if (typeof data?.retryAfter === 'number') {
    return data.retryAfter * 1000;
  }

  const retryAfterHeader = response.headers.get('Retry-After');
  if (!retryAfterHeader) {
    return undefined;
  }

  const parsedSeconds = Number.parseInt(retryAfterHeader, 10);
  return Number.isNaN(parsedSeconds) ? undefined : parsedSeconds * 1000;
}

function mapResponseToProviderAuthError(
  response: Response,
  data: any,
  providerId: MusicProviderId,
): ProviderAuthError | null {
  if (isProviderAuthErrorPayload(data)) {
    return new ProviderAuthError(
      data.provider,
      data.code,
      data.message,
      data.retryAfterMs,
      { quotaExceeded: data.quotaExceeded ?? false },
    );
  }

  const errorValue = typeof data?.error === 'string' ? data.error : undefined;
  if (response.status === 403 && errorValue === 'premium_required') {
    return null;
  }

  const code = getProviderAuthCodeFromStatus(response.status, errorValue);
  if (!code) {
    return null;
  }

  const message = typeof data?.message === 'string'
    ? data.message
    : (errorValue ?? `Request failed: ${response.status} ${response.statusText}`);

  return new ProviderAuthError(
    providerId,
    code,
    message,
    parseRetryAfterMs(response, data),
  );
}

function publishProviderAuthError(error: ProviderAuthError): void {
  // Being rate limited does not mean being signed out.
  if (error.code === 'rate_limited') return;
  providerAuthRegistry.setFromAuthError(error);
}

// Deduplication state for session expiry handling
// Prevents multiple toasts and redirects when many API calls fail simultaneously
let sessionExpiredHandled = false;
let sessionExpiredTimeout: ReturnType<typeof setTimeout> | null = null;

function shouldForceReloadForMissingProvider(status: number, data: unknown): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  if (status !== 400) {
    return false;
  }

  if (!data || typeof data !== 'object') {
    return false;
  }

  const errorValue = (data as { error?: unknown }).error;
  if (typeof errorValue !== 'string') {
    return false;
  }

  return errorValue.includes('Missing provider');
}

function maybeRecoverFromProviderMismatch(status: number, data: unknown): boolean {
  if (!shouldForceReloadForMissingProvider(status, data)) {
    return false;
  }

  const hasAttemptedReload = window.sessionStorage.getItem(PROVIDER_MISMATCH_RELOAD_KEY) === '1';
  if (hasAttemptedReload) {
    toast.error('App updated. Please do a full browser reload.', {
      id: 'provider-mismatch-refresh',
      duration: 5000,
    });
    return false;
  }

  window.sessionStorage.setItem(PROVIDER_MISMATCH_RELOAD_KEY, '1');
  window.location.reload();
  return true;
}

/**
 * Reset the session expiry handling state.
 * Called internally after redirect, exposed for testing.
 */
export function resetSessionExpiredState() {
  sessionExpiredHandled = false;
  if (sessionExpiredTimeout) {
    clearTimeout(sessionExpiredTimeout);
    sessionExpiredTimeout = null;
  }

  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(PROVIDER_MISMATCH_RELOAD_KEY);
  }
}

/**
 * Custom fetch wrapper that handles API errors.
 * On 401 errors, shows a single toast and redirects to login after a brief delay.
 * Multiple simultaneous 401 errors are deduplicated to prevent toast spam.
 * 
 * Usage:
 * ```ts
 * try {
 *   const data = await apiFetch('/api/me/playlists');
 * } catch (error) {
 *   if (error instanceof AccessTokenExpiredError) {
 *     // Toast shown (once), redirect scheduled
 *   }
 * }
 * ```
 */
function isKnownApiError(error: unknown): error is AccessTokenExpiredError | ApiError | RateLimitApiError | ProviderAuthError {
  return (
    error instanceof AccessTokenExpiredError ||
    error instanceof ApiError ||
    error instanceof RateLimitApiError ||
    isAuthError(error)
  );
}

function toNetworkApiError(error: unknown): ApiError {
  const message = error instanceof Error ? error.message : "Network request failed";
  return new ApiError(message, 0, null);
}

async function parseJsonSafely(response: Response): Promise<any> {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function reportAndOpenDialog(appError: AppError, shouldOpenErrorDialog: boolean): void {
  reportError(appError);
  if (shouldOpenErrorDialog) {
    useErrorStore.getState().openDialog(appError);
  }
}

function resolveErrorDetails(data: any): string | undefined {
  return data.details || (data.error && typeof data.error === 'object' ? JSON.stringify(data.error) : undefined);
}

function buildUserNotApprovedAppError(response: Response, requestPath: string): AppError {
  return createAppError({
    message: 'Your account is not approved yet',
    details: 'Please request access from the homepage. The administrator needs to add you to the Spotify Developer Dashboard.',
    category: 'auth',
    severity: 'warning',
    statusCode: response.status,
    ...(requestPath ? { requestPath } : {}),
  });
}

/**
 * Our route handlers always answer with JSON. A non-JSON gateway status
 * (502/504) therefore originates from the reverse proxy, not the app.
 */
function resolveResponseSource(response: Response): ResponseSource {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return 'app';
  }

  return response.status === 502 || response.status === 504 ? 'proxy' : 'non-json';
}

function describeErrorResponse(response: Response, data: any, request: RequestErrorContext) {
  const responseSource = resolveResponseSource(response);
  const description = describeHttpError({
    status: response.status,
    providerName: getProviderDisplayName(request.providerId),
    responseSource,
    code: typeof data?.code === 'string' ? data.code : undefined,
  });
  return { responseSource, description };
}

function buildGenericAppError(
  response: Response,
  data: any,
  errorMessage: string,
  request: RequestErrorContext,
): AppError {
  const { responseSource, description } = describeErrorResponse(response, data, request);
  // For explained conditions, the technical server message moves into details.
  const isExplained = description.hint !== undefined;
  const details = isExplained && errorMessage !== description.title
    ? errorMessage
    : resolveErrorDetails(data);

  return createAppError({
    message: isExplained ? description.title : errorMessage,
    ...(details !== undefined && { details }),
    ...(description.hint !== undefined && { hint: description.hint }),
    ...(description.suggestByok && { suggestByok: true }),
    category: 'api',
    severity: description.transient || response.status < 500 ? 'warning' : 'error',
    statusCode: response.status,
    ...(request.requestPath ? { requestPath: request.requestPath } : {}),
    context: {
      provider: request.providerId,
      method: request.method,
      responseSource,
      kind: description.kind,
    },
  });
}

function handleUnauthorizedResponse(data: any): never {
  const isLoginPage = window.location.pathname === '/login';
  if (!isLoginPage && !sessionExpiredHandled) {
    sessionExpiredHandled = true;
    toast.error("Your session has expired. Redirecting to login...", {
      id: 'session-expired',
      duration: 3000,
    });
    sessionExpiredTimeout = setTimeout(() => {
      const nextPath = window.location.pathname;
      window.location.href = `/login?reason=expired&next=${encodeURIComponent(nextPath)}`;
    }, 1500);
  }
  throw new AccessTokenExpiredError(data.error || "Session expired");
}

function reportRateLimit(
  response: Response,
  data: any,
  request: RequestErrorContext,
  shouldOpenErrorDialog: boolean,
): { message: string; retryAfterMs: number } {
  const retryAfter = response.headers.get("Retry-After");
  const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : 60 * 60 * 1000;
  const isQuotaExceeded = data?.quotaExceeded === true;
  const rateLimitError = createRateLimitError(
    retryAfterMs,
    request.requestPath,
    getProviderDisplayName(request.providerId),
    isQuotaExceeded,
  );
  if (isQuotaExceeded) {
    // Shown as a banner, whichever request found out about it.
    useQuotaPauseStore.getState().notePause(
      request.providerId,
      { ...rateLimitError, context: { provider: request.providerId } },
      Date.now() + retryAfterMs,
    );
  } else {
    reportAndOpenDialog(rateLimitError, shouldOpenErrorDialog);
  }
  return { message: rateLimitError.message, retryAfterMs };
}

function resolveErrorMessage(response: Response, data: any): string {
  // Provider auth payloads carry their text in `message` rather than `error`.
  const statusText = response.statusText ? ` ${response.statusText}` : '';
  return data.error || data.message || data.details || `Request failed: ${response.status}${statusText}`;
}

function handleErrorResponse(
  response: Response,
  data: any,
  request: RequestErrorContext,
  shouldOpenErrorDialog: boolean,
): never {
  const { requestPath } = request;
  if (maybeRecoverFromProviderMismatch(response.status, data)) {
    throw new ApiError('App updated, reloading to recover request context', response.status, data);
  }

  const errorMessage = resolveErrorMessage(response, data);
  const apiError = new ApiError(errorMessage, response.status, data);
  const isProviderMismatch = response.status === 400 && typeof errorMessage === 'string'
    && (errorMessage.includes('not compatible with provider') || errorMessage.includes('Missing provider'));
  const suppressDialog = isProviderMismatch
    || (requestPath === '/api/player/control' && data.error === 'no_active_device');

  if (data.error === 'user_not_approved') {
    reportAndOpenDialog(buildUserNotApprovedAppError(response, requestPath), shouldOpenErrorDialog);
    throw apiError;
  }

  if (!suppressDialog) {
    const appError = buildGenericAppError(response, data, errorMessage, request);
    // Known transient conditions only get a hint toast; details stay one click away.
    const isHintOnly = appError.hint !== undefined && appError.severity === 'warning';
    reportAndOpenDialog(appError, shouldOpenErrorDialog && !isHintOnly);
  }

  throw apiError;
}

type ApiResponseHandlingOptions = {
  perPanelInlineLoginEnabled: boolean;
  resolvedUrl: string;
  providerId: 'spotify' | 'tidal';
  requestPath: string;
  requestMethod: string;
  shouldOpenErrorDialog: boolean;
};

function toRequestErrorContext(options: ApiResponseHandlingOptions): RequestErrorContext {
  return {
    requestPath: options.requestPath,
    method: options.requestMethod,
    providerId: getRequestProviderId(options.resolvedUrl, options.providerId),
  };
}

function maybeHandleProviderAuthError(
  response: Response,
  data: any,
  options: ApiResponseHandlingOptions,
): void {
  const { perPanelInlineLoginEnabled, resolvedUrl, providerId } = options;
  if (!perPanelInlineLoginEnabled || !resolvedUrl.startsWith('/api/')) {
    return;
  }

  const providerAuthError = mapResponseToProviderAuthError(response, data, providerId);
  if (!providerAuthError) {
    return;
  }

  // No inline login prompt appears for a rate limit, so it needs the usual error message.
  if (response.status === 429) {
    reportRateLimit(response, data, toRequestErrorContext(options), options.shouldOpenErrorDialog);
  }

  publishProviderAuthError(providerAuthError);
  throw providerAuthError;
}

function maybeHandleUnauthorized(
  response: Response,
  data: any,
  perPanelInlineLoginEnabled: boolean,
): void {
  if (!perPanelInlineLoginEnabled && (response.status === 401 || data.error === 'token_expired')) {
    handleUnauthorizedResponse(data);
  }
}

function maybeHandleRateLimit(
  response: Response,
  data: any,
  request: RequestErrorContext,
  shouldOpenErrorDialog: boolean,
): void {
  if (response.status === 429) {
    const { message, retryAfterMs } = reportRateLimit(response, data, request, shouldOpenErrorDialog);
    throw new RateLimitApiError(message, retryAfterMs, data);
  }
}

function handleApiResponse<T>(
  response: Response,
  data: any,
  options: ApiResponseHandlingOptions,
): T {
  maybeHandleProviderAuthError(response, data, options);
  maybeHandleUnauthorized(response, data, options.perPanelInlineLoginEnabled);
  const request = toRequestErrorContext(options);
  maybeHandleRateLimit(response, data, request, options.shouldOpenErrorDialog);

  if (!response.ok) {
    handleErrorResponse(response, data, request, options.shouldOpenErrorDialog);
  }

  return data as T;
}

function handleApiFetchCatch(
  error: unknown,
  perPanelInlineLoginEnabled: boolean,
  url: string,
): never {
  if (isKnownApiError(error)) {
    throw error;
  }

  if (perPanelInlineLoginEnabled && url.startsWith('/api/')) {
    const providerId = getCurrentProviderId();
    const networkAuthError = new ProviderAuthError(
      providerId,
      'network',
      error instanceof Error ? error.message : 'Network request failed',
    );
    publishProviderAuthError(networkAuthError);
    throw networkAuthError;
  }

  throw toNetworkApiError(error);
}

export async function apiFetch<T = any>(
  url: string,
  options: FetchOptions = {}
): Promise<T> {
  const perPanelInlineLoginEnabled = isPerPanelInlineLoginEnabled();
  const { suppressErrorDialog, ...fetchOptions } = options;

  try {
    const providerId = getCurrentProviderId();
    const resolvedUrl = withProviderOnApiUrl(url, providerId);
    const headers = new Headers(fetchOptions.headers ?? {});
    if (resolvedUrl.startsWith('/api/') && !headers.has('x-music-provider')) {
      headers.set('x-music-provider', providerId);
    }

    const response = await fetch(resolvedUrl, { ...fetchOptions, headers });
    const data = await parseJsonSafely(response);
    // Reading the body may have been cut short, which would pass for an empty answer
    fetchOptions.signal?.throwIfAborted();

    // split()[0] is always defined at runtime; ?? needed for noUncheckedIndexedAccess
    const requestPath = url.split("?")[0] ?? url;
    const shouldOpenErrorDialog = !suppressErrorDialog && process.env.NEXT_PUBLIC_E2E_MODE !== '1';

    return handleApiResponse<T>(response, data, {
      perPanelInlineLoginEnabled,
      resolvedUrl,
      providerId,
      requestPath,
      requestMethod: (fetchOptions.method ?? 'GET').toUpperCase(),
      shouldOpenErrorDialog,
    });
  } catch (error) {
    // Cancelled by the caller, so neither a network problem nor worth reporting
    if (fetchOptions.signal?.aborted) throw fetchOptions.signal.reason;
    handleApiFetchCatch(error, perPanelInlineLoginEnabled, url);
  }
}

/**
 * Custom error class for API errors with status code and response data.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public data: any
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** Check if this is a 401 error */
  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** Check if this is a 403 error */
  get isForbidden(): boolean {
    return this.status === 403;
  }

  /** Check if this is a 404 error */
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** Check if this is a rate limit error (429) */
  get isRateLimited(): boolean {
    return this.status === 429;
  }

  /** Check if this is a network error (no status code) */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

/** Whether the provider refused a request because of a rate limit or a used-up quota. */
export function isRateLimitedError(error: unknown): boolean {
  return error instanceof RateLimitApiError || (isAuthError(error) && error.code === 'rate_limited');
}

/**
 * Custom error class for rate limit errors (429).
 * Contains retry information.
 */
export class RateLimitApiError extends ApiError {
  constructor(
    message: string,
    public retryAfterMs: number,
    data: any
  ) {
    super(message, 429, data);
    this.name = "RateLimitApiError";
  }

  /** Get the timestamp when retry is allowed */
  get retryAt(): Date {
    return new Date(Date.now() + this.retryAfterMs);
  }
}
