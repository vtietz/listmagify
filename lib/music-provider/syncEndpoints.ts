import { getSpotifySyncEndpoints } from '@/lib/music-provider/spotify/syncEndpoints';
import type { MusicProviderId } from '@/lib/music-provider/types';

export type ProviderEndpoint = { method: string; path: string };

/** What a sync does with the playlist on one side. */
export type SyncSideUsage = { isLikedSongs: boolean; isWritten: boolean };

const SYNC_ENDPOINTS: Record<MusicProviderId, (usage: SyncSideUsage) => ProviderEndpoint[]> = {
  spotify: getSpotifySyncEndpoints,
  tidal: () => [], // has no quota per endpoint
};

/** Endpoints with a quota of their own that a sync may call for one side. */
export function getSyncEndpoints(providerId: MusicProviderId, usage: SyncSideUsage): ProviderEndpoint[] {
  return SYNC_ENDPOINTS[providerId](usage);
}
