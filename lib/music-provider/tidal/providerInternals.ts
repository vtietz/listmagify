import { withAddedTrackCount } from '@/lib/music-provider/partialAdd';
import { ProviderApiError } from '@/lib/music-provider/types';
import { readJsonApiErrorDetails, fromTrackUri, type JsonApiDocument, type JsonApiIdentifier } from '@/lib/music-provider/tidal/jsonApi';
import { createTidalTransport } from '@/lib/music-provider/tidal/transport';

export const DEFAULT_PROVIDER_ID = 'tidal';
export const PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE = 20;

/** Off switch: with TIDAL_NATIVE_REORDER=0, order changes rewrite the whole playlist. */
export function isNativeReorderEnabled(): boolean {
  return process.env.TIDAL_NATIVE_REORDER !== '0';
}

function isTidalReorderDebugEnabled(): boolean {
  return process.env.DEBUG_TIDAL_REORDER === '1';
}

export function unsupported(operation: string): never {
  throw new ProviderApiError(`${operation} is not supported for TIDAL`, 501, DEFAULT_PROVIDER_ID);
}

export function makeSnapshotId(): string {
  return `tidal-${Date.now()}`;
}

export function redactId(value: string): string {
  if (value.length <= 8) {
    return value;
  }

  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export function logReorderDebug(message: string, data: Record<string, unknown>): void {
  if (!isTidalReorderDebugEnabled()) {
    return;
  }

  console.debug(`[tidal-reorder] ${message}`, data);
}

export function throwProviderError(response: Response, details: string, operation: string): never {
  const normalizedDetails = details.trim() || response.statusText || 'Unknown provider error';
  throw new ProviderApiError(
    `${operation} failed: ${response.status} ${response.statusText}`,
    response.status,
    DEFAULT_PROVIDER_ID,
    normalizedDetails,
  );
}

export function toRelationArray(data: unknown): JsonApiIdentifier[] {
  if (!data) {
    return [];
  }

  return Array.isArray(data) ? data : [data as JsonApiIdentifier];
}

const USER_COLLECTION_TRACKS_PATH = '/userCollectionTracks/me/relationships/items?page[size]=100';
const MAX_USER_COLLECTION_PAGES = 500;

type SessionTransport = Pick<ReturnType<typeof createTidalTransport>, 'executeWithSession'>;

async function fetchUserCollectionTrackPage(
  transport: SessionTransport,
  path: string,
): Promise<JsonApiDocument<JsonApiIdentifier[]>> {
  const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
  if (!response.ok) {
    throwProviderError(response, await readJsonApiErrorDetails(response), 'containsTracks');
  }

  return response.json() as Promise<JsonApiDocument<JsonApiIdentifier[]>>;
}

export async function fetchAllUserCollectionTrackIds(transport: SessionTransport): Promise<Set<string>> {
  const trackIds = new Set<string>();
  let nextCursor: string | null = null;

  for (let page = 0; page < MAX_USER_COLLECTION_PAGES; page += 1) {
    const path = nextCursor ?? USER_COLLECTION_TRACKS_PATH;
    const raw = await fetchUserCollectionTrackPage(transport, path);
    const identifiers = Array.isArray(raw.data) ? raw.data : [];
    for (const identifier of identifiers) {
      if (identifier.type === 'tracks') {
        trackIds.add(identifier.id);
      }
    }

    nextCursor = raw.links?.next ?? null;
    if (!nextCursor) {
      break;
    }
  }

  return trackIds;
}

export function mapContainsTracksResult(inputIds: string[], foundIds: ReadonlySet<string>): boolean[] {
  return inputIds.map((id) => foundIds.has(fromTrackUri(id)));
}

/** Adds the tracks in front of the item `positionBefore`, or at the end without one. */
export async function addPlaylistTracks(
  transport: ReturnType<typeof createTidalTransport>,
  playlistId: string,
  trackIds: string[],
  positionBefore?: string,
): Promise<void> {
  const path = `/playlists/${encodeURIComponent(playlistId)}/relationships/items`;

  let addedCount = 0;

  try {
    for (let i = 0; i < trackIds.length; i += PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE) {
      const batch = trackIds.slice(i, i + PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE);
      const response = await transport.executeWithSession(
        path,
        {
          method: 'POST',
          body: JSON.stringify({
            data: batch.map((trackId) => ({ id: trackId, type: 'tracks' })),
            ...(positionBefore ? { meta: { positionBefore } } : {}),
          }),
        },
        undefined,
      );

      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'addPlaylistTracks');
      }
      addedCount += batch.length;
    }
  } catch (error) {
    throw withAddedTrackCount(error, addedCount);
  }
}

