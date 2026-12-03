/**
 * BrowsePanel - container component for the right-side browse/search panel.
 * 
 * Contains:
 * - Tab switcher: Browse | Last.fm | ListenBrainz (each history tab only when available)
 * - SearchPanel: Spotify search with drag-to-playlist support
 * - LastfmBrowseTab: Last.fm profile browsing with lazy matching
 * - ListenBrainzBrowseTab: ListenBrainz profile browsing with lazy matching
 * - RecommendationsPanel: AI-powered track suggestions based on selection
 * 
 * Features a resizable split between search and recommendations.
 */

'use client';

import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBrowsePanelStore, type BrowseTab } from '@features/split-editor/browse/hooks/useBrowsePanelStore';
import { useSplitGridStore } from '@features/split-editor/stores/useSplitGridStore';
import { ProviderPanelGuard } from '@/components/auth/ProviderPanelGuard';
import { parseSelectionKey } from '@/lib/dnd/selection';
import { cn } from '@/lib/utils';
import { SearchPanel } from './SearchPanel';
import { LastfmBrowseTab } from './LastfmBrowseTab';
import { ListenBrainzBrowseTab } from './ListenBrainzBrowseTab';
import { useListenBrainzStatus } from '@features/split-editor/browse/hooks/useListenBrainzTracks';
import { resolveEffectiveBrowseTab } from '@features/split-editor/browse/model/resolveEffectiveBrowseTab';
import { RecommendationsPanel } from './RecommendationsPanel';
import { Button } from '@/components/ui/button';
import { Search, Radio, Headphones } from 'lucide-react';
import type { MusicProviderId } from '@/lib/music-provider/types';

/** Re-export panel ID for backwards compatibility */
export { SEARCH_PANEL_ID as BROWSE_PANEL_ID } from './SearchPanel';

interface BrowsePanelProps {
  /** Default tab to show (for mobile overlay) */
  defaultTab?: BrowseTab | 'recs';
  /** Whether this is displayed as a mobile overlay (affects styling) */
  isMobileOverlay?: boolean;
}

/** Extract selected track IDs from panels for recommendations */
function useSelectedTrackIds(panels: ReturnType<typeof useSplitGridStore.getState>['panels']) {
  return useMemo(() => {
    const selectedIds: string[] = [];
    let contextPlaylistId: string | undefined;
    
    for (const panel of panels) {
      const selectionItems = panel.selection instanceof Set 
        ? Array.from(panel.selection) 
        : Array.isArray(panel.selection) ? panel.selection : [];
      
      for (const selectionKey of selectionItems) {
        const parsed = parseSelectionKey(selectionKey);
        if (parsed) selectedIds.push(parsed.trackId);
      }
      
      if (panel.playlistId && !contextPlaylistId) {
        contextPlaylistId = panel.playlistId;
      }
    }
    
    return {
      selectedTrackIds: [...new Set(selectedIds)],
      excludeTrackIds: [] as string[],
      playlistId: contextPlaylistId,
    };
  }, [panels]);
}

/** Hook to check if Last.fm is enabled (and whether the status has loaded) */
function useLastfmEnabled() {
  const { data, isFetched } = useQuery({
    queryKey: ['lastfm-status'],
    queryFn: async () => {
      const response = await fetch('/api/lastfm/status');
      if (!response.ok) return { enabled: false };
      return response.json() as Promise<{ enabled: boolean }>;
    },
    staleTime: Infinity,
  });
  return { lastfmEnabled: data?.enabled ?? false, isLastfmStatusLoaded: isFetched };
}

/** Hook for horizontal resize drag behavior */
function useHorizontalResize(initialWidth: number, setWidth: (w: number) => void) {
  const [isResizing, setIsResizing] = useState(false);
  
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    const startX = e.clientX;
    const startWidth = initialWidth;
    
    const handleMouseMove = (e: MouseEvent) => {
      setWidth(startWidth + (startX - e.clientX));
    };
    
    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [initialWidth, setWidth]);
  
  return { isResizing, handleResizeStart };
}

/** Hook for vertical resize drag behavior */
function useVerticalResize(initialHeight: number, setHeight: (h: number) => void) {
  const [isResizing, setIsResizing] = useState(false);
  
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    const startY = e.clientY;
    const startHeight = initialHeight;
    
    const handleMouseMove = (e: MouseEvent) => {
      setHeight(startHeight + (startY - e.clientY));
    };
    
    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [initialHeight, setHeight]);
  
  return { isResizing, handleResizeStart };
}

interface TabOption {
  tab: BrowseTab;
  label: string;
  icon: typeof Search;
}

