import { describe, expect, it } from 'vitest';
import type { Track } from '@/lib/music-provider/types';
import { computeMovePlan, type MoveStep } from '@/lib/utils/reorderMoves';

function createTrack(position: number | undefined, overrides: Partial<Track> = {}): Track {
  return {
    id: `t${position}`,
    uri: `spotify:track:t${position}`,
    name: `Track ${position}`,
    artists: ['Test Artist'],
    durationMs: 180000,
    ...(position === undefined ? {} : { position }),
    ...overrides,
  };
}

/** Spotify semantics: `insert_before` refers to the playlist before the move. */
function applyMoves(length: number, moves: MoveStep[]): number[] {
  const result = Array.from({ length }, (_, i) => i);
  for (const { fromIndex, toIndex } of moves) {
    const [moved] = result.splice(fromIndex, 1);
    result.splice(toIndex > fromIndex ? toIndex - 1 : toIndex, 0, moved!);
  }
  return result;
}

function permutations(values: number[]): number[][] {
  if (values.length < 2) return [values];
  return values.flatMap((value, i) =>
    permutations([...values.slice(0, i), ...values.slice(i + 1)]).map((rest) => [value, ...rest])
  );
}

describe('computeMovePlan', () => {
  it('plans moves for tracks as loaded, without originalPosition', () => {
    expect(computeMovePlan([2, 1, 0].map((p) => createTrack(p)))?.totalMoves).toBe(2);
  });

  it('uses the current position, not a stale originalPosition', () => {
    const tracks = [createTrack(0, { originalPosition: 1 }), createTrack(1, { originalPosition: 0 })];

    expect(computeMovePlan(tracks)).toEqual({ moves: [], totalMoves: 0 });
  });

  it('needs no moves for an empty or already ordered playlist', () => {
    expect(computeMovePlan([])).toEqual({ moves: [], totalMoves: 0 });
    expect(computeMovePlan([0, 1, 2].map((p) => createTrack(p)))?.totalMoves).toBe(0);
  });

  it('moves the first track to the end like the Spotify docs example', () => {
    expect(computeMovePlan([1, 2, 0].map((p) => createTrack(p)))?.moves).toEqual([{ fromIndex: 0, toIndex: 3 }]);
  });

  it.each([2, 3, 4, 5, 6])('reaches every possible order of %i tracks', (length) => {
    for (const desired of permutations(Array.from({ length }, (_, i) => i))) {
      const plan = computeMovePlan(desired.map((p) => createTrack(p)));
      expect(applyMoves(length, plan!.moves)).toEqual(desired);
    }
  });

  it.each([
    ['missing', [0, undefined]],
    ['duplicate', [0, 0]],
    ['out of range', [0, 5]],
  ])('rejects %s positions', (_label, positions) => {
    expect(computeMovePlan(positions.map((p) => createTrack(p)))).toBeNull();
  });
});
