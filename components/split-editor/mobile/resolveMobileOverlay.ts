/**
 * Render-time resolution of the persisted mobile overlay.
 *
 * A saved Last.fm or ListenBrainz overlay is treated as no overlay once that
 * feature's status has loaded and it is unavailable; otherwise the layout
 * would reserve overlay space while the nav hides the toggle that closes it.
 * While the status is loading the saved overlay is kept; the store is not
 * written.
 */

import type { MobileOverlay } from './MobileBottomNav';

export interface FeatureStatus {
  enabled: boolean;
  isLoaded: boolean;
}

export function isFeatureUnavailable(status: FeatureStatus): boolean {
  return status.isLoaded && !status.enabled;
}

export function resolveMobileOverlay(
  overlay: MobileOverlay,
  status: { lastfm: FeatureStatus; listenbrainz: FeatureStatus },
): MobileOverlay {
  if (overlay === 'lastfm' || overlay === 'listenbrainz') {
    return isFeatureUnavailable(status[overlay]) ? 'none' : overlay;
  }
  return overlay;
}
