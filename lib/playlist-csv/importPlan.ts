/** Works out what importing a CSV would do to a playlist, before anything is written. */

import { getProviderDisplayName } from '@/lib/music-provider/providerLabels';
import { isReAddableUri } from '@/lib/music-provider/playlistEntries';
import { detectMusicProviderIdFromUri } from '@/lib/music-provider/providerId';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { normalizeArtists, normalizeText } from '@/lib/resolver/normalize';
import type { PlaylistCsvRow } from './playlistCsv';

export type ImportMode = 'add-missing' | 'append-all' | 'overwrite';

export interface ImportPlan {
  /** URIs to append, or the whole new playlist when overwriting */
  trackUris: string[];
  added: number;
  removed: number;
  /** Rows left out because the track is already there, or was added by a failed attempt */
  alreadyPresent: number;
  /** Added tracks that share title and artists with another version in the playlist */
  similar: number;
}

/** Throws with a message for the user if the file belongs to another provider. */
export function selectImportableRows(
  rows: readonly PlaylistCsvRow[],
  providerId: MusicProviderId
): { rows: PlaylistCsvRow[]; unusable: PlaylistCsvRow[] } {
  const otherProvider = rows
    .map((row) => detectMusicProviderIdFromUri(row.uri))
    .find((detected) => detected !== null && detected !== providerId);
  if (otherProvider) {
    throw new Error(
      `This file contains ${getProviderDisplayName(otherProvider)} tracks. ` +
      `Importing them into a ${getProviderDisplayName(providerId)} playlist is not supported.`
    );
  }

  const isImportable = (row: PlaylistCsvRow) => isReAddableUri(row.uri, providerId) && /:[\w-]+$/.test(row.uri);
  const importable = rows.filter(isImportable);
  if (importable.length === 0) {
    throw new Error('This file contains no tracks that can be imported.');
  }
  return { rows: importable, unusable: rows.filter((row) => !isImportable(row)) };
}

function similarityKey(title: string, artists: string[]): string | null {
  const normalizedTitle = normalizeText(title);
  return normalizedTitle ? `${normalizedTitle}|${normalizeArtists(artists)}` : null;
}

function countSimilar(rows: readonly PlaylistCsvRow[], tracks: readonly Track[]): number {
  const existingKeys = new Set(tracks.map((track) => similarityKey(track.name, track.artists)));
  return rows.filter((row) => {
    const key = similarityKey(row.title, row.artists);
    return key !== null && existingKeys.has(key);
  }).length;
}

function selectMissing(rows: readonly PlaylistCsvRow[], tracks: readonly Track[]): PlaylistCsvRow[] {
  const uris = new Set(tracks.map((track) => track.uri));
  const isrcs = new Set(tracks.flatMap((track) => track.isrc?.toUpperCase() ?? []));

  return rows.filter((row) => {
    const isrc = row.isrc?.toUpperCase();
    if (uris.has(row.uri) || (isrc && isrcs.has(isrc))) return false;
    uris.add(row.uri);
    if (isrc) isrcs.add(isrc);
    return true;
  });
}

function countKept(currentUris: readonly string[], newUris: readonly string[]): number {
  const available = new Map<string, number>();
  currentUris.forEach((uri) => available.set(uri, (available.get(uri) ?? 0) + 1));
  return newUris.filter((uri) => {
    const count = available.get(uri) ?? 0;
    available.set(uri, count - 1);
    return count > 0;
  }).length;
}

/** Rows a failed attempt did not get to, judging by what the playlist gained since. */
function selectNotYetAppended(
  rows: readonly PlaylistCsvRow[],
  tracks: readonly Track[],
  urisBeforeAppend: readonly string[]
): PlaylistCsvRow[] {
  const gained = new Map<string, number>();
  tracks.forEach(({ uri }) => gained.set(uri, (gained.get(uri) ?? 0) + 1));
  urisBeforeAppend.forEach((uri) => gained.set(uri, (gained.get(uri) ?? 0) - 1));
  return rows.filter(({ uri }) => {
    const count = gained.get(uri) ?? 0;
    if (count > 0) gained.set(uri, count - 1);
    return count <= 0;
  });
}

/** @param urisBeforeAppend - the playlist before an earlier, failed attempt to append these rows */
export function planImport(
  mode: ImportMode,
  rows: readonly PlaylistCsvRow[],
  tracks: readonly Track[],
  urisBeforeAppend: readonly string[] = tracks.map((track) => track.uri)
): ImportPlan {
  if (mode === 'overwrite') {
    const trackUris = rows.map((row) => row.uri);
    const kept = countKept(tracks.map((track) => track.uri), trackUris);
    return { trackUris, added: rows.length - kept, removed: tracks.length - kept, alreadyPresent: kept, similar: 0 };
  }

  const toAdd = mode === 'add-missing'
    ? selectMissing(rows, tracks)
    : selectNotYetAppended(rows, tracks, urisBeforeAppend);
  return {
    trackUris: toAdd.map((row) => row.uri),
    added: toAdd.length,
    removed: 0,
    alreadyPresent: rows.length - toAdd.length,
    similar: mode === 'add-missing' ? countSimilar(toAdd, tracks) : 0,
  };
}
