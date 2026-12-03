/**
 * ListenBrainzBrowseTab - Browse and import tracks from ListenBrainz profiles
 *
 * Mirrors the Last.fm tab: username input (debounced), source selector
 * (Recent, Loved, Top), period selector for Top, infinite scroll, and
 * matching at drop time. Reuses the Last.fm list for rendering.
 */

'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useBrowsePanelStore } from '@features/split-editor/browse/hooks/useBrowsePanelStore';
import { useHydratedCompactMode } from '@features/split-editor/stores/useCompactModeStore';
import { useInsertionPointsStore } from '@features/split-editor/playlist/hooks/useInsertionPointsStore';
import { useContextMenuStore } from '@features/split-editor/stores/useContextMenuStore';
import { lastfmDtoToTrackPayload, type IndexedTrackDTO } from '@features/split-editor/browse/hooks/useLastfmTracks';
import { useListenBrainzTracks } from '@features/split-editor/browse/hooks/useListenBrainzTracks';
import { useSavedTracksIndex } from '@features/playlists/hooks/useSavedTracksIndex';
import { useTrackPlayback } from '@features/player/hooks/useTrackPlayback';
import { useCompareModeStore, getTrackCompareColor } from '@features/split-editor/stores/useCompareModeStore';
import { useDebouncedValue } from '@shared/hooks/useDebouncedValue';
import { makeCompositeId } from '@/lib/dnd/id';
import { ListenBrainzBrowseFilters } from './ListenBrainzBrowseFilters';
import { LastfmBrowseList } from './LastfmBrowseList';
import type { TrackPayload } from '@features/dnd/model/types';
import type { Track } from '@/lib/music-provider/types';

/** Virtual panel ID for ListenBrainz browse (used in DnD composite IDs; keep in sync with dragEnd.ts) */
export const LISTENBRAINZ_PANEL_ID = 'listenbrainz-panel';

interface ListenBrainzBrowseTabProps {
  isActive?: boolean;
}

function makeCompositeKey(dto: IndexedTrackDTO): string {
  return `${dto.artistName.toLowerCase().trim()}::${dto.trackName.toLowerCase().trim()}`;
}

function useListenBrainzSelection(allDtos: IndexedTrackDTO[], allTracks: Track[]) {
  const {
    listenbrainzSelection,
    listenbrainzAnchorIndex,
    toggleListenbrainzSelection,
    selectListenbrainzRange,
    clearListenbrainzSelection,
  } = useBrowsePanelStore();

  const selectedTracks = useMemo(
    () => listenbrainzSelection.map((idx) => allTracks[idx]).filter((t): t is Track => t !== undefined),
    [listenbrainzSelection, allTracks],
  );

  const selectedTrackPayloads = useMemo(
    () => listenbrainzSelection
      .map((idx) => allDtos[idx])
      .filter((dto): dto is IndexedTrackDTO => dto !== undefined)
      .map((dto) => lastfmDtoToTrackPayload(dto)),
    [listenbrainzSelection, allDtos],
  );

  const handleSelect = useCallback((_selectionKey: string, index: number, event: React.MouseEvent) => {
    if (!allTracks[index]) return;
    if (event.shiftKey && listenbrainzAnchorIndex !== null) {
      selectListenbrainzRange(listenbrainzAnchorIndex, index);
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
      clearListenbrainzSelection();
    }
    toggleListenbrainzSelection(index);
  }, [allTracks, listenbrainzAnchorIndex, selectListenbrainzRange, clearListenbrainzSelection, toggleListenbrainzSelection]);

  const handleClick = useCallback((_selectionKey: string, index: number) => {
    if (!allTracks[index]) return;
    clearListenbrainzSelection();
    toggleListenbrainzSelection(index);
  }, [allTracks, clearListenbrainzSelection, toggleListenbrainzSelection]);

  return { listenbrainzSelection, selectedTracks, selectedTrackPayloads, handleSelect, handleClick };
}

function useInfiniteScroll(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  hasNextPage: boolean,
  isFetchingNextPage: boolean,
  fetchNextPage: () => unknown,
) {
  useEffect(() => {
    const scrollElement = scrollRef.current;
    if (!scrollElement) return;

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = scrollElement;
      if (scrollHeight - scrollTop - clientHeight < 200 && hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    };

    scrollElement.addEventListener('scroll', handleScroll, { passive: true });
    return () => scrollElement.removeEventListener('scroll', handleScroll);
  }, [scrollRef, hasNextPage, isFetchingNextPage, fetchNextPage]);
}

