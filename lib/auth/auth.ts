import type { AuthOptions } from "next-auth";
import { serverEnv } from "@/lib/env";
import { getFallbackMusicProviderId, isMusicProviderEnabled } from '@/lib/music-provider/enabledProviders';
import type { MusicProviderId } from '@/lib/music-provider/types';
import { authLogger, createAuthEvents } from '@/lib/auth/authLogging';
import { createSpotifyAuthProvider, createTidalAuthProvider } from '@/lib/auth/authProviderFactories';
import { restoreProviderTokensFromBackup } from '@/lib/auth/authBackupCookie';
import { buildJwtCallbackResult, migrateLegacyProviderTokens } from '@/lib/auth/authJwtPayload';
import {
  refreshProviderTokens,
  TOKEN_REFRESH_ERROR,
  type ProviderJwtToken,
  type ProviderTokenStore,
} from '@/lib/auth/tokenRefresh';
import { persistProviderTokens, deleteProviderTokens, markTokenStatus, getProviderTokens as getDbProviderTokens } from '@/lib/auth/tokenStore';
import { setProviderAccountEmail, setProviderAccountEmailIfMissing } from '@/lib/auth/tokenNotificationStore';
import { isTokenEncryptionAvailable, warnIfTokenEncryptionMissing } from '@/lib/auth/tokenEncryption';
import { resetCircuitBreaker } from '@/lib/auth/refreshCircuitBreaker';
import { getCredentialId } from '@/lib/auth/credentialId';
import { prefixedUserId } from '@/lib/auth/sessionUserIds';

const FALLBACK_PROVIDER_ID = getFallbackMusicProviderId();

warnIfTokenEncryptionMissing('web-auth');

// ---------------------------------------------------------------------------
// Single-flight refresh lock — prevents concurrent JWT callbacks from racing
// on the same refresh token.
// ---------------------------------------------------------------------------

/** What the session, and therefore the browser, gets to know about a provider token. */
type SessionProviderToken = {
  accessToken?: string;
  accessTokenExpires?: number;
  error?: string;
  isByok?: boolean;
  credentialId?: string;
};

type RefreshResult = {
  tokens: ProviderTokenStore;
  errors: Partial<Record<MusicProviderId, string | undefined>>;
};

const jwtRefreshInFlight = new Map<string, Promise<RefreshResult>>();

async function refreshTokensWithDedup(
  userId: string,
  providerTokens: ProviderTokenStore,
  providerErrors: Partial<Record<MusicProviderId, string | undefined>>,
  resolveUserId: (providerId: MusicProviderId) => string | undefined,
): Promise<void> {
  const inflight = jwtRefreshInFlight.get(userId);
  if (inflight) {
    const result = await inflight;
    for (const [pid, token] of Object.entries(result.tokens) as [MusicProviderId, ProviderJwtToken | undefined][]) {
      if (token) providerTokens[pid] = token;
    }
    for (const [pid, error] of Object.entries(result.errors) as [MusicProviderId, string | undefined][]) {
      providerErrors[pid] = error;
    }
    return;
  }

  const promise = (async () => {
    await refreshProviderTokens(providerTokens, providerErrors, resolveUserId);
    return {
      tokens: { ...providerTokens },
      errors: { ...providerErrors },
    };
  })();

  jwtRefreshInFlight.set(userId, promise);
  try {
    await promise;
  } finally {
    jwtRefreshInFlight.delete(userId);
  }
}

// ---------------------------------------------------------------------------
// DB sync — before refresh, pick up tokens that the keepalive loop may have
// already refreshed.  After refresh failure, try to recover from a DB token
// that was persisted by another successful refresh.
// ---------------------------------------------------------------------------

function dbTokenToProviderJwt(dbToken: NonNullable<ReturnType<typeof getDbProviderTokens>>): ProviderJwtToken {
  return {
    accessToken: dbToken.accessToken,
    refreshToken: dbToken.refreshToken,
    ...(dbToken.accessTokenExpires != null ? { accessTokenExpires: dbToken.accessTokenExpires } : {}),
    isByok: dbToken.isByok,
    ...(dbToken.byokClientId && dbToken.byokClientSecret ? {
      byok: { clientId: dbToken.byokClientId, clientSecret: dbToken.byokClientSecret },
    } : {}),
  };
}

