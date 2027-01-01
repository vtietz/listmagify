import { beforeEach, expect, it, vi } from 'vitest';
import type { MusicProvider } from '@/lib/music-provider/types';
import { RateLimitError } from '@/lib/spotify/rateLimit';
import { applySide } from '@/lib/sync/applySide';
import type { SyncDiffItem } from '@/lib/sync/types';

vi.mock('@/lib/resolver/canonicalResolver', () => ({
  getCanonicalTrackMetadata: () => ({ titleNorm: 'title', artistNorm: 'artist', isrc: null, durationSec: 100 }),
  toProviderTrack: () => null,
  upsertProviderMap: vi.fn(),
}));

const HOUR_MS = 3_600_000;
const quotaError = () => new RateLimitError(HOUR_MS, '/x', { isQuotaExceeded: true });

function item(action: 'add' | 'remove', overrides: Partial<SyncDiffItem> = {}): SyncDiffItem {
  return {
    canonicalTrackId: 'c1', action, targetProvider: 'spotify', title: 'T', artists: ['A'], durationMs: 1, confidence: 1,
    ...overrides,
  };
}

const resolvedAdd = item('add', { resolvedTargetTrackId: 't1', materializeStatus: 'resolved' });
const provider = {
  addTracks: vi.fn(),
  removePlaylistTracks: vi.fn(),
  getPlaylistTrackUris: vi.fn(),
  searchTracks: vi.fn(),
  saveTracks: vi.fn(),
  containsTracks: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  provider.getPlaylistTrackUris.mockResolvedValue([]);
  provider.containsTracks.mockResolvedValue([false]);
});

it.each([
  ['adding tracks', 'addTracks', 'pl', resolvedAdd],
  ['removing tracks', 'removePlaylistTracks', 'pl', item('remove', { providerTrackId: 't1' })],
  ['liking tracks', 'saveTracks', 'liked', resolvedAdd],
  ['searching tracks', 'searchTracks', 'pl', item('add')],
] as const)('reports when the quota used up by %s resets', async (_work, method, playlistId, work) => {
  provider[method].mockRejectedValue(quotaError());

  const result = await applySide([work], 'spotify', playlistId, undefined, provider as unknown as MusicProvider);

  expect(result.errors).toHaveLength(1);
  expect(result.quotaResetAt).toBeGreaterThan(Date.now() + HOUR_MS - 10_000);
});

it.each([
  ['a playlist', 'getPlaylistTrackUris', 'pl'],
  ['liked songs', 'containsTracks', 'liked'],
] as const)('adds nothing to %s while it cannot tell which tracks are already there', async (_target, method, playlistId) => {
  provider[method].mockRejectedValue(quotaError());

  const result = await applySide([resolvedAdd], 'spotify', playlistId, undefined, provider as unknown as MusicProvider);

  expect(provider.addTracks).not.toHaveBeenCalled();
  expect(provider.saveTracks).not.toHaveBeenCalled();
  expect(result).toMatchObject({ added: 0, errors: [expect.stringContaining('Tracks not added (1)')] });
  expect(result.quotaResetAt).toBeDefined();
});

it('reports no reset for other errors', async () => {
  provider.addTracks.mockRejectedValue(new Error('broken'));

  const result = await applySide([resolvedAdd], 'spotify', 'pl', undefined, provider as unknown as MusicProvider);

  expect(result.errors).toHaveLength(1);
  expect(result).not.toHaveProperty('quotaResetAt');
});