export function ListenBrainzBrowseTab({ isActive = true }: ListenBrainzBrowseTabProps) {
  const listenbrainzUsername = useBrowsePanelStore((s) => s.listenbrainzUsername);
  const setListenbrainzUsername = useBrowsePanelStore((s) => s.setListenbrainzUsername);
  const source = useBrowsePanelStore((s) => s.listenbrainzSource);
  const setSource = useBrowsePanelStore((s) => s.setListenbrainzSource);
  const period = useBrowsePanelStore((s) => s.listenbrainzPeriod);
  const setPeriod = useBrowsePanelStore((s) => s.setListenbrainzPeriod);

  const { isLiked, toggleLiked } = useSavedTracksIndex();
  const isCompact = useHydratedCompactMode();

  const isCompareEnabled = useCompareModeStore((s) => s.isEnabled);
  const compareDistribution = useCompareModeStore((s) => s.distribution);
  const getCompareColorForTrack = useCallback(
    (trackUri: string) => getTrackCompareColor(trackUri, compareDistribution, isCompareEnabled),
    [compareDistribution, isCompareEnabled],
  );

  const allPlaylists = useInsertionPointsStore((s) => s.playlists);
  const hasAnyMarkers = Object.values(allPlaylists).some((p) => p.markers.length > 0);

  const contextMenu = useContextMenuStore();
  const closeContextMenu = useContextMenuStore((s) => s.closeMenu);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [localUsername, setLocalUsername] = useState(listenbrainzUsername);
  const debouncedUsername = useDebouncedValue(localUsername, 500);

  useEffect(() => {
    setLocalUsername(listenbrainzUsername);
  }, [listenbrainzUsername]);

  useEffect(() => {
    setListenbrainzUsername(debouncedUsername);
  }, [debouncedUsername, setListenbrainzUsername]);

  useEffect(() => {
    if (isActive && inputRef.current) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isActive]);

  const {
    allListenBrainzTracks,
    allTracks,
    notice,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isLoading,
    isError,
    error,
  } = useListenBrainzTracks({ username: debouncedUsername, source, period, enabled: isActive });

  const sortableIds = useMemo(
    () => allTracks.map((track) =>
      makeCompositeId(LISTENBRAINZ_PANEL_ID, makeCompositeKey(track._lastfmDto), track._lastfmDto.globalIndex)),
    [allTracks],
  );

  const {
    listenbrainzSelection,
    selectedTracks,
    selectedTrackPayloads,
    handleSelect,
    handleClick,
  } = useListenBrainzSelection(allListenBrainzTracks, allTracks);

  // Playback: ListenBrainz tracks have no provider URIs, so pass empty array
  const { isTrackPlaying, isTrackLoading, playTrack, pausePlayback } = useTrackPlayback({
    trackUris: [],
    sourceId: LISTENBRAINZ_PANEL_ID,
  });

  useInfiniteScroll(scrollRef, hasNextPage, isFetchingNextPage, fetchNextPage);

  const handleToggleLiked = useCallback((trackId: string, currentlyLiked: boolean) => {
    toggleLiked(trackId, currentlyLiked);
  }, [toggleLiked]);

  const handleSort = useCallback(() => {}, []);

  // No provider URIs; matching happens via the pending flow
  const getSelectedTrackUris = useCallback(async (): Promise<string[]> => [], []);
  const getSelectedTrackPayloads = useCallback((): TrackPayload[] => selectedTrackPayloads, [selectedTrackPayloads]);

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="listenbrainz-browse">
      <ListenBrainzBrowseFilters
        localUsername={localUsername}
        onUsernameChange={setLocalUsername}
        source={source}
        onSourceChange={setSource}
        period={period}
        onPeriodChange={setPeriod}
        hasAnyMarkers={hasAnyMarkers}
        selectedCount={listenbrainzSelection.length}
        getTrackUris={getSelectedTrackUris}
        getTrackPayloads={getSelectedTrackPayloads}
        inputRef={inputRef}
      />

      <div className="flex-1 min-h-0 overflow-hidden">
        <div ref={scrollRef} className="h-full overflow-auto" data-testid="listenbrainz-track-list-scroll">
          <LastfmBrowseList
            panelId={LISTENBRAINZ_PANEL_ID}
            serviceLabel="ListenBrainz"
            notice={notice}
            allTracks={allTracks}
            allLastfmTracks={allListenBrainzTracks}
            sortableIds={sortableIds}
            isLoading={isLoading}
            isError={isError}
            error={error}
            debouncedUsername={debouncedUsername}
            isFetchingNextPage={isFetchingNextPage}
            lastfmSelection={listenbrainzSelection}
            isCompact={isCompact}
            hasAnyMarkers={hasAnyMarkers}
            selectedTracks={selectedTracks}
            selectedTrackPayloads={selectedTrackPayloads}
            isLiked={isLiked}
            isTrackPlaying={isTrackPlaying}
            isTrackLoading={isTrackLoading}
            playTrack={playTrack}
            pausePlayback={pausePlayback}
            handleToggleLiked={handleToggleLiked}
            handleSelect={handleSelect}
            handleClick={handleClick}
            handleSort={handleSort}
            getCompareColorForTrack={getCompareColorForTrack}
            contextMenu={contextMenu}
            closeContextMenu={closeContextMenu}
            scrollRef={scrollRef}
            isFetchNextPageError={isFetchNextPageError}
            onRetryNextPage={() => void fetchNextPage()}
          />
        </div>
      </div>
    </div>
  );
}