function readDbToken(token: AuthJwtToken, pid: MusicProviderId): ProviderJwtToken | null {
  try {
    const userId = resolveTokenUserId(token, pid);
    if (!userId) return null;
    const dbToken = getDbProviderTokens(userId, pid);
    if (!dbToken?.accessToken || !dbToken.refreshToken) return null;
    return dbTokenToProviderJwt(dbToken);
  } catch {
    return null;
  }
}

/**
 * Pre-refresh sync: if the keepalive (or another request) has already
 * refreshed a token in the DB, adopt the fresher DB version instead of
 * attempting a refresh with the stale JWT cookie token — which may hold
 * a rotated-away refresh token that Spotify will reject.
 */
function syncFresherTokensFromDb(
  token: AuthJwtToken,
  providerTokens: ProviderTokenStore,
): void {
  if (!isTokenEncryptionAvailable()) return;

  for (const pid of Object.keys(providerTokens) as MusicProviderId[]) {
    if (!providerTokens[pid]?.accessToken) continue;
    const dbJwt = readDbToken(token, pid);
    if (!dbJwt) continue;

    const dbExpiry = dbJwt.accessTokenExpires ?? 0;
    const jwtExpiry = providerTokens[pid]!.accessTokenExpires ?? 0;

    if (dbExpiry > jwtExpiry) {
      console.debug(`[auth] ${pid}: adopting fresher token from DB (DB expires ${new Date(dbExpiry).toISOString()}, JWT expires ${new Date(jwtExpiry).toISOString()})`);
      providerTokens[pid] = dbJwt;
    }
  }
}

function tryRecoverFromDb(
  token: AuthJwtToken,
  providerTokens: ProviderTokenStore,
  providerErrors: Partial<Record<MusicProviderId, string | undefined>>,
): void {
  if (!isTokenEncryptionAvailable()) return;

  for (const pid of Object.keys(providerTokens) as MusicProviderId[]) {
    const pt = providerTokens[pid];
    if (pt?.error !== TOKEN_REFRESH_ERROR) continue;

    const dbJwt = readDbToken(token, pid);
    if (!dbJwt || dbJwt.refreshToken === pt.refreshToken) continue;

    console.debug(`[auth] Recovering ${pid} token from DB after refresh failure`);
    providerTokens[pid] = dbJwt;
    providerErrors[pid] = undefined;
  }
}

type AuthJwtToken = Record<string, any> & {
  musicProviderTokens?: ProviderTokenStore;
  providerErrors?: Partial<Record<MusicProviderId, string | undefined>>;
  providerAccountIds?: Partial<Record<MusicProviderId, string>>;
};

function toMusicProviderId(value: unknown): MusicProviderId | null {
  if (value === 'spotify' || value === 'tidal') {
    return value;
  }

  return null;
}

function getProviderTokens(token: AuthJwtToken, _accountProviderId: MusicProviderId | null = null): ProviderTokenStore {
  return migrateLegacyProviderTokens(token);
}

function resolveSessionProviderId(providerTokens: ProviderTokenStore): MusicProviderId | null {
  if (providerTokens[FALLBACK_PROVIDER_ID]?.accessToken) {
    return FALLBACK_PROVIDER_ID;
  }

  if (providerTokens.spotify?.accessToken) {
    return 'spotify';
  }

  if (providerTokens.tidal?.accessToken) {
    return 'tidal';
  }

  return null;
}

function extractExpiresAt(accountData: Record<string, any>): number {
  const rawExpiresAt = accountData.expires_at;
  const rawExpiresIn = accountData.expires_in;

  if (typeof rawExpiresAt === 'number' && Number.isFinite(rawExpiresAt) && rawExpiresAt > 0) {
    if (rawExpiresAt > 10_000_000_000) {
      return rawExpiresAt;
    }

    if (rawExpiresAt > 1_000_000_000) {
      return rawExpiresAt * 1000;
    }

    return Date.now() + rawExpiresAt * 1000;
  }

  if (typeof rawExpiresIn === 'number' && Number.isFinite(rawExpiresIn) && rawExpiresIn > 0) {
    return Date.now() + rawExpiresIn * 1000;
  }

  return Date.now() + 3600 * 1000;
}

/**
 * `next build` imports route modules to collect page data, usually without
 * runtime secrets. Skip providers with missing credentials there instead of
 * failing the build; at runtime the factories still throw.
 */
