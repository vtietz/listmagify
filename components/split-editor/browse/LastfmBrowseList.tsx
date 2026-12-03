/**
 * LastfmBrowseList - Virtualized list of listening-history tracks.
 *
 * Renders Last.fm tracks by default; the ListenBrainz tab reuses it with its
 * own panelId, serviceLabel, and notice.
 */

'use client';
'use no memo';

import { useRef, useEffect, useDeferredValue } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Loader2, Radio, RotateCcw } from 'lucide-react';
import { TrackRow } from '../TrackRow';
import { TrackContextMenu } from '../TrackContextMenu';
import { TableHeader } from '@features/split-editor/playlist/ui/TableHeader';
import { LastfmAddToMarkedButton } from './LastfmAddToMarkedButton';
import { TRACK_ROW_HEIGHT, TRACK_ROW_HEIGHT_COMPACT, VIRTUALIZATION_OVERSCAN } from '../constants';
import { makeCompositeId } from '@/lib/dnd/id';
import { lastfmDtoToTrackPayload } from '@features/split-editor/browse/hooks/useLastfmTracks';
import { LASTFM_PANEL_ID } from './LastfmBrowseTab';
import type { LastfmTrack, IndexedTrackDTO } from '@features/split-editor/browse/hooks/useLastfmTracks';
import type { TrackPayload } from '@features/dnd/model/types';
import type { ImportNotice } from '@/lib/importers/types';
import type { Track } from '@/lib/music-provider/types';

interface LastfmBrowseListProps {
  allTracks: LastfmTrack[];
  allLastfmTracks: IndexedTrackDTO[];
  sortableIds: string[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  debouncedUsername: string;
  isFetchingNextPage: boolean;
  lastfmSelection: number[];
  isCompact: boolean;
  hasAnyMarkers: boolean;
  selectedTracks: Track[];
  selectedTrackPayloads: TrackPayload[];
  isLiked: (trackId: string) => boolean;
  isTrackPlaying: (trackId: string | null) => boolean;
  isTrackLoading: (trackUri: string) => boolean;
  playTrack: (trackUri: string) => Promise<void>;
  pausePlayback: () => Promise<void>;
  handleToggleLiked: (trackId: string, currentlyLiked: boolean) => void;
  handleSelect: (selectionKey: string, index: number, event: React.MouseEvent) => void;
  handleClick: (selectionKey: string, index: number) => void;
  handleSort: () => void;
  getCompareColorForTrack: (trackUri: string) => string | undefined;
  contextMenu: {
    isOpen: boolean;
    panelId: string | null;
    track: Track | null;
    position: { x: number; y: number } | null;
    markerActions?: any;
    trackActions?: any;
    isMultiSelect: boolean;
    selectedCount: number;
  };
  closeContextMenu: () => void;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Virtual panel ID for DnD and context menus (default: Last.fm panel) */
  panelId?: string;
  /** Service name shown in empty states (default: 'Last.fm') */
  serviceLabel?: string;
  /** Notice for an empty response, e.g. statistics not calculated yet */
  notice?: ImportNotice | undefined;
  /** Whether loading a further page failed (loaded rows stay visible) */
  isFetchNextPageError?: boolean;
  /** Retries the failed next-page request */
  onRetryNextPage?: () => void;
}

type ListViewState = 'loading' | 'error' | 'missing-username' | 'stats-pending' | 'empty-results' | 'ready';

export function resolveListViewState(params: {
  isLoading: boolean;
  debouncedUsername: string;
  isError: boolean;
  allTracksLength: number;
  notice?: ImportNotice | undefined;
}): ListViewState {
  if (params.isLoading && params.debouncedUsername) {
    return 'loading';
  }

  // A failed next page keeps the loaded rows; only an empty list shows the error state.
  if (params.isError && params.allTracksLength === 0) {
    return 'error';
  }

  if (!params.debouncedUsername) {
    return 'missing-username';
  }

  if (params.allTracksLength === 0) {
    return params.notice === 'stats-pending' ? 'stats-pending' : 'empty-results';
  }

  return 'ready';
}

function renderListViewState(params: {
  state: ListViewState;
  debouncedUsername: string;
  error: unknown;
  serviceLabel: string;
}): React.ReactNode {
  switch (params.state) {
    case 'loading':
      return (
        <div className="flex items-center justify-center h-32">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      );
    case 'error':
      return (
        <div className="flex flex-col items-center justify-center h-32 text-sm text-destructive px-4 text-center">
          <p>Failed to load tracks</p>
          <p className="text-xs mt-1 text-muted-foreground">
            {params.error instanceof Error ? params.error.message : 'Unknown error'}
          </p>
        </div>
      );
    case 'missing-username':
      return (
        <div className="flex flex-col items-center justify-center h-32 text-sm text-muted-foreground px-4 text-center">
          <Radio className="h-8 w-8 mb-2 opacity-50" />
          <p>Enter a {params.serviceLabel} username</p>
          <p className="text-xs mt-1">to browse their listening history</p>
        </div>
      );
    case 'stats-pending':
      return (
        <div className="flex flex-col items-center justify-center h-32 text-sm text-muted-foreground px-4 text-center">
          <p>{params.serviceLabel} hasn&apos;t calculated statistics for this period yet.</p>
          <p className="text-xs mt-1">Try another period or check back later.</p>
        </div>
      );
    case 'empty-results':
      return (
        <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
          No tracks found for &quot;{params.debouncedUsername}&quot;
        </div>
      );
    default:
      return null;
  }
}

/** Inline row shown when loading a further page failed; loaded rows stay visible. */
function NextPageErrorRow({ visible, onRetry }: { visible: boolean; onRetry?: (() => void) | undefined }) {
  if (!visible) return null;
  return (
    <div className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground" role="status">
      <span>Couldn&apos;t load more</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"
        >
          <RotateCcw className="h-3 w-3" />
          Retry
        </button>
      )}
    </div>
  );
}

