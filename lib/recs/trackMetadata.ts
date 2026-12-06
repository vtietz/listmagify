import { detectMusicProviderIdFromUri } from '@/lib/music-provider/providerId';
import { toProviderTrackId, toProviderTrackUri } from '@/lib/music-provider/trackCodec';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { getRecsDb } from '@/lib/recs/db';

type CachedTrack = {
  track_id: string;
  uri: string;
  name: string;
  artist: string | null;
  artist_ids: string | null;
  duration_ms: number | null;
  album_id: string | null;
  album_name?: string | null;
  album_release_date?: string | null;
  album_release_date_precision?: string | null;
  popularity: number | null;
};

const RELEASE_DATE_PRECISIONS = new Set(['year', 'month', 'day']);

function albumFromCache(row: CachedTrack): NonNullable<Track['album']> | null {
  if (!row.album_id && !row.album_name) return null;
  const precision = row.album_release_date_precision;
  return {
    id: row.album_id,
    ...(row.album_name ? { name: row.album_name } : {}),
    ...(row.album_release_date ? { releaseDate: row.album_release_date } : {}),
    ...(precision && RELEASE_DATE_PRECISIONS.has(precision)
      ? { releaseDatePrecision: precision as 'year' | 'month' | 'day' }
      : {}),
  };
}

/** Rows captured before album display metadata was stored know the album only by ID. */
export function needsAlbumEnrichment(track: Track): boolean {
  return Boolean(track.album?.id && !track.album.name);
}

/** Reject omitted, local, wrong-provider and otherwise unrenderable metadata. */
export function isUsableTrack(track: Track, providerId: MusicProviderId): boolean {
  return Boolean(track.id && track.name?.trim() && track.artists?.length
    && track.artists.every(name => name.trim())
    && detectMusicProviderIdFromUri(track.uri) === providerId
    && toProviderTrackId(providerId, track.uri) === track.id);
}

function fromCache(row: CachedTrack, providerId: MusicProviderId): Track | undefined {
  const artists = row.artist?.split(', ').filter(Boolean) ?? [];
  let artistIds: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.artist_ids ?? '[]');
    if (Array.isArray(parsed)
      && parsed.every((id): id is string => typeof id === 'string' && id.length > 0)) {
      artistIds = parsed;
    }
  } catch {
    // Legacy malformed identities must never become name-based artist matches.
  }
  const reliableIds = artistIds.length > 0 && artistIds.length === artists.length
    && new Set(artistIds).size === artistIds.length;
  const track: Track = {
    id: row.track_id,
    uri: row.uri,
    name: row.name,
    artists,
    durationMs: row.duration_ms ?? 0,
    album: albumFromCache(row),
    popularity: row.popularity,
    ...(reliableIds ? {
      artistObjects: artists.map((name, index) => ({ id: artistIds[index]!, name })),
    } : {}),
  };
  return isUsableTrack(track, providerId) ? track : undefined;
}

/** Read only: cache lookups never capture tracks, modify edges or migrate metadata. */
export function getCachedTracks(trackIds: string[], providerId: MusicProviderId): Map<string, Track> {
  const tracks = new Map<string, Track>();
  const ids = [...new Set(trackIds)];
  for (let offset = 0; offset < ids.length; offset += 200) {
    const batch = ids.slice(offset, offset + 200);
    const rows = getRecsDb().prepare(`
      SELECT * FROM tracks WHERE track_id IN (${batch.map(() => '?').join(',')})
    `).all(...batch) as CachedTrack[];
    for (const row of rows) {
      const track = fromCache(row, providerId);
      if (track) tracks.set(row.track_id, track);
    }
  }
  return tracks;
}

/** Exact stored artist IDs only; bound both SQL output and provider scope. */
export function getCachedArtistTracks(
  artistId: string,
  providerId: MusicProviderId,
  limit: number,
  excludedIds: ReadonlySet<string>,
): Track[] {
  if (limit <= 0) return [];
  const prefix = toProviderTrackUri(providerId, '');
  const tracks: Track[] = [];
  const rows = getRecsDb().prepare(`
    SELECT tracks.* FROM tracks
    WHERE substr(uri, 1, length(?)) = ?
      AND track_id NOT IN (SELECT value FROM json_each(?))
      AND EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(artist_ids) THEN artist_ids ELSE '[]' END)
        WHERE value = ?
      )
    ORDER BY COALESCE(popularity, 0) DESC, track_id
    LIMIT 200
  `).iterate(prefix, prefix, JSON.stringify([...excludedIds]), artistId) as Iterable<CachedTrack>;
  for (const row of rows) {
    if (excludedIds.has(row.track_id)) continue;
    const track = fromCache(row, providerId);
    if (!track?.artistObjects?.some(artist => artist.id === artistId)) continue;
    tracks.push(track);
    if (tracks.length >= limit) break;
  }
  return tracks;
}