function createAuthProvider<T>(factory: () => T): T[] {
  try {
    return [factory()];
  } catch (error) {
    if (process.env.NEXT_PHASE === 'phase-production-build') return [];
    throw error;
  }
}

const authProviders = [
  ...(isMusicProviderEnabled('spotify') ? createAuthProvider(createSpotifyAuthProvider) : []),
  ...(isMusicProviderEnabled('tidal') ? createAuthProvider(createTidalAuthProvider) : []),
];

function getInitialProviderErrors(nextToken: AuthJwtToken): Partial<Record<MusicProviderId, string | undefined>> {
  return {
    ...(nextToken.providerErrors ?? {}),
  };
}

function buildProviderTokenFromAccount(
  nextToken: AuthJwtToken,
  previousToken: ProviderJwtToken,
  accountData: Record<string, any>,
  providerId: MusicProviderId,
): ProviderJwtToken {
  const expiresAt = extractExpiresAt(accountData);

  console.debug(
    `[auth] ${providerId} initial token: expires_at=${expiresAt} (in ${Math.round((expiresAt - Date.now()) / 1000)}s), has_refresh_token=${Boolean(accountData.refresh_token)}, raw_expires_at=${accountData.expires_at}, raw_expires_in=${accountData.expires_in}`,
  );

  if (!accountData.refresh_token) {
    console.warn(
      `[auth] ${providerId} sign-in returned NO refresh token — session will expire and cannot be renewed`,
    );
  }

  const byok = nextToken.byok ?? previousToken.byok;

  const nextProviderToken: ProviderJwtToken = {
    ...previousToken,
    accessToken: accountData.access_token,
    refreshToken: accountData.refresh_token ?? previousToken.refreshToken,
    accessTokenExpires: expiresAt,
    isByok: Boolean(nextToken.isByok ?? previousToken.isByok),
    ...(byok ? { byok } : {}),
  };

  delete nextProviderToken.error;
  return nextProviderToken;
}

function applyAccountToken(
  nextToken: AuthJwtToken,
  account: unknown,
  providerTokens: ProviderTokenStore,
  providerErrors: Partial<Record<MusicProviderId, string | undefined>>,
): void {
  if (!account) {
    return;
  }

  const accountData = account as Record<string, any>;
  const providerId = toMusicProviderId(accountData.provider);
  if (!providerId) {
    return;
  }

  const previousToken = providerTokens[providerId] ?? {};
  providerTokens[providerId] = buildProviderTokenFromAccount(nextToken, previousToken, accountData, providerId);
  providerErrors[providerId] = undefined;

  // Store provider account ID so stats allowlist can check all connected providers
  if (accountData.providerAccountId) {
    nextToken.providerAccountIds = {
      ...(nextToken.providerAccountIds ?? {}),
      [providerId]: String(accountData.providerAccountId),
    };
  }
}


// ---------------------------------------------------------------------------
// Persistent token DB helpers — each call is wrapped in try-catch so a DB
// failure never breaks the auth flow.
// ---------------------------------------------------------------------------

/**
 * Resolve the prefixed user ID for a provider from the JWT token.
 * Uses providerAccountIds["spotify"] → "spotify:simsonoo".
 * Falls back to token.sub for providers without an explicit account ID.
 */
function resolveTokenUserId(
  token: AuthJwtToken,
  providerId: MusicProviderId,
): string | undefined {
  const accountId = token.providerAccountIds?.[providerId];
  if (accountId) return prefixedUserId(providerId, accountId);
  return token.sub;
}

function safePersistSingleProvider(
  userId: string,
  providerId: MusicProviderId,
  pt: ProviderJwtToken,
): void {
  try {
    persistProviderTokens({
      userId,
      provider: providerId,
      accessToken: pt.accessToken!,
      refreshToken: pt.refreshToken!,
      accessTokenExpires: pt.accessTokenExpires ?? null,
      isByok: pt.isByok ?? false,
      byokClientId: pt.byok?.clientId ?? null,
      byokClientSecret: pt.byok?.clientSecret ?? null,
    });
  } catch {
    // DB write failure should never break auth flow
  }
}

function persistSignInTokens(
  token: AuthJwtToken,
  accountProviderId: MusicProviderId | null,
  providerTokens: ProviderTokenStore,
  user: { email?: unknown } | undefined,
): void {
  if (!accountProviderId || !isTokenEncryptionAvailable()) return;
  const providerToken = providerTokens[accountProviderId];
  if (!providerToken?.accessToken || !providerToken?.refreshToken) return;
  const userId = resolveTokenUserId(token, accountProviderId);
  if (!userId) return;
  safePersistSingleProvider(userId, accountProviderId, providerToken);
  safeSetAccountEmail(userId, accountProviderId, user?.email ?? token.email);
  resumeFailedSyncPairs(userId);
}