function makeLastfmCompositeKey(dto: IndexedTrackDTO): string {
  return `${dto.artistName.toLowerCase().trim()}::${dto.trackName.toLowerCase().trim()}`;
}

function buildContextMenuOptionalProps(contextMenu: LastfmBrowseListProps['contextMenu']) {
  const props: {
    position?: { x: number; y: number };
    markerActions?: any;
    trackActions?: any;
  } = {};

  if (contextMenu.position) {
    props.position = contextMenu.position;
  }

  if (contextMenu.markerActions) {
    props.markerActions = contextMenu.markerActions;
  }

  if (contextMenu.trackActions) {
    props.trackActions = contextMenu.trackActions;
  }

  return props;
}

function renderVirtualRow(params: {
  virtualRow: ReturnType<ReturnType<typeof useVirtualizer>['getVirtualItems']>[number];
  allTracks: LastfmTrack[];
  allLastfmTracks: IndexedTrackDTO[];
  lastfmSelection: number[];
  isLiked: (trackId: string) => boolean;
  hasAnyMarkers: boolean;
  handleSelect: (selectionKey: string, index: number, event: React.MouseEvent) => void;
  handleClick: (selectionKey: string, index: number) => void;
  isTrackPlaying: (trackId: string | null) => boolean;
  isTrackLoading: (trackUri: string) => boolean;
  playTrack: (trackUri: string) => void;
  pausePlayback: () => void;
  handleToggleLiked: (trackId: string, currentlyLiked: boolean) => void;
  getCompareColorForTrack: (trackUri: string) => string | undefined;
  selectedTracks: Track[];
  selectedTrackPayloads: TrackPayload[];
  panelId: string;
}): React.ReactNode {
  const track = params.allTracks[params.virtualRow.index];
  if (!track) {
    return null;
  }

  const dto = track._lastfmDto;
  const key = makeLastfmCompositeKey(dto);
  const compositeId = makeCompositeId(params.panelId, key, dto.globalIndex);
  const isSelected = params.lastfmSelection.includes(params.virtualRow.index);
  const liked = track.id ? params.isLiked(track.id) : false;
  const trackPayload = lastfmDtoToTrackPayload(dto);

  const renderPrefixColumns = () => (
    <>
      {params.hasAnyMarkers && (
        <div className="flex items-center justify-center">
          <LastfmAddToMarkedButton
            lastfmTrack={dto}
            trackName={track.name}
          />
        </div>
      )}
    </>
  );

  const optionalProps: Record<string, unknown> = {};

  if (isSelected && params.selectedTracks.length > 0) {
    optionalProps.selectedTracks = params.selectedTracks;
  }

  return (
    <div
      key={compositeId}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        transform: `translateY(${params.virtualRow.start}px)`,
      }}
    >
      <TrackRow
        track={track}
        index={params.virtualRow.index}
        selectionKey={compositeId}
        isSelected={isSelected}
        isEditable={false}
        locked={false}
        onSelect={params.handleSelect}
        onClick={params.handleClick}
        panelId={params.panelId}
        dndMode="copy"
        isDragSourceSelected={false}
        showLikedColumn={true}
        isLiked={liked}
        isPlaying={false}
        showCustomAddColumn={params.hasAnyMarkers}
        renderPrefixColumns={renderPrefixColumns}
        scrobbleTimestamp={dto.playedAt}
        showScrobbleDateColumn={true}
        showCumulativeTime={false}
        trackPayload={trackPayload}
        selectedTrackPayloads={isSelected ? params.selectedTrackPayloads : undefined}
        compareColor={params.getCompareColorForTrack(track.uri)}
        isMultiSelect={params.lastfmSelection.length > 1}
        selectedCount={params.lastfmSelection.length}
        {...optionalProps}
      />
    </div>
  );
}

