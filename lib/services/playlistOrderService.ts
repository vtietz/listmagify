/**
 * Playlist reordering that checks the playlist still looks the way the client
 * planned for, so no entry is lost or mistaken for another one.
 */

import { isReAddableUri } from '@/lib/music-provider/playlistEntries';
import {
  PlaylistPositionConflictError,
  ProviderApiError,
  type MusicProvider,
  type MusicProviderId,
  type PlaylistEntries,
  type PositionedTrackRemoval,
} from '@/lib/music-provider/types';
import { planMovesToTarget, type ReorderMove } from '@/lib/sync/reorderMoves';

type PlaylistTarget = {
  provider: MusicProvider;
  providerId: MusicProviderId;
  playlistId: string;
};

function requireReAddable(uris: Array<string | null>, providerId: MusicProviderId): string[] {
  const reAddable = uris.filter((uri) => isReAddableUri(uri, providerId));
  if (reAddable.length !== uris.length) {
    throw new ProviderApiError(
      'The playlist contains local or unavailable tracks that would be lost.',
      422,
      providerId
    );
  }
  return reAddable;
}

/** Pairs each requested URI with a current entry, duplicates in playlist order. */
function matchEntries(currentUris: string[], requestedUris: string[]): number[] | null {
  const available = new Map<string, number[]>();
  currentUris.forEach((uri, index) => available.set(uri, [...(available.get(uri) ?? []), index]));
  const order = requestedUris.flatMap((uri) => available.get(uri)?.shift() ?? []);
  return order.length === requestedUris.length && order.length === currentUris.length ? order : null;
}

/** `positions` if they name every current entry once and still point at the requested URIs. */
function verifyPositions(currentUris: string[], requestedUris: string[], positions: number[]): number[] | null {
  const isPermutation = positions.length === currentUris.length && new Set(positions).size === positions.length;
  const isUnchanged = requestedUris.length === positions.length
    && positions.every((position, index) => currentUris[position] === requestedUris[index]);
  return isPermutation && isUnchanged ? positions : null;
}

/**
 * Saves the given order, which must hold exactly the playlist's current tracks.
 *
 * @param positions - the current position of each track, which tells duplicates apart
 */
export async function replacePlaylistOrder(
  { provider, providerId, playlistId }: PlaylistTarget,
  trackUris: string[],
  positions?: number[]
): Promise<{ snapshotId: string }> {
  const { uris } = await provider.getPlaylistEntries(playlistId);
  const expectedUris = requireReAddable(uris, providerId);
  const order = positions
    ? verifyPositions(expectedUris, trackUris, positions)
    : matchEntries(expectedUris, trackUris);
  if (!order) {
    throw new PlaylistPositionConflictError(providerId);
  }

  return provider.applyPlaylistOrder
    ? provider.applyPlaylistOrder(playlistId, { expectedUris, order })
    : provider.replacePlaylistTracks(playlistId, trackUris);
}

/**
 * Confirms that the playlist still has exactly this order (unavailable entries are
 * empty strings) and returns the version to run index-based moves against.
 */
export async function verifyPlaylistOrder(
  { provider, providerId, playlistId }: PlaylistTarget,
  expectedUris: string[]
): Promise<{ snapshotId: string | null }> {
  const { uris, snapshotId } = await provider.getPlaylistEntries(playlistId);
  const isUnchanged = uris.length === expectedUris.length
    && uris.every((uri, index) => (uri ?? '') === expectedUris[index]);
  if (!isUnchanged) {
    throw new PlaylistPositionConflictError(providerId);
  }
  return { snapshotId };
}

function toOrder(length: number, moves: ReorderMove[]): number[] {
  const result = Array.from({ length }, (_, index) => index);
  for (const { fromIndex, toIndex } of moves) {
    const moved = result.splice(fromIndex, 1);
    result.splice(toIndex > fromIndex ? toIndex - 1 : toIndex, 0, ...moved);
  }
  return result;
}

async function moveInPlace(
  { provider, playlistId }: PlaylistTarget,
  moves: ReorderMove[],
  initialSnapshotId: string | null
): Promise<{ snapshotId: string | null }> {
  let snapshotId = initialSnapshotId;
  for (const move of moves) {
    ({ snapshotId } = await provider.reorderTracks({
      playlistId,
      ...move,
      ...(snapshotId ? { snapshotId } : {}),
    }));
  }
  return { snapshotId };
}

/**
 * Reading a long playlist takes a while. Providers apply positions to the latest version,
 * whichever version the request names, so a change meanwhile would move other tracks.
 */
async function requireUnchangedSince(
  { provider, providerId, playlistId }: PlaylistTarget,
  snapshotId: string | null
): Promise<void> {
  if (!snapshotId) return;
  const current = await provider.getPlaylistDetails(playlistId, 'snapshot_id');
  if (current.snapshotId !== snapshotId) {
    throw new PlaylistPositionConflictError(providerId);
  }
}

function requireEntriesAt(
  { uris }: PlaylistEntries,
  tracks: PositionedTrackRemoval[],
  providerId: MusicProviderId
): number[] {
  return tracks.flatMap(({ uri, positions }) =>
    positions.map((position) => {
      if ((uris[position] ?? '') !== uri) {
        throw new PlaylistPositionConflictError(providerId);
      }
      return position;
    })
  );
}

/**
 * Moves the tracks at the given positions in front of `toIndex` (an index in the
 * playlist before the move). Entries are moved rather than re-added, so they and any
 * duplicates keep their "added at" metadata.
 */
export async function movePlaylistTracks(
  target: PlaylistTarget,
  tracks: PositionedTrackRemoval[],
  toIndex: number
): Promise<{ snapshotId: string | null }> {
  const { provider, providerId, playlistId } = target;
  const entries = await provider.getPlaylistEntries(playlistId);
  const positions = requireEntriesAt(entries, tracks, providerId);
  if (toIndex > entries.uris.length) {
    throw new PlaylistPositionConflictError(providerId);
  }

  const moves = planMovesToTarget(positions, toIndex);
  if (moves.length === 0 || !provider.applyPlaylistOrder) {
    if (moves.length > 0) await requireUnchangedSince(target, entries.snapshotId);
    return moveInPlace(target, moves, entries.snapshotId);
  }

  const expectedUris = requireReAddable(entries.uris, providerId);
  return provider.applyPlaylistOrder(playlistId, { expectedUris, order: toOrder(expectedUris.length, moves) });
}