/** Tab switcher component */
function TabSwitcher({ activeTab, setActiveTab, showLastfm, showListenbrainz }: {
  activeTab: BrowseTab;
  setActiveTab: (tab: BrowseTab) => void;
  showLastfm: boolean;
  showListenbrainz: boolean;
}) {
  const tabs: TabOption[] = [
    { tab: 'browse', label: 'Browse', icon: Search },
    ...(showLastfm ? [{ tab: 'lastfm' as const, label: 'Last.fm', icon: Radio }] : []),
    ...(showListenbrainz ? [{ tab: 'listenbrainz' as const, label: 'ListenBrainz', icon: Headphones }] : []),
  ];

  // Tab semantics keep these distinct from same-named buttons (e.g. the header "Browse" toggle)
  return (
    <div className="flex border-b border-border" role="tablist" aria-label="Browse sources">
      {tabs.map(({ tab, label, icon: Icon }) => (
        <Button
          key={tab}
          variant="ghost"
          size="sm"
          role="tab"
          aria-selected={activeTab === tab}
          data-testid={`browse-tab-${tab}`}
          onClick={() => setActiveTab(tab)}
          className={cn(
            'flex-1 rounded-none h-9 gap-1.5',
            activeTab === tab
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </Button>
      ))}
    </div>
  );
}

function shouldHideBrowsePanel(isMobileOverlay: boolean, isOpen: boolean): boolean {
  return !isMobileOverlay && !isOpen;
}

function shouldShowRecommendations(
  selectedTrackIds: string[],
  activeTab: BrowseTab,
  isMobileOverlay: boolean
): boolean {
  return selectedTrackIds.length > 0 && activeTab === 'browse' && !isMobileOverlay;
}

function BrowseRecommendationsOnly({
  isMobileOverlay,
  selectedTrackIds,
  excludeTrackIds,
  playlistId,
}: {
  isMobileOverlay: boolean;
  selectedTrackIds: string[];
  excludeTrackIds: string[];
  playlistId?: string;
}) {
  return (
    <div
      className={cn(
        'h-full flex flex-col bg-background',
        !isMobileOverlay && 'border-l border-border'
      )}
    >
      <RecommendationsPanel
        selectedTrackIds={selectedTrackIds}
        excludeTrackIds={excludeTrackIds}
        {...(playlistId ? { playlistId } : {})}
        isExpanded={true}
        onToggleExpand={() => {}}
        height={undefined}
      />
    </div>
  );
}

function BrowsePanelTabContent({
  activeTab,
  isOpen,
  isMobileOverlay,
  inputRef,
  searchProviderId,
}: {
  activeTab: BrowseTab;
  isOpen: boolean;
  isMobileOverlay: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  searchProviderId: MusicProviderId;
}) {
  const isActive = isMobileOverlay || isOpen;

  if (activeTab === 'browse') {
    return (
      <ProviderPanelGuard provider={searchProviderId}>
        <SearchPanel isActive={isActive} inputRef={inputRef} />
      </ProviderPanelGuard>
    );
  }

  if (activeTab === 'listenbrainz') {
    return <ListenBrainzBrowseTab isActive={isActive} />;
  }

  return <LastfmBrowseTab isActive={isActive} />;
}

function PanelWidthResizeHandle({
  resizeRef,
  isResizing,
  onMouseDown,
}: {
  resizeRef: React.RefObject<HTMLDivElement | null>;
  isResizing: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      ref={resizeRef}
      className="absolute left-0 top-0 bottom-0 w-3 -translate-x-1/2 cursor-ew-resize z-20 group"
      onMouseDown={onMouseDown}
    >
      <div
        className={cn(
          'absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-1 transition-colors',
          isResizing ? 'bg-primary' : 'bg-transparent group-hover:bg-primary/60'
        )}
      />
    </div>
  );
}

function RecommendationsResizeHandle({
  isResizing,
  onMouseDown,
}: {
  isResizing: boolean;
  onMouseDown: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      className="absolute left-0 right-0 top-0 h-2 -translate-y-1/2 cursor-ns-resize z-20 group"
      onMouseDown={onMouseDown}
    >
      <div
        className={cn(
          'absolute top-1/2 -translate-y-1/2 left-0 right-0 h-1 transition-colors',
          isResizing ? 'bg-primary' : 'bg-transparent group-hover:bg-primary/60'
        )}
      />
    </div>
  );
}

function BrowsePanelLayout({
  isMobileOverlay,
  width,
  showWidthResize,
  isResizing,
  resizeRef,
  onResizeStart,
  showTabs,
  showLastfmTab,
  showListenbrainzTab,
  activeTab,
  setActiveTab,
  showRecs,
  recsExpanded,
  recsHeight,
  isResizingRecs,
  onRecsResizeStart,
  onToggleRecsExpanded,
  selectedTrackIds,
  excludeTrackIds,
  playlistId,
  isOpen,
  inputRef,
  searchProviderId,
}: {
  isMobileOverlay: boolean;
  width: number;
  showWidthResize: boolean;
  isResizing: boolean;
  resizeRef: React.RefObject<HTMLDivElement | null>;
  onResizeStart: (e: React.MouseEvent) => void;
  showTabs: boolean;
  showLastfmTab: boolean;
  showListenbrainzTab: boolean;
  activeTab: BrowseTab;
  setActiveTab: (tab: BrowseTab) => void;
  showRecs: boolean;
  recsExpanded: boolean;
  recsHeight: number;
  isResizingRecs: boolean;
  onRecsResizeStart: (e: React.MouseEvent) => void;
  onToggleRecsExpanded: () => void;
  selectedTrackIds: string[];
  excludeTrackIds: string[];
  playlistId?: string;
  isOpen: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  searchProviderId: MusicProviderId;
}) {
  return (
    <div
      className={cn(
        'h-full flex flex-col bg-background relative',
        !isMobileOverlay && 'border-l border-border'
      )}
      style={isMobileOverlay ? undefined : { width, maxWidth: '33vw' }}
    >
      {showWidthResize ? (
        <PanelWidthResizeHandle
          resizeRef={resizeRef}
          isResizing={isResizing}
          onMouseDown={onResizeStart}
        />
      ) : null}

      {showTabs ? (
        <TabSwitcher
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          showLastfm={showLastfmTab}
          showListenbrainz={showListenbrainzTab}
        />
      ) : null}

      <div className={cn('flex-1 min-h-0 flex flex-col', showRecs && recsExpanded && 'overflow-hidden')}>
        <BrowsePanelTabContent
          activeTab={activeTab}
          isOpen={isOpen}
          isMobileOverlay={isMobileOverlay}
          inputRef={inputRef}
          searchProviderId={searchProviderId}
        />
      </div>

      {showRecs ? (
        <div className="flex-shrink-0 flex flex-col relative" style={{ height: recsExpanded ? recsHeight : 'auto' }}>
          {recsExpanded ? (
            <RecommendationsResizeHandle isResizing={isResizingRecs} onMouseDown={onRecsResizeStart} />
          ) : null}
          <RecommendationsPanel
            selectedTrackIds={selectedTrackIds}
            excludeTrackIds={excludeTrackIds}
            {...(playlistId ? { playlistId } : {})}
            isExpanded={recsExpanded}
            onToggleExpand={onToggleRecsExpanded}
            height={recsExpanded ? recsHeight : undefined}
          />
        </div>
      ) : null}
    </div>
  );
}

export function BrowsePanel({ defaultTab, isMobileOverlay = false }: BrowsePanelProps = {}) {
  const {
    isOpen,
    width,
    setWidth,
    activeTab,
    setActiveTab,
    recsExpanded,
    toggleRecsExpanded,
    recsHeight,
    setRecsHeight,
    close: _close,
    providerId: searchProviderId,
  } = useBrowsePanelStore();
  const panels = useSplitGridStore((state) => state.panels);
  
  const resizeRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  
  const { lastfmEnabled, isLastfmStatusLoaded } = useLastfmEnabled();
  const { listenbrainzEnabled, isStatusLoaded: isListenbrainzStatusLoaded } = useListenBrainzStatus();
  const { selectedTrackIds, excludeTrackIds, playlistId } = useSelectedTrackIds(panels);
  const { isResizing, handleResizeStart } = useHorizontalResize(width, setWidth);
  const { isResizing: isResizingRecs, handleResizeStart: handleRecsResizeStart } = useVerticalResize(recsHeight, setRecsHeight);
  
  // Set initial tab from prop (for mobile overlay)
  useEffect(() => {
    if (defaultTab && defaultTab !== 'recs') {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, setActiveTab]);

  if (shouldHideBrowsePanel(isMobileOverlay, isOpen)) {
    return null;
  }

  if (defaultTab === 'recs') {
    return (
      <BrowseRecommendationsOnly
        isMobileOverlay={isMobileOverlay}
        selectedTrackIds={selectedTrackIds}
        excludeTrackIds={excludeTrackIds}
        {...(playlistId ? { playlistId } : {})}
      />
    );
  }

  // A stored Last.fm/ListenBrainz tab renders as Browse once that service is known to be
  // unavailable (render-only, so the persisted tab survives the status request).
  const effectiveTab = resolveEffectiveBrowseTab(activeTab, {
    lastfm: { enabled: lastfmEnabled, isLoaded: isLastfmStatusLoaded },
    listenbrainz: { enabled: listenbrainzEnabled, isLoaded: isListenbrainzStatusLoaded },
  });
  const showRecs = shouldShowRecommendations(selectedTrackIds, effectiveTab, isMobileOverlay);

  return (
    <BrowsePanelLayout
      isMobileOverlay={isMobileOverlay}
      width={width}
      showWidthResize={!isMobileOverlay}
      isResizing={isResizing}
      resizeRef={resizeRef}
      onResizeStart={handleResizeStart}
      showTabs={(lastfmEnabled || listenbrainzEnabled) && !isMobileOverlay}
      showLastfmTab={lastfmEnabled}
      showListenbrainzTab={listenbrainzEnabled}
      activeTab={effectiveTab}
      setActiveTab={setActiveTab}
      showRecs={showRecs}
      recsExpanded={recsExpanded}
      recsHeight={recsHeight}
      isResizingRecs={isResizingRecs}
      onRecsResizeStart={handleRecsResizeStart}
      onToggleRecsExpanded={toggleRecsExpanded}
      selectedTrackIds={selectedTrackIds}
      excludeTrackIds={excludeTrackIds}
      {...(playlistId ? { playlistId } : {})}
      isOpen={isOpen}
      inputRef={inputRef}
      searchProviderId={searchProviderId}
    />
  );
}
