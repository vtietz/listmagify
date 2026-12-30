import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getCredentialId } from '@/lib/auth/credentialId';
import type { AuthenticatedSession } from '@/lib/auth/requireAuth';
import { createSpotifyProvider } from '@/lib/music-provider/spotify/provider';

const PLAYLIST_A = '37i9dQZF1DXcBWIGoYBM5M';
const PLAYLIST_B = '4uLU6hMCjMI75M1A2tKUQC';

const fetchImpl = vi.fn<typeof fetch>();

function request(session: AuthenticatedSession, path: string, method = 'GET') {
  return createSpotifyProvider({ fetchImpl, getSession: async () => session }).fetch(path, { method });
}

function sessionFor(accessToken: string, userId: string, ownClientId?: string): AuthenticatedSession {
  const credentialId = getCredentialId(ownClientId ? { isByok: true, byok: { clientId: ownClientId } } : {});
  return { accessToken, user: { id: userId }, ...(credentialId ? { credentialId } : {}) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchImpl.mockReset().mockImplementation(async () => new Response('{}'));
  fetchImpl.mockImplementationOnce(async () => new Response(
    JSON.stringify({ error: { status: 429, reason: 'QUOTA_EXCEEDED' } }),
    { status: 429, headers: { 'Retry-After': '1800' } },
  ));
});

afterEach(() => {
  // Let the block of this test run out
  vi.advanceTimersByTime(1_800_000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps an endpoint blocked after a token refresh and for other users of the shared key', async () => {
  const path = `/playlists/${PLAYLIST_A}/items?limit=50`;
  await expect(request(sessionFor('token-1', 'user-1'), path)).rejects.toMatchObject({ isQuotaExceeded: true });

  await expect(request(sessionFor('token-2', 'user-1'), path)).rejects.toMatchObject({ isQuotaExceeded: true });
  await expect(request(sessionFor('token-3', 'user-2'), path)).rejects.toMatchObject({ isQuotaExceeded: true });
  await expect(request(sessionFor('token-1', 'user-1'), `/playlists/${PLAYLIST_B}/items`))
    .rejects.toMatchObject({ isQuotaExceeded: true });
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  await expect(request(sessionFor('token-1', 'user-1'), '/me/playlists')).resolves.toMatchObject({ ok: true });
  await expect(request(sessionFor('token-1', 'user-1'), path, 'POST')).resolves.toMatchObject({ ok: true });
});

it('does not apply the block of the shared key to an own key, or the other way round', async () => {
  await expect(request(sessionFor('token-1', 'user-1', 'client-a'), '/me')).rejects.toMatchObject({ isQuotaExceeded: true });

  await expect(request(sessionFor('token-2', 'user-1', 'client-a'), '/me')).rejects.toMatchObject({ isQuotaExceeded: true });
  await expect(request(sessionFor('token-3', 'user-2', 'client-b'), '/me')).resolves.toMatchObject({ ok: true });
  await expect(request(sessionFor('token-4', 'user-3'), '/me')).resolves.toMatchObject({ ok: true });
});
