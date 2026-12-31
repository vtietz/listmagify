import { describe, expect, it } from 'vitest';
import type { Track } from '@/lib/music-provider/types';
import { buildPlaylistCsv, decodeCsv, parsePlaylistCsv, toCsvFileName } from './playlistCsv';

const track = (overrides: Partial<Track> = {}): Track => ({
  id: 'a', uri: 'spotify:track:a', name: 'Song', artists: ['Artist'], durationMs: 1000, isrc: 'DE123', ...overrides,
});

describe('playlist CSV', () => {
  it('reads back what it writes', () => {
    const csv = buildPlaylistCsv([
      track({ name: 'Say "Hi", you;\nthere', artists: ['Björk', 'B'] }),
      track({ uri: 'spotify:track:b', name: '=SUM(A1)', isrc: null }),
    ], 'spotify');

    expect(csv.startsWith('\uFEFFposition,')).toBe(true);
    expect(csv).toContain("'=SUM(A1)");
    expect(parsePlaylistCsv(csv)).toEqual([
      { uri: 'spotify:track:a', title: 'Say "Hi", you;\nthere', artists: ['Björk', 'B'], isrc: 'DE123' },
      { uri: 'spotify:track:b', title: '=SUM(A1)', artists: ['Artist'], isrc: null },
    ]);
  });

  it('reads semicolon files with reordered columns and blank lines', () => {
    const rows = parsePlaylistCsv('URI;Artists;title\r\nspotify:track:a;"A; B";One, two\r\n;;\r\n');
    expect(rows).toEqual([{ uri: 'spotify:track:a', title: 'One, two', artists: ['A', 'B'], isrc: null }]);
  });

  it.each([['title\nx', /no "uri" column/], ['', /no "uri" column/], ['uri\n', /no tracks/]])(
    'rejects %j', (text, message) => {
      expect(() => parsePlaylistCsv(text)).toThrow(message);
    });

  it('decodes UTF-8 and Windows-1252', () => {
    expect(decodeCsv(new Uint8Array([0xc3, 0xbc]).buffer)).toBe('ü');
    expect(decodeCsv(new Uint8Array([0xfc]).buffer)).toBe('ü');
  });

  it('builds a safe file name', () => {
    expect(toCsvFileName('AC/DC: "Best"', new Date('2026-01-02T00:00:00Z'))).toBe('AC DC Best 2026-01-02.csv');
    expect(toCsvFileName('', new Date('2026-01-02T00:00:00Z'))).toBe('playlist 2026-01-02.csv');
  });
});
