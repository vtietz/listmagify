/**
 * Render-time fallback for the browse panel tab.
 *
 * A persisted Last.fm or ListenBrainz tab is shown as Browse once that
 * service's status has loaded and it is unavailable (e.g. disabled on the
 * server). While the status is still loading the stored tab is kept, and the
 * store is never written, so the choice survives a temporary outage.
 */

import type { BrowseTab } from '@features/split-editor/browse/hooks/useBrowsePanelStore';

export interface HistoryServiceStatus {
  enabled: boolean;
  isLoaded: boolean;
}

export function resolveEffectiveBrowseTab(
  activeTab: BrowseTab,
  status: { lastfm: HistoryServiceStatus; listenbrainz: HistoryServiceStatus },
): BrowseTab {
  if (activeTab === 'browse') return activeTab;
  const service = status[activeTab];
  return service.isLoaded && !service.enabled ? 'browse' : activeTab;
}
