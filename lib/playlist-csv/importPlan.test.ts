import { describe, expect, it } from 'vitest';
import type { Track } from '@/lib/music-provider/types';
import { planImport, selectImportableRows } from './importPlan';

const uri = (id: string) => `spotify:track:${id}`;
const row = (id: string, isrc: string | null = null, title = id) => ({ uri: uri(id), title, artists: ['X'], isrc });
const track = (id: string, isrc: string | null = null): Track => ({
  id, uri: uri(id), name: id, artists: ['X'], durationMs: 1, isrc,
});

describe('planImport', () => {
  it('adds only tracks missing by URI and ISRC, once each', () => {
    const plan = planImport('add-missing', [row('a'), row('b', 'us1'), row('c'), row('c'), row('d', null, 'A')], [track('a'), track('z', 'US1')]);
    expect(plan).toEqual({ trackUris: [uri('c'), uri('d')], added: 2, removed: 0, alreadyPresent: 3, similar: 1 });
  });

  it('appends everything', () => {
    expect(planImport('append-all', [row('a'), row('a')], [track('a')]).trackUris).toEqual([uri('a'), uri('a')]);
  });

  it('counts overwrite changes with duplicates', () => {
    const plan = planImport('overwrite', [row('b'), row('a'), row('c')], [track('a'), track('a'), track('b')]);
    expect(plan).toMatchObject({ trackUris: [uri('b'), uri('a'), uri('c')], added: 1, removed: 1, alreadyPresent: 2 });
  });
});

describe('selectImportableRows', () => {
  it('separates rows that cannot be added', () => {
    const local = { ...row('x'), uri: 'spotify:local:a:b:c:1' };
    expect(selectImportableRows([row('a'), local], 'spotify')).toEqual({ rows: [row('a')], unusable: [local] });
  });

  it('rejects files of another provider and files without tracks', () => {
    expect(() => selectImportableRows([row('a')], 'tidal')).toThrow(/not supported/);
    expect(() => selectImportableRows([{ ...row('a'), uri: '' }], 'spotify')).toThrow(/no tracks/);
  });
});
