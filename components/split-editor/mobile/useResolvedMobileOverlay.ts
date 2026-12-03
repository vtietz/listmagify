/**
 * Mobile overlay state resolved against Last.fm/ListenBrainz availability.
 */

'use client';

import { useLastfmConfig } from '@features/split-editor/playlist/hooks/useLastfmConfig';
import { useListenBrainzStatus } from '@features/split-editor/browse/hooks/useListenBrainzTracks';
import { useMobileOverlayStore } from './MobileBottomNav';
import { resolveMobileOverlay, type FeatureStatus } from './resolveMobileOverlay';

export function useHistoryFeatureStatus(): { lastfm: FeatureStatus; listenbrainz: FeatureStatus } {
  const { lastfmEnabled, isLastfmStatusLoaded } = useLastfmConfig();
  const { listenbrainzEnabled, isStatusLoaded } = useListenBrainzStatus();
  return {
    lastfm: { enabled: lastfmEnabled, isLoaded: isLastfmStatusLoaded },
    listenbrainz: { enabled: listenbrainzEnabled, isLoaded: isStatusLoaded },
  };
}

export function useResolvedMobileOverlay() {
  const savedOverlay = useMobileOverlayStore((s) => s.activeOverlay);
  const setActiveOverlay = useMobileOverlayStore((s) => s.setActiveOverlay);
  const status = useHistoryFeatureStatus();
  return { activeOverlay: resolveMobileOverlay(savedOverlay, status), setActiveOverlay };
}
