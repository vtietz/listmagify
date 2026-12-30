/**
 * Simple rate limit/backoff utilities for Spotify Web API requests.
 * - Retries on 429 (respecting Retry-After header) and some transient 5xx
 * - Exponential backoff with jitter for other transient errors
 */

import { getProviderDisplayName } from '@/lib/music-provider/providerLabels';
import { isMusicProviderId } from '@/lib/music-provider/providerId';
import type { MusicProviderId } from '@/lib/music-provider/types';

export type BackoffOptions = {
  maxRetries?: number;
  baseDelayMs?: number; // initial delay for exponential backoff
  maxDelayMs?: number;  // cap for backoff delay
  sameKindAbortAfterRetries?: number; // abort after N consecutive retries of the same error kind
};

export type RateLimitLogContext = {
  requestPath?: string;
  providerId?: string;
  retryScope?: string;
  /** Identifies the API key and endpoint a used-up quota applies to */
  quotaKey?: string;
};

/**
 * Custom error for rate limit exceeded (429).
 * Includes retry information for client-side handling.
 *
 * `isQuotaExceeded`: the quota shared by all apps of the developer account is used up
 * (Spotify Personal tier). This can take hours to reset, so waiting for it is pointless.
 */
export class RateLimitError extends Error {
  public readonly retryAfterMs: number;
  public readonly retryAt: Date;
  public readonly statusCode = 429;
  public readonly requestPath?: string;

  public readonly isQuotaExceeded: boolean;
  public readonly providerId: MusicProviderId;

  constructor(
    retryAfterMs: number,
    requestPath?: string,
    { isQuotaExceeded = false, providerId = 'spotify' }: { isQuotaExceeded?: boolean; providerId?: MusicProviderId } = {},
  ) {
    const retryAt = new Date(Date.now() + retryAfterMs);
    const seconds = Math.ceil(retryAfterMs / 1000);
    const humanTime = formatRetryTime(seconds);
    super(`${getProviderDisplayName(providerId)} ${isQuotaExceeded ? 'quota' : 'rate limit'} exceeded. Retry after ${humanTime}.`);
    this.name = "RateLimitError";
    this.retryAfterMs = retryAfterMs;
    this.isQuotaExceeded = isQuotaExceeded;
    this.providerId = providerId;
    this.retryAt = retryAt;
    if (requestPath !== undefined) {
      this.requestPath = requestPath;
    }
  }
}

/**
 * Format seconds into human-readable time
 */
function formatRetryTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  
  if (hours > 0) {
    if (minutes > 0) return `${hours} hour${hours > 1 ? 's' : ''} ${minutes} min`;
    return `${hours} hour${hours > 1 ? 's' : ''}`;
  } else if (minutes > 0) {
    return `${minutes} minute${minutes > 1 ? 's' : ''}`;
  }
  return `${seconds} second${seconds !== 1 ? 's' : ''}`;
}

const defaultBackoff: Required<BackoffOptions> = {
  maxRetries: 4,
  baseDelayMs: 400,
  maxDelayMs: 8_000,
  sameKindAbortAfterRetries: 10,
};

type RetryKind = 'network' | 'rate-limit' | 'server-5xx';

type RetryStreak = {
  kind: RetryKind;
  count: number;
};

const retryStreakByScope = new Map<string, RetryStreak>();
const cooldownUntilByScope = new Map<string, number>();
const quotaBlockedUntilByKey = new Map<string, number>();

function parseRetryBudgetFromEnv(): number | undefined {
  const raw = process.env.PROVIDER_SAME_KIND_RETRY_ABORT_AFTER;
  if (!raw) return undefined;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  if (parsed <= 0) return undefined;
  return Math.floor(parsed);
}

function noteRetry(scope: string, kind: RetryKind): number {
  const current = retryStreakByScope.get(scope);
  const next: RetryStreak = current?.kind === kind
    ? { kind, count: current.count + 1 }
    : { kind, count: 1 };
  retryStreakByScope.set(scope, next);
  return next.count;
}

function clearRetryStreak(scope: string): void {
  retryStreakByScope.delete(scope);
}

function noteRateLimitCooldown(scope: string, delayMs: number): void {
  const nextCooldownUntil = Date.now() + Math.max(0, delayMs);
  const current = cooldownUntilByScope.get(scope) ?? 0;
  cooldownUntilByScope.set(scope, Math.max(current, nextCooldownUntil));
}