export function LastfmBrowseList({
  allTracks,
  allLastfmTracks,
  sortableIds,
  isLoading,
  isError,
  error,
  debouncedUsername,
  isFetchingNextPage,
  lastfmSelection,
  isCompact,
  hasAnyMarkers,
  selectedTracks,
  selectedTrackPayloads,
  isLiked,
  isTrackPlaying,
  isTrackLoading,
  playTrack,
  pausePlayback,
  handleToggleLiked,
  handleSelect,
  handleClick,
  handleSort,
  getCompareColorForTrack,
  contextMenu,
  closeContextMenu,
  scrollRef,
  panelId = LASTFM_PANEL_ID,
  serviceLabel = 'Last.fm',
  notice,
  isFetchNextPageError = false,
  onRetryNextPage,
}: LastfmBrowseListProps) {
  const rowHeight = isCompact ? TRACK_ROW_HEIGHT_COMPACT : TRACK_ROW_HEIGHT;
  const deferredCount = useDeferredValue(allTracks.length);

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: deferredCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: VIRTUALIZATION_OVERSCAN,
  });

  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;

  const prevCompactRef = useRef(isCompact);

  useEffect(() => {
    if (prevCompactRef.current !== isCompact) {
      prevCompactRef.current = isCompact;
      const timeoutId = setTimeout(() => {
        virtualizerRef.current.measure();
      }, 0);
      return () => clearTimeout(timeoutId);
    }
  }, [isCompact]);

  const shouldShowContextMenu = contextMenu.isOpen && contextMenu.panelId === panelId;
  const viewState = resolveListViewState({
    isLoading,
    debouncedUsername,
    isError,
    allTracksLength: allTracks.length,
    notice,
  });

  if (viewState !== 'ready') {
    return renderListViewState({
      state: viewState,
      debouncedUsername,
      error,
      serviceLabel,
    });
  }

  const contextMenuOptionalProps = buildContextMenuOptionalProps(contextMenu);

  return (
    <>
      <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
        <div className="relative w-full">
          <TableHeader
            isEditable={false}
            sortKey="position"
            sortDirection="asc"
            onSort={handleSort}
            showLikedColumn={true}
            showCustomAddColumn={hasAnyMarkers}
            showScrobbleDateColumn={true}
            showCumulativeTime={false}
          />
          <div
            style={{
              height: virtualizer.getTotalSize(),
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              return renderVirtualRow({
                virtualRow,
                allTracks,
                allLastfmTracks,
                lastfmSelection,
                isLiked,
                hasAnyMarkers,
                handleSelect,
                handleClick,
                isTrackPlaying,
                isTrackLoading,
                playTrack,
                pausePlayback,
                handleToggleLiked,
                getCompareColorForTrack,
                selectedTracks,
                selectedTrackPayloads,
                panelId,
              });
            })}
          </div>
        </div>

        {isFetchingNextPage && (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}

        <NextPageErrorRow
          visible={isFetchNextPageError && !isFetchingNextPage}
          onRetry={onRetryNextPage}
        />
      </SortableContext>

      {shouldShowContextMenu && contextMenu.track && (
        <TrackContextMenu
          track={contextMenu.track}
          isOpen={true}
          onClose={closeContextMenu}
          {...contextMenuOptionalProps}
          isMultiSelect={contextMenu.isMultiSelect}
          selectedCount={contextMenu.selectedCount}
          isEditable={false}
        />
      )}
    </>
  );
}
