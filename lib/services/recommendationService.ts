import { z } from 'zod';
import { routeErrors } from '@/lib/errors';
import { getMusicProvider } from '@/lib/music-provider';
import { ProviderApiError, type MusicProviderId, type Track } from '@/lib/music-provider/types';
import {
  getPlaylistAppendixRecommendations,
  getSeedRecommendations,
  type RecommendationContext,
  getExcludedTrackIds,
  type Recommendation,
  type RecommendationResult,
} from '@/lib/recs/score';
import {
  getCachedArtistTracks,
  getCachedTracks,
  isUsableTrack,
  needsAlbumEnrichment,
} from '@/lib/recs/trackMetadata';

const seedSchema = z.object({
  seedTrackIds: z.array(z.string()).min(1).max(5),
  excludeTrackIds: z.array(z.string()).default([]),
  playlistId: z.string().optional(),
  topN: z.coerce.number().int().min(1).max(50).default(20),
  includeMetadata: z.boolean().default(true),
});

const appendixSchema = z.object({
  playlistId: z.string().min(1),
  trackIds: z.array(z.string()).min(1),
  topN: z.coerce.number().int().min(1).max(50).default(20),
  includeMetadata: z.boolean().default(true),
});

export function parseSeedRequest(payload: unknown) {
  const parsed = seedSchema.safeParse(payload);
  if (!parsed.success) {
    throw routeErrors.validation(parsed.error.issues[0]?.message ?? 'Invalid seed request payload');
  }
  return parsed.data;
}

export function parseAppendixRequest(payload: unknown) {
  const parsed = appendixSchema.safeParse(payload);
  if (!parsed.success) {
    throw routeErrors.validation(parsed.error.issues[0]?.message ?? 'Invalid appendix request payload');
  }
  return parsed.data;
}

const METADATA_WARNING = 'Some track details could not be loaded. Recommendations may be incomplete.';
const FALLBACK_WARNING = 'Some same-artist recommendations could not be loaded.';
const MAX_ARTISTS = 3;
const APPENDIX_TAIL_SIZE = 5;
const DEFAULT_TOP_N = 20;
/** Ranked graph candidates kept in reserve to backfill tracks whose metadata is unusable. */
const GRAPH_POOL_FACTOR = 4;
const MAX_GRAPH_POOL = 200;

function graphPoolSize(topN: number): number {
  return Math.min(topN * GRAPH_POOL_FACTOR, MAX_GRAPH_POOL);
}

function hasArtistId(track: Track | undefined): boolean {
  return Boolean(track?.artistObjects?.some(artist => artist.id));
}

/** Accept only requested, usable tracks; never replace an artist-identified row with a weaker one. */
function mergeFetchedTracks(
  tracks: Map<string, Track>,
  fetched: Track[],
  options: { requested: string[]; providerId: MusicProviderId; requireArtistIds: boolean },
): void {
  for (const track of fetched) {
    if (!track.id || !options.requested.includes(track.id) || !isUsableTrack(track, options.providerId)) continue;
    if (options.requireArtistIds && !hasArtistId(track) && tracks.has(track.id)) continue;
    tracks.set(track.id, track);
  }
}

type Phase = 'graph' | 'discovery';

type ResolveOptions = {
  phase: Phase;
  requireArtistIds?: boolean;
  /** Refresh cached rows that lack album display metadata (legacy captures). */
  enrichAlbums?: boolean;
};

