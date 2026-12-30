/**
 * Playlist reordering that checks the playlist still looks the way the client
 * planned for, so no entry is lost or mistaken for another one.
 */

import { supportsInPlaceReorder } from '@/lib/music-provider/capabilities';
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

function hasSameTracks(currentUris: string[], requestedUris: string[]): boolean {
  const sortedRequested = [...requestedUris].sort();
  return currentUris.length === requestedUris.length
    && [...currentUris].sort().every((uri, index) => uri === sortedRequested[index]);
}

/** Rewrites the playlist in the given order, which must hold exactly its current tracks. */
export async function replacePlaylistOrder(
  { provider, providerId, playlistId }: PlaylistTarget,
  trackUris: string[]
): Promise<{ snapshotId: string }> {
  const { uris } = await provider.getPlaylistEntries(playlistId);
  if (!hasSameTracks(requireReAddable(uris, providerId), trackUris)) {
    throw new PlaylistPositionConflictError(providerId);
  }
  return provider.replacePlaylistTracks(playlistId, trackUris);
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

function applyMoves(uris: string[], moves: ReorderMove[]): string[] {
  const result = [...uris];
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
 * playlist before the move). Entries are moved in place where the provider supports
 * it, so they and any duplicates keep their "added at" metadata.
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
  if (moves.length === 0 || supportsInPlaceReorder(providerId)) {
    return moveInPlace(target, moves, entries.snapshotId);
  }

  // Every move would rewrite the playlist, so write the final order once.
  return provider.replacePlaylistTracks(playlistId, applyMoves(requireReAddable(entries.uris, providerId), moves));
}
