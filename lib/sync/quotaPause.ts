import { getSessionFromDb } from '@/lib/auth/sessionFromDb';
import { getSyncEndpoints } from '@/lib/music-provider/syncEndpoints';
import type { MusicProviderId } from '@/lib/music-provider/types';
import { getLongestQuotaBlockMs } from '@/lib/spotify/quotaBlocks';
import { isLikedSongsPlaylist } from '@/lib/sync/likedSongs';
import { setNextRunAtFromNow } from '@/lib/sync/syncStore';
import type { SyncPair } from '@/lib/sync/types';

async function getSidePauseMs(
  pair: SyncPair,
  providerId: MusicProviderId,
  playlistId: string,
  isWritten: boolean,
): Promise<number> {
  const session = await getSessionFromDb(pair.providerUserIds[providerId] ?? pair.createdBy, providerId);
  if (!session?.credentialId) return 0;

  const endpoints = getSyncEndpoints(providerId, { isLikedSongs: isLikedSongsPlaylist(playlistId), isWritten });
  return getLongestQuotaBlockMs(providerId, session.credentialId, endpoints);
}

/**
 * Moves a scheduled sync to when the used-up quota of an endpoint it may need resets, so
 * it neither uses the rest of the quota nor stops halfway. Returns whether it was moved.
 */
export async function postponeWhileQuotaUsedUp(pair: SyncPair): Promise<boolean> {
  try {
    const pauseMs = Math.max(...await Promise.all([
      getSidePauseMs(pair, pair.sourceProvider, pair.sourcePlaylistId, pair.direction !== 'a-to-b'),
      getSidePauseMs(pair, pair.targetProvider, pair.targetPlaylistId, pair.direction !== 'b-to-a'),
    ]));
    if (pauseMs <= 0) return false;

    setNextRunAtFromNow(pair.id, pauseMs);
    console.debug('[sync/executor] postponed — provider quota used up', { pairId: pair.id, pauseMs });
    return true;
  } catch (error) {
    // Let the run itself report what is wrong.
    console.warn('[sync/executor] could not check provider quota', { pairId: pair.id, error });
    return false;
  }
}