export async function deletePlaylistTrackItems(
  transport: ReturnType<typeof createTidalTransport>,
  playlistId: string,
  items: Array<{ id: string; type: 'tracks'; meta: { itemId: string } }>,
  operation: string,
): Promise<void> {
  if (items.length === 0) {
    return;
  }

  const path = `/playlists/${encodeURIComponent(playlistId)}/relationships/items`;
  for (let i = 0; i < items.length; i += PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE) {
    const batch = items.slice(i, i + PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE);
    const response = await transport.executeWithSession(
      path,
      { method: 'DELETE', body: JSON.stringify({ data: batch }) },
      undefined,
    );

    if (!response.ok) {
      throwProviderError(response, await readJsonApiErrorDetails(response), operation);
    }
  }
}

/** Entries of `originalIds` that `presentIds` lacks, counting duplicates. */
function findMissingIds(originalIds: string[], presentIds: string[]): string[] {
  const available = new Map<string, number>();
  presentIds.forEach((id) => available.set(id, (available.get(id) ?? 0) + 1));

  return originalIds.filter((id) => {
    const count = available.get(id) ?? 0;
    available.set(id, count - 1);
    return count <= 0;
  });
}

/**
 * Appends the tracks a failed rewrite removed but did not write back. The order may
 * differ afterwards, but no track is lost.
 *
 * @throws ProviderApiError naming the number of lost tracks if they cannot be restored
 */
async function restoreMissingTracks(
  transport: ReturnType<typeof createTidalTransport>,
  playlistId: string,
  originalIds: string[],
  cause: unknown,
): Promise<void> {
  let missingIds = originalIds;
  try {
    const present = await transport.fetchAllPlaylistItemReferences(playlistId);
    missingIds = findMissingIds(
      originalIds,
      present.filter((reference) => reference.type === 'tracks').map((reference) => reference.id),
    );
    await addPlaylistTracks(transport, playlistId, missingIds);
  } catch (error) {
    console.error('[tidal] failed to restore tracks after an incomplete rewrite', {
      playlistId,
      missingIds,
      cause,
      error,
    });
    throw new ProviderApiError(
      `Rewriting the playlist failed and up to ${missingIds.length} tracks could not be restored.`,
      cause instanceof ProviderApiError ? cause.status : 500,
      'tidal',
    );
  }
}

/**
 * Removes all tracks and adds `trackIds`. Resets "added at" dates and moves videos to
 * the front, so it is only for changes that moving items cannot make.
 */
export async function rewritePlaylistTracks(
  transport: ReturnType<typeof createTidalTransport>,
  playlistId: string,
  tracks: ReadonlyArray<{ id: string; itemId: string }>,
  trackIds: string[],
): Promise<void> {
  const removable = tracks.map(({ id, itemId }) => ({ id, type: 'tracks' as const, meta: { itemId } }));

  // TIDAL has no atomic replace, so a failure in between would leave tracks missing.
  try {
    await deletePlaylistTrackItems(transport, playlistId, removable, 'rewritePlaylistTracks');
    await addPlaylistTracks(transport, playlistId, trackIds);
  } catch (error) {
    await restoreMissingTracks(transport, playlistId, tracks.map(({ id }) => id), error);
    throw error;
  }
}
