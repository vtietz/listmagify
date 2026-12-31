/** The CSV format playlists are exported to and imported from. */

import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { parseCsv, toCsvLine } from './csv';

const COLUMNS = ['position', 'title', 'artists', 'album', 'duration_ms', 'isrc', 'provider', 'uri', 'added_at'] as const;
const ARTIST_SEPARATOR = '; ';

export const MAX_IMPORT_ROWS = 10_000;

export interface PlaylistCsvRow {
  uri: string;
  title: string;
  artists: string[];
  isrc: string | null;
}

/** Spreadsheets would run text starting with these characters as a formula. */
function escapeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function unescapeFormula(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** @param tracks - every playlist track, in playlist order */
export function buildPlaylistCsv(tracks: readonly Track[], providerId: MusicProviderId): string {
  const lines = tracks.map((track, index) => toCsvLine([
    String(index + 1),
    escapeFormula(track.name),
    escapeFormula(track.artists.join(ARTIST_SEPARATOR)),
    escapeFormula(track.album?.name ?? ''),
    String(track.durationMs),
    track.isrc ?? '',
    providerId,
    track.uri,
    track.addedAt ?? '',
  ]));

  // The BOM makes Excel read the file as UTF-8.
  return `\uFEFF${[COLUMNS.join(','), ...lines].join('\r\n')}\r\n`;
}

/** Reads the rows in file order. Throws with a message for the user if the file is unusable. */
export function parsePlaylistCsv(text: string): PlaylistCsvRow[] {
  const [header = [], ...lines] = parseCsv(text);
  const columnIndex = new Map(header.map((name, index) => [name.trim().toLowerCase(), index]));
  if (!columnIndex.has('uri')) {
    throw new Error('This file has no "uri" column. Use a CSV exported from Listmagify.');
  }
  if (lines.length === 0) {
    throw new Error('This file contains no tracks.');
  }
  if (lines.length > MAX_IMPORT_ROWS) {
    throw new Error(`This file has ${lines.length} rows. The maximum is ${MAX_IMPORT_ROWS}.`);
  }

  return lines.map((cells) => {
    const cell = (name: (typeof COLUMNS)[number]) => (cells[columnIndex.get(name) ?? -1] ?? '').trim();
    return {
      uri: cell('uri'),
      title: unescapeFormula(cell('title')),
      artists: unescapeFormula(cell('artists')).split(ARTIST_SEPARATOR.trim()).map((name) => name.trim()).filter(Boolean),
      isrc: cell('isrc') || null,
    };
  });
}

/** Excel may save as Windows-1252 instead of UTF-8. */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function toCsvFileName(playlistName: string, now: Date = new Date()): string {
  const name = playlistName.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'playlist';
  return `${name} ${now.toISOString().slice(0, 10)}.csv`;
}
