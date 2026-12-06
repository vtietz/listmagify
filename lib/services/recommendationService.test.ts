import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { ProviderApiError } from '@/lib/music-provider/types';
import { toProviderTrackUri } from '@/lib/music-provider/trackCodec';

const mocks = vi.hoisted(() => ({
  db: undefined as Database.Database | undefined,
  getTracksByIds: vi.fn<(ids: string[]) => Promise<Track[]>>(),
  getArtistTopTracks: vi.fn<(id: string) => Promise<Track[]>>(),
  adjacency: vi.fn(),
}));

vi.mock('@/lib/recs/db', () => ({
  getRecsDb: () => mocks.db,
  unixNow: () => 1,
  withTransaction: <T,>(fn: (db: Database.Database) => T) => fn(mocks.db!),
}));
vi.mock('@/lib/music-provider', () => ({
  getMusicProvider: () => ({
    getTracksByIds: mocks.getTracksByIds,
    getArtistTopTracks: mocks.getArtistTopTracks,
  }),
}));
vi.mock('@/lib/recs/edges', () => ({
  getAdjacencyEdgesFrom: mocks.adjacency,
  getCooccurrenceNeighbors: () => [],
}));
vi.mock('@/lib/resolver/canonicalResolver', () => ({ fromProviderTrack: vi.fn() }));

import { getAppendixRecs, getSeedRecs } from '@/lib/services/recommendationService';
import { captureSnapshot } from '@/lib/recs/capture';
import { dismissRecommendation } from '@/lib/recs/score';

function track(id: string, artistId = 'artist', provider: MusicProviderId = 'spotify'): Track {
  return {
    id, uri: toProviderTrackUri(provider, id), name: `Track ${id}`,
    artists: ['Artist'], artistObjects: [{ id: artistId, name: 'Artist' }],
    durationMs: 180000,
    album: { id: 'album', name: 'Album', releaseDate: '2020-05-01', releaseDatePrecision: 'day' },
  };
}

function cache(...tracks: Track[]) {
  captureSnapshot({ playlistId: 'capture', provider: 'spotify', tracks });
}

