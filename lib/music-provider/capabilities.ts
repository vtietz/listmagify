import type { MusicProviderId } from './types';

type ProviderCapabilities = {
  playbackControl: boolean;
  verifyLikedTracksAfterWrite: boolean;
  /** Whether saving a whole new order keeps "added at" dates, see MusicProvider.applyPlaylistOrder */
  savesOrderInPlace: boolean;
};

const PROVIDER_CAPABILITIES: Record<MusicProviderId, ProviderCapabilities> = {
  spotify: {
    playbackControl: true,
    verifyLikedTracksAfterWrite: false,
    savesOrderInPlace: false,
  },
  tidal: {
    playbackControl: false,
    verifyLikedTracksAfterWrite: false,
    savesOrderInPlace: true,
  },
};

export function supportsProviderPlaybackControl(providerId: MusicProviderId): boolean {
  return PROVIDER_CAPABILITIES[providerId].playbackControl;
}

export function requiresLikedTracksVerification(providerId: MusicProviderId): boolean {
  return PROVIDER_CAPABILITIES[providerId].verifyLikedTracksAfterWrite;
}

export function savesOrderInPlace(providerId: MusicProviderId): boolean {
  return PROVIDER_CAPABILITIES[providerId].savesOrderInPlace;
}