function safeSetAccountEmail(userId: string, providerId: MusicProviderId, email: unknown): void {
  if (typeof email !== 'string' || !email) return;
  try {
    setProviderAccountEmail(userId, providerId, email);
  } catch {
    // DB write failure should never break auth flow
  }
}

/**
 * BYOK sign-ins bypass the NextAuth account flow, so their email only shows
 * up on the session token. It is unambiguous only while one provider is
 * connected, and never overwrites an email stored at sign-in.
 */
function backfillSingleProviderEmail(token: AuthJwtToken, providerTokens: ProviderTokenStore): void {
  const connected = (Object.keys(providerTokens) as MusicProviderId[]).filter((pid) => providerTokens[pid]?.refreshToken);
  const [onlyProvider] = connected;
  if (connected.length !== 1 || !onlyProvider || typeof token.email !== 'string' || !token.email) return;
  const userId = resolveTokenUserId(token, onlyProvider);
  if (!userId) return;
  try {
    setProviderAccountEmailIfMissing(userId, onlyProvider, token.email);
  } catch {
    // DB write failure should never break auth flow
  }
}

/** Fresh tokens after sign-in — let background sync pick paused pairs up again. */
function resumeFailedSyncPairs(userId: string): void {
  void import('@/lib/sync/syncPairResume')
    .then(({ resumeFailedSyncPairsForUser }) => {
      const resumed = resumeFailedSyncPairsForUser(userId);
      if (resumed > 0) {
        console.debug(`[auth] resumed ${resumed} failed sync pair(s) for ${userId}`);
      }
    })
    .catch((error) => {
      console.error('[auth] Failed to resume sync pairs after sign-in', error);
    });
}

function persistRefreshedTokens(
  token: AuthJwtToken,
  providerTokens: ProviderTokenStore,
): void {
  if (!isTokenEncryptionAvailable()) return;
  for (const [pid, pt] of Object.entries(providerTokens) as [MusicProviderId, ProviderJwtToken | undefined][]) {
    const userId = resolveTokenUserId(token, pid);
    if (!userId) continue;
    if (pt?.accessToken && pt?.refreshToken && !pt.error) {
      safePersistSingleProvider(userId, pid, pt);
    }
    if (pt?.error === TOKEN_REFRESH_ERROR) {
      try {
        markTokenStatus(userId, pid, 'needs_reauth');
      } catch {
        // DB failure should never break auth flow
      }
    }
  }
  backfillSingleProviderEmail(token, providerTokens);
}

async function setUidCookie(token: AuthJwtToken): Promise<void> {
  if (!token.providerAccountIds) return;
  try {
    const { cookies } = await import('next/headers');
    const cookieStore = await cookies();
    // Store provider-prefixed user IDs as JSON so tryRestoreFromDb can
    // look up the correct token for each provider.
    const uidMap: Record<string, string> = {};
    for (const [pid, accountId] of Object.entries(token.providerAccountIds)) {
      if (accountId) {
        uidMap[pid] = prefixedUserId(pid, accountId as string);
      }
    }
    cookieStore.set('__listmagify_uid', JSON.stringify(uidMap), {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 365 * 24 * 60 * 60,
      path: '/',
    });
  } catch {
    // cookies() may not be available in all contexts
  }
}

/**
 * Reads the backup cookie saved by /api/auth/preserve-tokens before OAuth redirect.
 * NextAuth v4 creates a fresh default token on sign-in (name/email/sub), which
 * discards custom JWT fields like musicProviderTokens.  This function recovers
 * provider tokens from the backup cookie so a second provider sign-in does not
 * erase the first provider's tokens.
 */