async function completeRecommendations(
  graph: Recommendation[],
  seedIds: string[],
  context: RecommendationContext,
  includeMetadata: boolean,
  providerId: MusicProviderId,
): Promise<RecommendationResult> {
  const topN = context.topN ?? DEFAULT_TOP_N;
  const warnings = new Set<string>();
  const failures: unknown[] = [];
  const excluded = getExcludedTrackIds(context);
  const results: Recommendation[] = [];

  function recordFailure(error: unknown, warning: string, phase: Phase) {
    const isAuthError = error instanceof ProviderApiError && (error.status === 401 || error.status === 403);
    // Discovery is optional: a permission denial there must not hide usable graph rows.
    // Expired credentials (401) still reach the API's error mapping so the session can refresh.
    const isOptionalDenial = phase === 'discovery' && results.length > 0
      && error instanceof ProviderApiError && error.status === 403;
    if (isAuthError && !isOptionalDenial) {
      throw error;
    }
    console.warn('[recs] Optional recommendation lookup failed', { providerId, warning, error });
    failures.push(error);
    warnings.add(warning);
  }

  async function resolveTracks(ids: string[], options: ResolveOptions): Promise<Map<string, Track>> {
    const { phase, requireArtistIds = false, enrichAlbums = false } = options;
    const tracks = getCachedTracks(ids, providerId);
    const isComplete = (id: string) => tracks.has(id) && (!requireArtistIds || hasArtistId(tracks.get(id)));
    const missing = ids.filter(id => !isComplete(id));
    const stale = enrichAlbums
      ? ids.filter(id => isComplete(id) && needsAlbumEnrichment(tracks.get(id)!))
      : [];
    const toFetch = [...missing, ...stale];
    if (toFetch.length === 0) return tracks;
    try {
      const fetched = await getMusicProvider(providerId).getTracksByIds(toFetch);
      mergeFetchedTracks(tracks, fetched, { requested: toFetch, providerId, requireArtistIds });
      if (missing.some(id => !isComplete(id))) {
        warnings.add(METADATA_WARNING);
      }
    } catch (error) {
      if (missing.length === 0) {
        // Only album enrichment failed; the cached rows are still renderable.
        console.warn('[recs] Album enrichment failed; using cached metadata', { providerId, error });
      } else {
        recordFailure(error, METADATA_WARNING, phase);
      }
    }
    return tracks;
  }

  function nextGraphChunk(cursor: number): { chunk: Recommendation[]; cursor: number } {
    const needed = topN - results.length;
    const chunk: Recommendation[] = [];
    let next = cursor;
    while (next < graph.length && chunk.length < needed) {
      const rec = graph[next++]!;
      if (!excluded.has(rec.trackId)) chunk.push(rec);
    }
    return { chunk, cursor: next };
  }

  function pushGraph(rec: Recommendation, track: Track | undefined) {
    results.push({ ...rec, basis: 'graph', ...(track ? { track } : {}) });
    excluded.add(rec.trackId);
  }

  // Walk the ranked pool in rank order, backfilling candidates whose metadata is unusable.
  async function addGraphRecommendations(): Promise<void> {
    let cursor = 0;
    while (cursor < graph.length && results.length < topN) {
      const next = nextGraphChunk(cursor);
      cursor = next.cursor;
      if (!includeMetadata) {
        next.chunk.forEach(rec => pushGraph(rec, undefined));
        continue;
      }
      const failureCount = failures.length;
      const tracks = await resolveTracks(next.chunk.map(rec => rec.trackId), { phase: 'graph', enrichAlbums: true });
      for (const rec of next.chunk) {
        const track = tracks.get(rec.trackId);
        if (track && !excluded.has(rec.trackId)) pushGraph(rec, track);
      }
      // A failing provider will not recover mid-request; stop instead of retrying per chunk.
      if (failures.length > failureCount) break;
    }
  }

  async function fillSameArtistRecommendations(): Promise<void> {
    const seeds = await resolveTracks(seedIds, { phase: 'discovery', requireArtistIds: true });
    const artistIds = [...new Set(seedIds.flatMap(id =>
      seeds.get(id)?.artistObjects?.flatMap(artist => artist.id ? [artist.id] : []) ?? []
    ))].slice(0, MAX_ARTISTS);

    function addTracks(tracks: Track[], artistId: string) {
      for (const track of tracks) {
        if (results.length >= topN) break;
        if (!isUsableTrack(track, providerId) || !hasArtistId(track)) {
          warnings.add(METADATA_WARNING);
          continue;
        }
        if (!track.id || excluded.has(track.id)
          || !track.artistObjects?.some(artist => artist.id === artistId)) continue;
        results.push({
          trackId: track.id, score: 0, rank: 0, basis: 'same_artist',
          ...(includeMetadata ? { track } : {}),
        });
        excluded.add(track.id);
      }
    }

    // Exhaust the local cache before attempting any optional artist requests.
    for (const artistId of artistIds) {
      if (results.length >= topN) break;
      addTracks(getCachedArtistTracks(artistId, providerId, topN - results.length, excluded), artistId);
    }
    for (const artistId of artistIds) {
      if (results.length >= topN) break;
      try {
        addTracks(await getMusicProvider(providerId).getArtistTopTracks(artistId), artistId);
      } catch (error) {
        recordFailure(error, FALLBACK_WARNING, 'discovery');
      }
    }
  }

  await addGraphRecommendations();
  if (results.length < topN) {
    await fillSameArtistRecommendations();
  }

  if (results.length === 0 && failures.length) throw failures[0];
  return {
    recommendations: results.slice(0, topN).map((rec, index) => ({ ...rec, rank: index + 1 })),
    warnings: [...warnings],
  };
}

export async function getSeedRecs(
  payload: unknown,
  providerId: MusicProviderId = 'spotify'
): Promise<RecommendationResult> {
  const parsed = parseSeedRequest(payload);
  const context: RecommendationContext = {
    excludeTrackIds: new Set([...parsed.excludeTrackIds, ...parsed.seedTrackIds]),
    ...(parsed.playlistId ? { playlistId: parsed.playlistId } : {}),
    topN: parsed.topN,
  };

  return completeRecommendations(
    getSeedRecommendations(parsed.seedTrackIds, { ...context, topN: graphPoolSize(parsed.topN) }),
    parsed.seedTrackIds, context, parsed.includeMetadata, providerId,
  );
}

export async function getAppendixRecs(
  payload: unknown,
  providerId: MusicProviderId = 'spotify'
): Promise<RecommendationResult> {
  const parsed = parseAppendixRequest(payload);
  const context: RecommendationContext = {
    excludeTrackIds: new Set(parsed.trackIds),
    playlistId: parsed.playlistId,
    topN: parsed.topN,
  };

  return completeRecommendations(
    getPlaylistAppendixRecommendations(parsed.trackIds, { ...context, topN: graphPoolSize(parsed.topN) }),
    [...new Set(parsed.trackIds.slice(-APPENDIX_TAIL_SIZE).reverse())],
    context, parsed.includeMetadata, providerId,
  );
}