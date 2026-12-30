/**
 * Changes the order of TIDAL playlist items without removing them, so videos stay
 * in place, "added at" dates survive, and a failed request cannot lose tracks.
 */

import { ProviderApiError } from '@/lib/music-provider/types';
import { readJsonApiErrorDetails, type PlaylistItemReference } from '@/lib/music-provider/tidal/jsonApi';
import type { createTidalTransport } from '@/lib/music-provider/tidal/transport';
import {
  DEFAULT_PROVIDER_ID,
  PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE,
  isNativeReorderEnabled,
  logReorderDebug,
  redactId,
  throwProviderError,
} from '@/lib/music-provider/tidal/providerInternals';
import { longestIncreasingSubsequence } from '@/lib/utils/longestIncreasingSubsequence';

type TidalTransport = ReturnType<typeof createTidalTransport>;

export type TrackItem = { id: string; itemId: string };

/** Moves `items` in front of the item `before`, or to the end of the playlist when null. */
export type ItemMove = { items: TrackItem[]; before: string | null };

const MOVE_UNSUPPORTED_STATUSES = new Set([405, 501]);

/** The playlist's tracks in order. Client positions index this list, which leaves out videos. */
export function toTrackItems(references: readonly PlaylistItemReference[]): TrackItem[] {
  return references
    .filter((reference) => reference.type === 'tracks')
    .map(({ id, itemId }) => {
      if (!itemId) {
        throw new ProviderApiError('TIDAL returned a playlist track without an itemId', 502, DEFAULT_PROVIDER_ID);
      }
      return { id, itemId };
    });
}

/** Moves for the range at `fromIndex`; `toIndex` counts from before the move. */
export function planRangeMove(
  tracks: readonly TrackItem[],
  fromIndex: number,
  toIndex: number,
  rangeLength: number,
): ItemMove[] {
  const rangeEnd = fromIndex + rangeLength;
  if (toIndex >= fromIndex && toIndex <= rangeEnd) return [];

  const before = tracks[toIndex]?.itemId ?? null;
  const moves: ItemMove[] = [];
  for (let start = fromIndex; start < rangeEnd; start += PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE) {
    const end = Math.min(start + PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE, rangeEnd);
    moves.push({ items: tracks.slice(start, end), before });
  }
  return moves;
}

/** The tracks in the new `order`, or null if they are no longer the expected ones. */
export function pickInOrder(
  tracks: readonly TrackItem[],
  expectedIds: readonly string[],
  order: readonly number[],
): TrackItem[] | null {
  const isExpected = tracks.length === expectedIds.length && tracks.every(({ id }, index) => id === expectedIds[index]);
  if (!isExpected || order.length !== tracks.length || new Set(order).size !== order.length) return null;

  const picked = order.flatMap((index) => tracks[index] ?? []);
  return picked.length === tracks.length ? picked : null;
}

function toIndexByItemId(tracks: readonly TrackItem[]): Map<string, number> {
  return new Map(tracks.map(({ itemId }, index) => [itemId, index]));
}

/**
 * Moves that turn `current` into `desired` (the same items in another order), leaving
 * as many items as possible untouched. Planned back to front, so the item each batch
 * is placed before is already in its final place.
 *
 * @param keepPlaylistOrder - only batch items that already are in the right order
 *   among themselves, which needs more requests
 */
export function planItemMoves(
  current: readonly TrackItem[],
  desired: readonly TrackItem[],
  keepPlaylistOrder: boolean,
): ItemMove[] {
  const currentIndex = toIndexByItemId(current);
  const indexOf = (item: TrackItem) => currentIndex.get(item.itemId)!;
  const staying = longestIncreasingSubsequence(desired.map(indexOf));

  const moves: ItemMove[] = [];
  let before: string | null = null;
  let batch: TrackItem[] = [];
  const flush = () => {
    if (batch.length === 0) return;
    moves.push({ items: batch, before });
    before = batch[0]!.itemId;
    batch = [];
  };

  for (let position = desired.length - 1; position >= 0; position -= 1) {
    const item = desired[position]!;
    if (staying.has(position)) {
      flush();
      before = item.itemId;
      continue;
    }

    const next = batch[0];
    const isFull = batch.length === PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE;
    if (isFull || (keepPlaylistOrder && next && indexOf(item) > indexOf(next))) flush();
    batch.unshift(item);
  }
  flush();

  return moves;
}

/** Returns false, with nothing changed, when TIDAL does not support moving items. */
export async function moveItems(
  transport: TidalTransport,
  playlistId: string,
  moves: readonly ItemMove[],
): Promise<boolean> {
  if (!isNativeReorderEnabled()) return false;

  const path = `/playlists/${encodeURIComponent(playlistId)}/relationships/items`;
  for (const [index, { items, before }] of moves.entries()) {
    logReorderDebug('move items', {
      playlistId: redactId(playlistId),
      itemIds: items.map(({ itemId }) => redactId(itemId)),
      positionBefore: before ? redactId(before) : null,
    });

    const response = await transport.executeWithSession(
      path,
      {
        method: 'PATCH',
        body: JSON.stringify({
          data: items.map(({ id, itemId }) => ({ id, type: 'tracks', meta: { itemId } })),
          // TIDAL moves to the end when meta is left out, and rejects a null positionBefore.
          ...(before ? { meta: { positionBefore: before } } : {}),
        }),
      },
      undefined,
    );

    if (!response.ok) {
      if (index === 0 && MOVE_UNSUPPORTED_STATUSES.has(response.status)) return false;
      throwProviderError(response, await readJsonApiErrorDetails(response), 'moveItems');
    }
  }
  return true;
}

/**
 * Brings the tracks into the `desired` order.
 *
 * TIDAL does not document whether a batch is placed in the order it is sent or in
 * playlist order. Batches are sent in the desired order, and the result is checked
 * and corrected if TIDAL kept the playlist order instead.
 *
 * @returns false, with nothing changed, when TIDAL does not support moving items
 */
export async function applyTrackOrder(
  transport: TidalTransport,
  playlistId: string,
  current: readonly TrackItem[],
  desired: readonly TrackItem[],
): Promise<boolean> {
  const moves = planItemMoves(current, desired, false);
  if (!await moveItems(transport, playlistId, moves)) return false;

  // A batch that already was in playlist order ends up the same either way.
  const currentIndex = toIndexByItemId(current);
  const isUnambiguous = moves.every(({ items }) => items.every((item, position) => (
    position === 0 || currentIndex.get(items[position - 1]!.itemId)! < currentIndex.get(item.itemId)!
  )));
  if (isUnambiguous) return true;

  // Tracks added or removed by someone else in the meantime are left alone.
  const actual = toTrackItems(await transport.fetchAllPlaylistItemReferences(playlistId));
  const desiredIds = toIndexByItemId(desired);
  const actualIds = toIndexByItemId(actual);
  const corrections = planItemMoves(
    actual.filter(({ itemId }) => desiredIds.has(itemId)),
    desired.filter(({ itemId }) => actualIds.has(itemId)),
    true,
  );
  if (!await moveItems(transport, playlistId, corrections)) {
    // Tracks were moved already, so the caller must not fall back to rewriting them.
    throw new ProviderApiError('The new order was only partly applied', 502, DEFAULT_PROVIDER_ID);
  }
  return true;
}
