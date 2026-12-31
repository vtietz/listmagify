/**
 * Makes a playlist match a given track list by applying only the differences, so
 * tracks that stay keep their "added at" dates.
 */

import { isReAddableUri } from '@/lib/music-provider/playlistEntries';
import {
  PlaylistPositionConflictError,
  ProviderApiError,
  type MusicProvider,
  type MusicProviderId,
  type PositionedTrackRemoval,
} from '@/lib/music-provider/types';
import { planReorderMoves } from '@/lib/sync/reorderMoves';
import { serializeByKey } from '@/lib/utils/serializeByKey';

/** Above this many moves a single replace is cheaper, at the cost of resetting "added at" dates. */
const MAX_REORDER_MOVES = 50;

/**
 * Longer lists are replaced in several requests, and a failure in between would lose
 * the tracks of the remaining ones. Those are always moved one by one instead.
 */
const MAX_SINGLE_REQUEST_REPLACE = 100;

type PlaylistTarget = {
  provider: MusicProvider;
  providerId: MusicProviderId;
  playlistId: string;
};

interface OverwritePlan {
  /** Appended first, so a failure part way leaves extra tracks rather than missing ones */
  added: string[];
  removed: PositionedTrackRemoval[];
  /** The playlist after adding and removing */
  intermediateUris: string[];
  /** The final order, as indices into `intermediateUris` */
  order: number[];
}

export function planOverwrite(currentUris: readonly string[], desiredUris: readonly string[]): OverwritePlan {
  const available = new Map<string, number[]>();
  currentUris.forEach((uri, index) => {
    const indices = available.get(uri);
    if (indices) indices.push(index);
    else available.set(uri, [index]);
  });

  // Each desired track reuses an existing entry if there is one left.
  const added: string[] = [];
  const sources = desiredUris.map((uri) => {
    const existing = available.get(uri)?.shift();
    return existing ?? currentUris.length + added.push(uri) - 1;
  });

  const removed = [...available]
    .filter(([, positions]) => positions.length > 0)
    .map(([uri, positions]) => ({ uri, positions }));

  const withAdditions = [...currentUris, ...added];
  const remaining = [...sources].sort((a, b) => a - b);
  const newIndex = new Map(remaining.map((source, index) => [source, index]));
  return {
    added,
    removed,
    intermediateUris: remaining.map((source) => withAdditions[source]!),
    order: sources.map((source) => newIndex.get(source)!),
  };
}

async function requireUnchangedPlaylist(
  { provider, providerId, playlistId }: PlaylistTarget,
  expectedUris: readonly string[]
): Promise<{ uris: string[]; snapshotId: string | null }> {
  const { uris, snapshotId } = await provider.getPlaylistEntries(playlistId);
  if (uris.length !== expectedUris.length || uris.some((uri, index) => (uri ?? '') !== expectedUris[index])) {
    throw new PlaylistPositionConflictError(providerId);
  }

  const reAddable = uris.filter((uri) => isReAddableUri(uri, providerId));
  if (reAddable.length !== uris.length) {
    throw new ProviderApiError('The playlist contains local or unavailable tracks that would be lost.', 422, providerId);
  }
  return { uris: reAddable, snapshotId };
}

/**
 * Overwrites of the same playlist run one after another, so a second one sees the
 * result of the first and is rejected instead of mixing with it.
 *
 * @param expectedUris - the entries the user saw when confirming ('' for unavailable
 *   ones); nothing is written if the playlist has changed since
 */
export async function overwritePlaylist(
  target: PlaylistTarget,
  expectedUris: readonly string[],
  desiredUris: string[]
): Promise<{ snapshotId: string | null }> {
  const { providerId, playlistId } = target;
  if (!desiredUris.every((uri) => isReAddableUri(uri, providerId))) {
    throw new ProviderApiError('Some tracks cannot be added to this playlist.', 400, providerId);
  }

  return serializeByKey(`${providerId}:${playlistId}`, () => applyOverwrite(target, expectedUris, desiredUris));
}

async function applyOverwrite(
  target: PlaylistTarget,
  expectedUris: readonly string[],
  desiredUris: string[]
): Promise<{ snapshotId: string | null }> {
  const { provider, playlistId } = target;
  const current = await requireUnchangedPlaylist(target, expectedUris);
  const { added, removed, intermediateUris, order } = planOverwrite(current.uris, desiredUris);
  const moves = planReorderMoves(order);
  const canReplaceAtOnce = !provider.applyPlaylistOrder && desiredUris.length <= MAX_SINGLE_REQUEST_REPLACE;
  if (canReplaceAtOnce && moves.length > MAX_REORDER_MOVES) {
    return provider.replacePlaylistTracks(playlistId, desiredUris);
  }

  let { snapshotId } = current;
  if (added.length > 0) {
    ({ snapshotId } = await provider.addTracks({ playlistId, trackUris: added }));
  }
  if (removed.length > 0) {
    ({ snapshotId } = await provider.removePlaylistTracksAtPositions(playlistId, removed));
  }
  if (moves.length > 0 && provider.applyPlaylistOrder) {
    return provider.applyPlaylistOrder(playlistId, { expectedUris: intermediateUris, order });
  }
  for (const move of moves) {
    ({ snapshotId } = await provider.reorderTracks({ playlistId, ...move, ...(snapshotId ? { snapshotId } : {}) }));
  }
  return { snapshotId };
}
