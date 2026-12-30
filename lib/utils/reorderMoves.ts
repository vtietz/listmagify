/**
 * Plans the single-track moves that turn a playlist's current order into the
 * order shown in a panel, so `added_at` metadata survives the save.
 */

import { planReorderMoves, type ReorderMove } from '@/lib/sync/reorderMoves';
import type { Track } from '@/lib/music-provider/types';

export type MoveStep = ReorderMove;

export type MovePlan = {
  moves: MoveStep[];
  totalMoves: number;
};

/**
 * @param sortedTracks - every track of the playlist in the desired order, each with
 *   its current playlist `position`
 * @returns the plan, or null when the positions do not cover the playlist exactly
 *   once (moves address tracks by index, so planning would move the wrong ones)
 */
export function computeMovePlan(sortedTracks: Track[]): MovePlan | null {
  const desiredOrder: number[] = [];
  const seen = new Set<number>();

  for (const { position } of sortedTracks) {
    if (position === undefined || position < 0 || position >= sortedTracks.length || seen.has(position)) {
      return null;
    }
    seen.add(position);
    desiredOrder.push(position);
  }

  const moves = planReorderMoves(desiredOrder);
  return { moves, totalMoves: moves.length };
}