describe('recommendation graph and same-artist completion', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.db = new Database(':memory:');
    mocks.db.exec(`
      CREATE TABLE tracks (
        track_id TEXT PRIMARY KEY, uri TEXT, name TEXT, artist TEXT, artist_ids TEXT,
        album_id TEXT, album_name TEXT, album_release_date TEXT, album_release_date_precision TEXT,
        popularity INTEGER, duration_ms INTEGER, updated_at INTEGER
      );
      CREATE TABLE dismissed_recommendations (
        context_id TEXT, track_id TEXT, dismissed_at INTEGER,
        PRIMARY KEY(context_id, track_id)
      );
    `);
    mocks.adjacency.mockReturnValue([]);
    mocks.getTracksByIds.mockResolvedValue([]);
    mocks.getArtistTopTracks.mockResolvedValue([]);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    mocks.db?.close();
    vi.restoreAllMocks();
  });

  it('keeps graph scores/ranking ahead of artist fill, using only cached metadata', async () => {
    cache(track('seed'), track('strong', 'other'), track('weak', 'other'), track('fill'));
    mocks.adjacency.mockReturnValue([
      { toTrackId: 'weak', weight: 1 }, { toTrackId: 'strong', weight: 2 },
    ]);

    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 3 });
    expect(result.warnings).toEqual([]);
    expect(result.recommendations.map(rec => [rec.trackId, rec.basis, rec.rank])).toEqual([
      ['strong', 'graph', 1], ['weak', 'graph', 2], ['fill', 'same_artist', 3],
    ]);
    expect(result.recommendations[0]!.score).toBeGreaterThan(result.recommendations[1]!.score);
    expect(result.recommendations[1]!.score).toBeGreaterThan(0);
    expect(result.recommendations[2]!.score).toBe(0);
    expect(result.recommendations.every(rec => rec.track?.name)).toBe(true);
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
    expect(mocks.getArtistTopTracks).not.toHaveBeenCalled();
  });

  it('works without graph edges for a captured seed and falls back to artist top tracks', async () => {
    cache(track('seed'));
    mocks.getArtistTopTracks.mockResolvedValue([track('seed'), track('new'), track('new')]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 2 });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['new']);
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
    expect(mocks.getArtistTopTracks).toHaveBeenCalledExactlyOnceWith('artist');
  });

  it('applies exclusions before bounding cached same-artist discovery', async () => {
    const excluded = Array.from({ length: 210 }, (_, index) => ({
      ...track(`excluded-${index}`), popularity: 100,
    }));
    cache(track('seed'), ...excluded, track('fill'));
    const result = await getSeedRecs({
      seedTrackIds: ['seed'], excludeTrackIds: excluded.map(item => item.id!), topN: 1,
    });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['fill']);
    expect(mocks.getArtistTopTracks).not.toHaveBeenCalled();
  });

  it('hydrates an uncaptured seed, but accepts only exact artist identity and provider', async () => {
    mocks.getTracksByIds.mockResolvedValue([track('seed')]);
    mocks.getArtistTopTracks.mockResolvedValue([
      track('same-name', 'different-id'), track('foreign', 'artist', 'tidal'), track('valid'),
    ]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'] });
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['seed']);
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['valid']);
  });

  it('scopes cache reads and artist matches by provider, never by display name', async () => {
    cache(track('seed', 'artist', 'tidal'), track('foreign'), track('wrong', 'other', 'tidal'));
    mocks.getArtistTopTracks.mockResolvedValue([track('valid', 'artist', 'tidal')]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 }, 'tidal');
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['valid']);
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
  });

  it('re-hydrates a colliding cached seed ID from the wrong provider', async () => {
    cache(track('seed'));
    mocks.getTracksByIds.mockResolvedValue([track('seed', 'tidal-artist', 'tidal')]);
    mocks.getArtistTopTracks.mockResolvedValue([track('new', 'tidal-artist', 'tidal')]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'] }, 'tidal');
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['new']);
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['seed']);
  });

  it('applies seed, explicit, context and global exclusions to graph and fallback with dedup', async () => {
    cache(track('seed'));
    dismissRecommendation('global');
    dismissRecommendation('context', 'playlist');
    mocks.adjacency.mockReturnValue([
      { toTrackId: 'global', weight: 10 }, { toTrackId: 'context', weight: 9 },
      { toTrackId: 'explicit', weight: 8 }, { toTrackId: 'seed', weight: 7 },
      { toTrackId: 'graph', weight: 6 },
    ]);
    mocks.getArtistTopTracks.mockResolvedValue(
      ['seed', 'explicit', 'global', 'context', 'graph', 'fill', 'fill'].map(id => track(id)),
    );
    const result = await getSeedRecs({
      seedTrackIds: ['seed'], playlistId: 'playlist', excludeTrackIds: ['explicit'],
      includeMetadata: false, topN: 3,
    });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['graph', 'fill']);
    expect(result.recommendations.every(rec => rec.track === undefined)).toBe(true);

    mocks.adjacency.mockReturnValue([{ toTrackId: 'global', weight: 1 }]);
    const noContext = await getSeedRecs({ seedTrackIds: ['seed'], includeMetadata: false });
    expect(noContext.recommendations.some(rec => rec.trackId === 'global')).toBe(false);
  });

  it('bounds seed artist calls and appendix hydration to a deterministic tail sample', async () => {
    const seeds = Array.from({ length: 5 }, (_, i) => track(`s${i}`, `a${i}`));
    mocks.getTracksByIds.mockResolvedValue(seeds);
    await getSeedRecs({ seedTrackIds: seeds.map(seed => seed.id) });
    expect(mocks.getArtistTopTracks.mock.calls.map(([id]) => id)).toEqual(['a0', 'a1', 'a2']);

    mocks.getTracksByIds.mockClear();
    mocks.getArtistTopTracks.mockClear();
    const ids = Array.from({ length: 10000 }, (_, i) => `s${i}`);
    mocks.getTracksByIds.mockImplementation(async requested =>
      requested.map(id => track(id, `artist-${id}`)));
    await getAppendixRecs({ playlistId: 'playlist', trackIds: ids });
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(
      ['s9999', 's9998', 's9997', 's9996', 's9995'],
    );
    expect(mocks.getArtistTopTracks.mock.calls.map(([id]) => id)).toEqual([
      'artist-s9999', 'artist-s9998', 'artist-s9997',
    ]);
  });

  it('returns usable graph recommendations and a safe visible warning after fallback failure', async () => {
    cache(track('seed'), track('graph', 'other'));
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    mocks.getArtistTopTracks.mockRejectedValue(new Error('private provider details'));
    const result = await getSeedRecs({ seedTrackIds: ['seed'] });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['graph']);
    expect(result.warnings).toEqual(['Some same-artist recommendations could not be loaded.']);
    expect(console.warn).toHaveBeenCalled();
  });

  it('preserves the original error when provider failure leaves no usable results', async () => {
    const error = new Error('original');
    mocks.getTracksByIds.mockRejectedValue(error);
    await expect(getSeedRecs({ seedTrackIds: ['uncaptured'] })).rejects.toBe(error);
    cache(track('seed'));
    mocks.getArtistTopTracks.mockRejectedValue(error);
    await expect(getSeedRecs({ seedTrackIds: ['seed'] })).rejects.toBe(error);
  });

  it('preserves authentication errors even when cached graph recommendations remain', async () => {
    cache(track('seed'), track('graph', 'other'));
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    const error = new ProviderApiError('expired', 401, 'spotify');
    mocks.getArtistTopTracks.mockRejectedValue(error);
    await expect(getSeedRecs({ seedTrackIds: ['seed'] })).rejects.toBe(error);
  });

  it('returns graph recommendations with a warning when discovery is denied (403)', async () => {
    cache(track('seed'), track('graph', 'other'));
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    mocks.getArtistTopTracks.mockRejectedValue(new ProviderApiError('forbidden', 403, 'spotify'));
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 2 });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['graph']);
    expect(result.warnings).toEqual(['Some same-artist recommendations could not be loaded.']);
  });

  it('still surfaces a discovery 403 when nothing usable remains', async () => {
    cache(track('seed'));
    const error = new ProviderApiError('forbidden', 403, 'spotify');
    mocks.getArtistTopTracks.mockRejectedValue(error);
    await expect(getSeedRecs({ seedTrackIds: ['seed'] })).rejects.toBe(error);
  });

  it('backfills unusable top graph candidates from the ranked pool before discovery', async () => {
    cache(track('seed'), track('second', 'other'), track('third', 'other'), track('fill'));
    mocks.adjacency.mockReturnValue([
      { toTrackId: 'gone', weight: 3 }, { toTrackId: 'second', weight: 2 }, { toTrackId: 'third', weight: 1 },
    ]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 2 });
    expect(result.recommendations.map(rec => [rec.trackId, rec.basis, rec.rank])).toEqual([
      ['second', 'graph', 1], ['third', 'graph', 2],
    ]);
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['gone']);
    expect(mocks.getArtistTopTracks).not.toHaveBeenCalled();
  });

  it('serves album display metadata from the cache without provider calls', async () => {
    cache(track('seed'), track('graph', 'other'));
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 });
    expect(result.recommendations[0]?.track?.album).toEqual({
      id: 'album', name: 'Album', releaseDate: '2020-05-01', releaseDatePrecision: 'day',
    });
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
  });

  it('enriches legacy cached graph rows that only know the album ID', async () => {
    const legacy = { ...track('graph', 'other'), album: { id: 'album' } };
    cache(track('seed'), legacy);
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    mocks.getTracksByIds.mockResolvedValue([track('graph', 'other')]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 });
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['graph']);
    expect(result.recommendations[0]?.track?.album?.name).toBe('Album');
    expect(result.warnings).toEqual([]);
  });

  it('keeps legacy cached graph rows when album enrichment fails', async () => {
    const legacy = { ...track('graph', 'other'), album: { id: 'album' } };
    cache(track('seed'), legacy);
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    mocks.getTracksByIds.mockRejectedValue(new ProviderApiError('expired', 401, 'spotify'));
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['graph']);
    expect(result.recommendations[0]?.track?.album).toEqual({ id: 'album' });
    expect(result.warnings).toEqual([]);
  });

  it('drops silently omitted graph metadata, warns, and can fill the gap with cached artist tracks', async () => {
    cache(track('seed'), track('fill'));
    mocks.adjacency.mockReturnValue([{ toTrackId: 'missing', weight: 1 }]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 });
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['fill']);
    expect(result.warnings).toEqual([
      'Some track details could not be loaded. Recommendations may be incomplete.',
    ]);
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['missing']);
  });

  it('keeps cached graph metadata usable when enrichment of other graph tracks fails', async () => {
    cache(track('seed'), track('cached', 'other'));
    mocks.adjacency.mockReturnValue([
      { toTrackId: 'missing', weight: 2 }, { toTrackId: 'cached', weight: 1 },
    ]);
    mocks.getTracksByIds.mockRejectedValue(new Error('metadata unavailable'));
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 2 });
    expect(result.recommendations.map(rec => [rec.trackId, rec.rank])).toEqual([['cached', 1]]);
    expect(result.warnings).toEqual([
      'Some track details could not be loaded. Recommendations may be incomplete.',
    ]);
  });

  it('does not expose raw graph IDs when providers silently omit all requested metadata', async () => {
    mocks.adjacency.mockReturnValue([{ toTrackId: 'missing', weight: 1 }]);
    const result = await getSeedRecs({ seedTrackIds: ['uncaptured'], topN: 1 });
    expect(result.recommendations).toEqual([]);
    expect(result.warnings).toHaveLength(1);
  });

  it.each([
    { ...track('blank'), name: '' },
    { ...track('unidentified'), artistObjects: [] },
  ])('warns instead of reporting genuine emptiness for unusable artist track $id', async (unusable) => {
    cache(track('seed'));
    mocks.getArtistTopTracks.mockResolvedValue([unusable]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'] });
    expect(result.recommendations).toEqual([]);
    expect(result.warnings).toEqual([
      'Some track details could not be loaded. Recommendations may be incomplete.',
    ]);
  });

  it('keeps full metadata-free graph requests free of provider calls or hydration', async () => {
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    const result = await getSeedRecs({
      seedTrackIds: ['uncaptured'], includeMetadata: false, topN: 1,
    });
    expect(result.recommendations).toEqual([
      expect.objectContaining({ trackId: 'graph', basis: 'graph', rank: 1 }),
    ]);
    expect(result.recommendations[0]!.track).toBeUndefined();
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
    expect(mocks.getArtistTopTracks).not.toHaveBeenCalled();
  });

  it('hydrates only seeds for discovery in an undersized metadata-free request', async () => {
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    mocks.getTracksByIds.mockResolvedValue([track('seed')]);
    mocks.getArtistTopTracks.mockResolvedValue([track('fill')]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 2, includeMetadata: false });
    expect(mocks.getTracksByIds).toHaveBeenCalledExactlyOnceWith(['seed']);
    expect(result.recommendations.map(rec => rec.trackId)).toEqual(['graph', 'fill']);
    expect(result.recommendations.every(rec => rec.track === undefined)).toBe(true);
  });

  it('captures name-only artists for rendering without inventing identities', async () => {
    const nameOnly = track('graph');
    delete nameOnly.artistObjects;
    cache(nameOnly);
    mocks.adjacency.mockReturnValue([{ toTrackId: 'graph', weight: 1 }]);
    const result = await getSeedRecs({ seedTrackIds: ['seed'], topN: 1 });
    expect(result.recommendations[0]?.track?.artists).toEqual(['Artist']);
    expect(result.recommendations[0]?.track?.artistObjects).toBeUndefined();
    expect(mocks.getTracksByIds).not.toHaveBeenCalled();
  });
});
