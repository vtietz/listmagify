import { afterEach, expect, it, vi } from 'vitest';

const { getProviderTokens, refreshSpotifyAccessToken } = vi.hoisted(() => ({
  getProviderTokens: vi.fn(),
  refreshSpotifyAccessToken: vi.fn(),
}));

vi.mock('@/lib/auth/tokenStore', () => ({
  getProviderTokens,
  persistProviderTokens: vi.fn(),
  deleteProviderTokens: vi.fn(),
  markTokenStatus: vi.fn(),
}));
vi.mock('@/lib/auth/tokenRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/tokenRefresh')>()),
  refreshSpotifyAccessToken,
}));

import { authOptions } from '@/lib/auth/auth';
import { getCredentialId } from '@/lib/auth/credentialId';
import { getSessionFromDb } from '@/lib/auth/sessionFromDb';

const byok = { clientId: 'own-client-id', clientSecret: 'own-client-secret' };
const ownCredentialId = getCredentialId({ isByok: true, byok });

afterEach(() => {
  vi.clearAllMocks();
});

it('tells own keys apart from the shared key, and does not guess when the client ID is missing', () => {
  expect(getCredentialId({})).toBe('shared');
  expect(ownCredentialId).not.toBe('shared');
  expect(getCredentialId({ isByok: true, byok: { clientId: 'other' } })).not.toBe(ownCredentialId);
  expect(getCredentialId({ isByok: true })).toBeUndefined();
});

it('gives the browser session the identity but not the key', async () => {
  const session = await (authOptions.callbacks!.session as any)({
    session: { user: {} },
    token: { sub: 'u1', musicProviderTokens: { spotify: { accessToken: 'a', isByok: true, byok } } },
  });

  expect(session.musicProviderTokens.spotify.credentialId).toBe(ownCredentialId);
  expect(JSON.stringify(session)).not.toContain('own-client');
});

it('keeps the identity in background sessions when the token is refreshed', async () => {
  const stored = {
    accessToken: 'old', refreshToken: 'r', isByok: true, byokClientId: byok.clientId, byokClientSecret: byok.clientSecret,
  };
  getProviderTokens.mockReturnValueOnce({ ...stored, accessTokenExpires: Date.now() + 3_600_000 });
  await expect(getSessionFromDb('u1', 'spotify')).resolves.toMatchObject({ accessToken: 'old', credentialId: ownCredentialId });

  getProviderTokens.mockReturnValueOnce({ ...stored, accessTokenExpires: 0 });
  refreshSpotifyAccessToken.mockResolvedValueOnce({ accessToken: 'new' });
  await expect(getSessionFromDb('u1', 'spotify')).resolves.toMatchObject({ accessToken: 'new', credentialId: ownCredentialId });
});