function getCooldownDelayMs(scope: string): number {
  const cooldownUntil = cooldownUntilByScope.get(scope);
  if (!cooldownUntil) {
    return 0;
  }

  const remaining = cooldownUntil - Date.now();
  return remaining > 0 ? remaining : 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function expBackoff(attempt: number, base: number, cap: number): number {
  const expo = Math.min(cap, base * Math.pow(2, Math.max(0, attempt - 1)));
  // Full jitter
  return Math.floor(Math.random() * (expo + 1));
}

function getBackoffDelayMs(attempt: number, cfg: Required<BackoffOptions>): number {
  return expBackoff(attempt, cfg.baseDelayMs, cfg.maxDelayMs);
}

function getRetryAfterDelayMs(
  retryAfter: string | null,
  attempt: number,
  cfg: Required<BackoffOptions>
): number {
  const waitSec = retryAfter ? Number(retryAfter) : NaN;
  return Number.isFinite(waitSec) ? waitSec * 1000 : getBackoffDelayMs(attempt, cfg);
}

function buildRateLimitContext(
  requestPathOrContext?: string | RateLimitLogContext,
): { context: RateLimitLogContext; requestPath: string | undefined; logTag: string; retryScope: string } {
  const context: RateLimitLogContext = typeof requestPathOrContext === 'string'
    ? { requestPath: requestPathOrContext }
    : (requestPathOrContext ?? {});
  const retryScope = context.retryScope ?? context.providerId ?? 'unknown';
  return {
    context,
    requestPath: context.requestPath,
    logTag: context.providerId ? `[provider:${context.providerId}]` : '[provider]',
    retryScope,
  };
}

async function handleNetworkError(params: {
  err: unknown;
  attempt: number;
  cfg: Required<BackoffOptions>;
  logTag: string;
  shouldAbortForStreak: (kind: RetryKind) => boolean;
}): Promise<boolean> {
  const { err, attempt, cfg, logTag, shouldAbortForStreak } = params;
  if (shouldAbortForStreak('network')) {
    throw new Error(`${logTag} aborting after ${cfg.sameKindAbortAfterRetries} consecutive network retries`);
  }

  if (attempt > cfg.maxRetries) {
    throw err;
  }

  const delay = getBackoffDelayMs(attempt, cfg);
  console.warn(`${logTag} network error, retrying in ${delay}ms (attempt ${attempt}/${cfg.maxRetries})`, err);
  await sleep(delay);
  return true;
}

/** Wait reported when a quota error does not say how long it lasts. */
const DEFAULT_QUOTA_RETRY_MS = 60 * 60 * 1000;

type QuotaContext = Pick<RateLimitLogContext, 'requestPath' | 'providerId' | 'quotaKey'>;

function createRateLimitError({ requestPath, providerId }: QuotaContext, retryAfterMs: number, isQuotaExceeded = false): RateLimitError {
  return new RateLimitError(retryAfterMs, requestPath, {
    isQuotaExceeded,
    ...(isMusicProviderId(providerId) ? { providerId } : {}),
  });
}

function blockUntilQuotaResets(quotaKey: string, retryAfterMs: number): void {
  const now = Date.now();
  for (const [key, blockedUntil] of quotaBlockedUntilByKey) {
    if (blockedUntil <= now) quotaBlockedUntilByKey.delete(key);
  }
  quotaBlockedUntilByKey.set(quotaKey, now + retryAfterMs);
}

/** Answers without a request while the endpoint's quota is known to be used up. */
function throwIfQuotaBlocked(context: QuotaContext): void {
  const blockedUntil = context.quotaKey ? quotaBlockedUntilByKey.get(context.quotaKey) : undefined;
  const remainingMs = (blockedUntil ?? 0) - Date.now();
  if (remainingMs > 0) {
    throw createRateLimitError(context, remainingMs, true);
  }
}

async function throwIfQuotaExceeded(res: Response, context: QuotaContext, logTag: string): Promise<void> {
  const body = await res.clone().json().catch(() => null);
  if (body?.error?.reason !== 'QUOTA_EXCEEDED') return;

  const retryAfterSec = Number(res.headers.get('Retry-After') || NaN);
  console.warn(`${logTag} quota exceeded, not retrying`);
  const retryAfterMs = Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : DEFAULT_QUOTA_RETRY_MS;
  if (context.quotaKey) blockUntilQuotaResets(context.quotaKey, retryAfterMs);
  throw createRateLimitError(context, retryAfterMs, true);
}

async function handleRateLimitResponse(params: {
  res: Response;
  attempt: number;
  cfg: Required<BackoffOptions>;
  context: QuotaContext;
  logTag: string;
  maxWaitMs: number;
  shouldAbortForStreak: (kind: RetryKind) => boolean;
  noteCooldown: (delayMs: number) => void;
}): Promise<boolean> {
  const { res, attempt, cfg, context, logTag, maxWaitMs, shouldAbortForStreak, noteCooldown } = params;
  await throwIfQuotaExceeded(res, context, logTag);

  const delayMs = getRetryAfterDelayMs(res.headers.get('Retry-After'), attempt, cfg);
  noteCooldown(delayMs);

  if (shouldAbortForStreak('rate-limit')) {
    throw createRateLimitError(context, delayMs);
  }

  if (delayMs > maxWaitMs) {
    console.warn(`${logTag} 429 with long wait (${Math.ceil(delayMs / 1000)}s), throwing RateLimitError`);
    throw createRateLimitError(context, delayMs);
  }

  if (attempt > cfg.maxRetries) {
    console.warn(`${logTag} 429 and maxRetries reached, throwing RateLimitError`);
    throw createRateLimitError(context, delayMs);
  }

  console.warn(`${logTag} 429 received, retry after ${delayMs}ms (attempt ${attempt}/${cfg.maxRetries})`);
  await sleep(delayMs);
  return true;
}

async function handleServerErrorResponse(params: {
  res: Response;
  attempt: number;
  cfg: Required<BackoffOptions>;
  logTag: string;
  shouldAbortForStreak: (kind: RetryKind) => boolean;
}): Promise<boolean> {
  const { res, attempt, cfg, logTag, shouldAbortForStreak } = params;
  const isRetryable = res.status >= 500 && res.status < 600 && attempt <= cfg.maxRetries;
  if (!isRetryable) {
    return false;
  }

  if (shouldAbortForStreak('server-5xx')) {
    throw new Error(`${logTag} aborting after ${cfg.sameKindAbortAfterRetries} consecutive 5xx retries`);
  }

  const delay = getBackoffDelayMs(attempt, cfg);
  console.warn(`${logTag} ${res.status} server error, retrying in ${delay}ms (attempt ${attempt}/${cfg.maxRetries})`);
  await sleep(delay);
  return true;
}

type RetryDecision =
  | { type: 'return'; response: Response }
  | { type: 'retry' };

async function resolveRetryDecision(params: {
  res: Response;
  attempt: number;
  cfg: Required<BackoffOptions>;
  context: QuotaContext;
  logTag: string;
  maxWaitMs: number;
  shouldAbortForStreak: (kind: RetryKind) => boolean;
  noteCooldown: (delayMs: number) => void;
}): Promise<RetryDecision> {
  const {
    res,
    attempt,
    cfg,
    context,
    logTag,
    maxWaitMs,
    shouldAbortForStreak,
    noteCooldown,
  } = params;

  if (res.ok) {
    return { type: 'return', response: res };
  }

  if (res.status === 429) {
    await handleRateLimitResponse({
      res,
      attempt,
      cfg,
      context,
      logTag,
      maxWaitMs,
      shouldAbortForStreak,
      noteCooldown,
    });
    return { type: 'retry' };
  }

  if (await handleServerErrorResponse({ res, attempt, cfg, logTag, shouldAbortForStreak })) {
    return { type: 'retry' };
  }

  return { type: 'return', response: res };
}

/**
 * Wrap a fetch-call factory with retry/backoff.
 * The factory is re-invoked for each retry to allow recalculating headers/etc.
 * 
 * @throws {RateLimitError} When rate limit is exceeded and max retries reached
 */
export async function withRateLimitRetry(
  fetchFactory: () => Promise<Response>,
  opts: BackoffOptions = {},
  requestPathOrContext?: string | RateLimitLogContext
): Promise<Response> {
  const envRetryBudget = parseRetryBudgetFromEnv();
  const sameKindAbortAfterRetries = opts.sameKindAbortAfterRetries
    ?? envRetryBudget
    ?? defaultBackoff.sameKindAbortAfterRetries;
  const cfg: Required<BackoffOptions> = {
    maxRetries: opts.maxRetries ?? defaultBackoff.maxRetries,
    baseDelayMs: opts.baseDelayMs ?? defaultBackoff.baseDelayMs,
    maxDelayMs: opts.maxDelayMs ?? defaultBackoff.maxDelayMs,
    sameKindAbortAfterRetries,
  };
  const maxWaitMs = 60 * 60 * 1000;
  const { context, logTag, retryScope } = buildRateLimitContext(requestPathOrContext);
  throwIfQuotaBlocked(context);

  const shouldAbortForStreak = (kind: RetryKind): boolean => {
    const streak = noteRetry(retryScope, kind);
    return streak >= cfg.sameKindAbortAfterRetries;
  };

  const noteCooldown = (delayMs: number): void => {
    noteRateLimitCooldown(retryScope, delayMs);
  };

  for (let attempt = 1; attempt <= cfg.maxRetries + 1; attempt += 1) {
    let res: Response;

    const cooldownDelay = getCooldownDelayMs(retryScope);
    if (cooldownDelay > 0) {
      console.warn(`${logTag} respecting cooldown, waiting ${cooldownDelay}ms before attempt ${attempt}/${cfg.maxRetries}`);
      await sleep(cooldownDelay);
    }

    try {
      res = await fetchFactory();
    } catch (err) {
      await handleNetworkError({ err, attempt, cfg, logTag, shouldAbortForStreak });
      continue;
    }

    const decision = await resolveRetryDecision({
      res,
      attempt,
      cfg,
      context,
      logTag,
      maxWaitMs,
      shouldAbortForStreak,
      noteCooldown,
    });

    if (decision.type === 'return') {
      clearRetryStreak(retryScope);
      return decision.response;
    }

    continue;
  }

  throw new Error(`${logTag} retry loop exhausted unexpectedly`);
}