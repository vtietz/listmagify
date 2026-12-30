/**
 * Move-based playlist reordering. Moving entries in place keeps their "added at"
 * dates, unlike replacing the whole playlist.
 */

import { longestIncreasingSubsequence } from '@/lib/utils/longestIncreasingSubsequence';

export interface ReorderMove {
  /** Index of the entry to move, in the playlist before this move */
  fromIndex: number;
  /** Insert before this index, in the playlist before this move (insert_before semantics) */
  toIndex: number;
}

/**
 * Desired order as indices into the current entries. Entries are placed by the
 * rank of their key; the sort is stable, so duplicates stay together and entries
 * without a rank keep their relative order at the end.
 */
export function buildReorderedIndices(
  currentKeys: ReadonlyArray<string | undefined>,
  desiredKeyOrder: readonly string[],
): number[] {
  const rank = new Map<string, number>();
  desiredKeyOrder.forEach((key, index) => {
    if (!rank.has(key)) rank.set(key, index);
  });

  const unranked = Number.MAX_SAFE_INTEGER;
  return currentKeys
    .map((key, index) => ({ index, rank: (key !== undefined ? rank.get(key) : undefined) ?? unranked }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.index);
}

/** Whether applying `desiredKeyOrder` would leave the current entries where they are. */
export function isInDesiredOrder(
  currentKeys: ReadonlyArray<string | undefined>,
  desiredKeyOrder: readonly string[],
): boolean {
  return buildReorderedIndices(currentKeys, desiredKeyOrder).every((entry, position) => entry === position);
}

/**
 * The fewest single-entry moves that turn the current order into `desiredOrder`
 * (a permutation of current indices). Entries on a longest already-ordered run
 * stay put; every other entry is moved right behind its desired predecessor.
 */
export function planReorderMoves(desiredOrder: readonly number[]): ReorderMove[] {
  // Desired position of each current entry, in current order.
  const desiredPosition = new Array<number>(desiredOrder.length);
  desiredOrder.forEach((currentIndex, position) => {
    desiredPosition[currentIndex] = position;
  });
  const stayingCurrentIndices = longestIncreasingSubsequence(desiredPosition);

  const working = desiredOrder.map((_, index) => index);
  const moves: ReorderMove[] = [];

  desiredOrder.forEach((entry, position) => {
    if (stayingCurrentIndices.has(entry)) return;

    const fromIndex = working.indexOf(entry);
    const toIndex = position === 0 ? 0 : working.indexOf(desiredOrder[position - 1]!) + 1;
    if (toIndex === fromIndex || toIndex === fromIndex + 1) return;

    moves.push({ fromIndex, toIndex });
    working.splice(fromIndex, 1);
    working.splice(toIndex > fromIndex ? toIndex - 1 : toIndex, 0, entry);
  });

  return moves;
}

/**
 * Moves that gather the entries at `positions` in front of `targetIndex` (an index
 * in the current playlist), keeping their relative order. Entries already in place
 * are skipped.
 */
export function planMovesToTarget(positions: readonly number[], targetIndex: number): ReorderMove[] {
  // Nearest entry first on both sides, so pending source indices never shift.
  const above = positions.filter((position) => position < targetIndex).sort((a, b) => b - a);
  const below = positions.filter((position) => position >= targetIndex).sort((a, b) => a - b);

  return [
    ...above.map((fromIndex, offset) => ({ fromIndex, toIndex: targetIndex - offset })),
    ...below.map((fromIndex, offset) => ({ fromIndex, toIndex: targetIndex + offset })),
  ].filter(({ fromIndex, toIndex }) => toIndex !== fromIndex && toIndex !== fromIndex + 1);
}
