import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeAuthDb } from '@/lib/auth/tokenDb';
import { buildQuotaKey, getLongestQuotaBlockMs, getQuotaBlockMs, saveQuotaBlock } from '@/lib/spotify/quotaBlocks';

const HOUR_MS = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  closeAuthDb();
});

it('keeps a block for other processes and restarts, but not for another API key', async () => {
  const key = buildQuotaKey('spotify', 'restart', 'GET', '/me/playlists');
  saveQuotaBlock(key, Date.now() + HOUR_MS);

  vi.resetModules();
  const restarted = await import('@/lib/spotify/quotaBlocks');
  expect(restarted.getQuotaBlockMs(key)).toBe(HOUR_MS);

  vi.stubEnv('SPOTIFY_CLIENT_ID', 'another-client');
  expect(restarted.getQuotaBlockMs(key)).toBe(0);
  vi.unstubAllEnvs();

  vi.advanceTimersByTime(HOUR_MS);
  expect(restarted.getQuotaBlockMs(key)).toBe(0);
  (await import('@/lib/auth/tokenDb')).closeAuthDb();
});

it('finds the longest block among the given endpoints of an API key', () => {
  saveQuotaBlock(buildQuotaKey('spotify', 'own', 'GET', '/search'), Date.now() + HOUR_MS);
  saveQuotaBlock(buildQuotaKey('spotify', 'own', 'GET', '/me/tracks'), Date.now() + 2 * HOUR_MS);
  saveQuotaBlock(buildQuotaKey('spotify', 'own', 'GET', '/me/player'), Date.now() + 3 * HOUR_MS);
  const search = { method: 'GET', path: '/search' };
  const likedSongs = { method: 'GET', path: '/me/tracks' };

  expect(getLongestQuotaBlockMs('spotify', 'own', [search, likedSongs])).toBe(2 * HOUR_MS);
  expect(getLongestQuotaBlockMs('spotify', 'own', [search])).toBe(HOUR_MS);
  expect(getLongestQuotaBlockMs('spotify', 'own', [{ method: 'POST', path: '/search' }])).toBe(0);
  expect(getLongestQuotaBlockMs('spotify', 'other', [search])).toBe(0);
});

it('still blocks within the process when the database cannot be opened', async () => {
  vi.resetModules();
  vi.doMock('@/lib/auth/tokenDb', () => ({ getAuthDb: () => { throw new Error('no database'); } }));
  const { saveQuotaBlock: save, getQuotaBlockMs: get } = await import('@/lib/spotify/quotaBlocks');
  save('key', Date.now() + HOUR_MS);
  expect(get('key')).toBe(HOUR_MS);
  vi.doUnmock('@/lib/auth/tokenDb');
  expect(getQuotaBlockMs('key')).toBe(0);
});