export const authOptions: AuthOptions = {
  secret: serverEnv.NEXTAUTH_SECRET,
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
    updateAge: 12 * 60 * 60,
  },
  jwt: {
    maxAge: 30 * 24 * 60 * 60,
  },
  pages: {
    signIn: "/",
    error: "/",
  },
  providers: authProviders,
  callbacks: {
    async jwt({ token, user, account, trigger, session }: any) {
      const nextToken = token as AuthJwtToken;
      const accountProviderId = toMusicProviderId((account as Record<string, unknown> | null)?.provider);
      const providerTokens = getProviderTokens(nextToken, accountProviderId);
      const providerErrors = getInitialProviderErrors(nextToken);

      applyAccountToken(nextToken, account, providerTokens, providerErrors);

      if (account) {
        await restoreProviderTokensFromBackup(providerTokens, accountProviderId, toMusicProviderId, nextToken);
        if (accountProviderId) {
          resetCircuitBreaker(accountProviderId, resolveTokenUserId(nextToken, accountProviderId));
        }
      }

      // Persist tokens from initial sign-in to DB
      persistSignInTokens(nextToken, accountProviderId, providerTokens, user);

      if (trigger === 'update' && session?.providerAuthAction === 'logout-provider') {
        const providerId = toMusicProviderId(session.providerId);
        if (providerId) {
          delete providerTokens[providerId];
          providerErrors[providerId] = undefined;

          // Remove tokens from persistent DB
          const logoutUserId = resolveTokenUserId(nextToken, providerId);
          if (logoutUserId) {
            try {
              deleteProviderTokens(logoutUserId, providerId);
            } catch {
              // DB failure should never break auth flow
            }
          }
        }
      }

      // Before refreshing, adopt any fresher tokens that the keepalive loop
      // (or a parallel request) already refreshed and persisted to the DB.
      // This avoids using a stale JWT-cookie refresh token that may have been
      // rotated away, which would cause an unnecessary invalid_grant failure.
      syncFresherTokensFromDb(nextToken, providerTokens);

      const resolveUserId = (pid: MusicProviderId) => resolveTokenUserId(nextToken, pid);
      if (nextToken.sub) {
        await refreshTokensWithDedup(nextToken.sub, providerTokens, providerErrors, resolveUserId);
      } else {
        await refreshProviderTokens(providerTokens, providerErrors, resolveUserId);
      }

      // If refresh failed, try to recover from DB (another request may have
      // already refreshed successfully and persisted the new token).
      tryRecoverFromDb(nextToken, providerTokens, providerErrors);

      // Persist refreshed tokens to DB
      persistRefreshedTokens(nextToken, providerTokens);

      // Set UID cookie for DB session restoration fallback
      await setUidCookie(nextToken);

      return buildJwtCallbackResult(nextToken, providerTokens, providerErrors);
    },
    async session({ session, token }: any) {
      const typedToken = token as AuthJwtToken;
      const providerTokens = getProviderTokens(typedToken);
      const providerErrors = typedToken.providerErrors ?? {};
      const sessionProviderId = resolveSessionProviderId(providerTokens);
      const sessionProviderToken = sessionProviderId ? providerTokens[sessionProviderId] : undefined;

      (session as any).musicProviderTokens = Object.entries(providerTokens).reduce(
        (result, [providerId, providerToken]) => {
          if (!providerToken) {
            return result;
          }

          const credentialId = getCredentialId(providerToken);
          const mappedProviderToken: SessionProviderToken = {
            ...(typeof providerToken.accessToken === 'string' ? { accessToken: providerToken.accessToken } : {}),
            ...(typeof providerToken.accessTokenExpires === 'number'
              ? { accessTokenExpires: providerToken.accessTokenExpires }
              : {}),
            ...(typeof providerToken.error === 'string' ? { error: providerToken.error } : {}),
            ...(providerToken.isByok ? { isByok: true } : {}),
            ...(credentialId ? { credentialId } : {}),
          };

          result[providerId] = mappedProviderToken;

          return result;
        },
        {} as Record<string, SessionProviderToken>
      );
      (session as any).providerErrors = providerErrors;
      (session as any).providerAccountIds = typedToken.providerAccountIds ?? {};
      (session as any).accessToken = sessionProviderToken?.accessToken;
      (session as any).accessTokenExpires = sessionProviderToken?.accessTokenExpires;
      (session as any).error = sessionProviderId ? providerErrors[sessionProviderId] : undefined;
      (session as any).isByok = sessionProviderToken?.isByok || false;

      if (session.user) {
        if (typedToken.email) {
          session.user.email = typedToken.email;
        }
        if (typedToken.sub) {
          session.user.id = typedToken.sub;
        }
      }

      return session;
    },
    async signIn() {
      return true;
    },
  },
  events: createAuthEvents(),
  logger: authLogger,
};
