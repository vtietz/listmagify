import type { ProviderEndpoint, SyncSideUsage } from '@/lib/music-provider/syncEndpoints';

const PLAYLIST = '/playlists/{id}';
const PLAYLIST_ITEMS = `${PLAYLIST}/items`;

/** Endpoints a sync may call for one side, written like the keys of quota blocks. */
export function getSpotifySyncEndpoints({ isLikedSongs, isWritten }: SyncSideUsage): ProviderEndpoint[] {
  const reads = isLikedSongs
    ? [{ method: 'GET', path: '/me/tracks' }]
    : [{ method: 'GET', path: PLAYLIST }, { method: 'GET', path: PLAYLIST_ITEMS }];
  if (!isWritten) return reads;

  const writes = isLikedSongs
    ? [
        { method: 'GET', path: '/me/library/contains' },
        { method: 'PUT', path: '/me/library' },
        { method: 'DELETE', path: '/me/library' },
      ]
    : ['POST', 'PUT', 'DELETE'].map((method) => ({ method, path: PLAYLIST_ITEMS }));
  // Tracks to add are looked up first
  return [...reads, { method: 'GET', path: '/search' }, ...writes];
}
