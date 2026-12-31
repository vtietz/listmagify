/**
 * Persists a panel's scroll position and restores it when the track list is (re)built.
 *
 * The browser keeps the scroll offset while the list stays mounted. Data updates only
 * adjust it when rows are inserted or removed above the visible area, or when the row
 * height changes, so that the visible tracks stay in place. A restore only happens when:
 * 1. the panel (re)mounts, e.g. after a page reload or a split/close,
 * 2. the rows were replaced (loading state, empty list) and come back,
 * 3. another playlist is selected (its stored offset is 0, i.e. the top).
 *
 * While a restore is pending, scroll events are layout side effects and are not saved.
 */

'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { Track } from '@/lib/music-provider/types';
import { getRowShift } from '../model/rowShift';

/** Maximum delay before a scroll position reaches the store */
const SAVE_DELAY_MS = 200;

/** Input that means the user took over, so a pending restore must not move the list */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

const flushCallbacks = new Map<string, () => void>();

/**
 * Flush scroll positions for all currently mounted panels.
 *
 * Used before split/close tree mutations, which can remount sibling panels.
 */
export function flushAllPanelScrollPositions() {
  for (const flush of flushCallbacks.values()) {
    flush();
  }
}

interface UsePanelScrollSyncOptions {
  panelId: string;
  /** Identifies the displayed playlist; a change applies that playlist's stored offset */
  playlistKey: string;
  /** Identifies the filter and sort order; a change makes row positions incomparable */
  viewKey: string;
  /** The rendered rows */
  tracks: Track[];
  rowHeight: number;
  scrollElement: HTMLDivElement | null;
  targetScrollOffset: number | undefined;
  /** Whether track rows are rendered (not a loading, error or empty state) */
  hasRows: boolean;
  /** Height of the rendered list, changes whenever rows are added or removed */
  contentSize: number;
  /** Whether the rendered list is final, i.e. no further pages will extend it */
  isComplete: boolean;
  setScroll: (panelId: string, scrollTop: number) => void;
}

export function usePanelScrollSync({
  panelId,
  playlistKey,
  viewKey,
  tracks,
  rowHeight,
  scrollElement,
  targetScrollOffset,
  hasRows,
  contentSize,
  isComplete,
  setScroll,
}: UsePanelScrollSyncOptions) {
  /** Offset waiting to be restored, or null when the user is in control */
  const pendingOffsetRef = useRef<number | null>(targetScrollOffset ?? 0);
  /** Last known position, unaffected by clamping when rows disappear */
  const latestOffsetRef = useRef(targetScrollOffset ?? 0);
  const playlistKeyRef = useRef(playlistKey);
  const previousRowsRef = useRef({ viewKey, tracks, rowHeight });
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const flush = useCallback(() => {
    cancelSave();
    // Scroll events arrive a frame late, so read the live position. A detached element reports 0.
    if (pendingOffsetRef.current === null && scrollElement?.isConnected) {
      latestOffsetRef.current = scrollElement.scrollTop;
    }
    setScroll(panelId, pendingOffsetRef.current ?? latestOffsetRef.current);
  }, [cancelSave, panelId, scrollElement, setScroll]);

  const restore = useCallback(() => {
    if (!scrollElement || !hasRows || scrollElement.clientHeight === 0) return;

    const maxOffset = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);

    // The list was cut short and is still loading: return once it is long enough again.
    if (pendingOffsetRef.current === null && !isComplete && latestOffsetRef.current > maxOffset) {
      pendingOffsetRef.current = latestOffsetRef.current;
    }

    const pending = pendingOffsetRef.current;
    if (pending === null || (pending > maxOffset && !isComplete)) return;

    const offset = Math.min(pending, maxOffset);
    if (scrollElement.scrollTop !== offset) {
      scrollElement.scrollTop = offset;
    }
    latestOffsetRef.current = offset;
    pendingOffsetRef.current = null;
  }, [scrollElement, hasRows, isComplete]);

  /** Keep the visible tracks in place when rows above them or the row height changed. */
  const followVisibleRows = useCallback(() => {
    const previous = previousRowsRef.current;
    previousRowsRef.current = { viewKey, tracks, rowHeight };
    if (!scrollElement || !hasRows || pendingOffsetRef.current !== null) return;
    if (previous.viewKey !== viewKey) return;
    if (previous.tracks === tracks && previous.rowHeight === rowHeight) return;

    const topRow = latestOffsetRef.current / previous.rowHeight;
    const shift = getRowShift(
      previous.tracks,
      tracks,
      Math.ceil(topRow),
    );
    if (shift !== 0 || previous.rowHeight !== rowHeight) {
      pendingOffsetRef.current = Math.max(0, (topRow + shift) * rowHeight);
    }
  }, [scrollElement, hasRows, viewKey, tracks, rowHeight]);

  useLayoutEffect(() => {
    if (playlistKeyRef.current !== playlistKey) {
      playlistKeyRef.current = playlistKey;
      cancelSave();
      latestOffsetRef.current = targetScrollOffset ?? 0;
      pendingOffsetRef.current = latestOffsetRef.current;
    }

    followVisibleRows();

    if (!scrollElement || !hasRows) {
      pendingOffsetRef.current ??= latestOffsetRef.current;
      return;
    }

    restore();
  }, [playlistKey, targetScrollOffset, scrollElement, hasRows, contentSize, followVisibleRows, restore, cancelSave]);

  // Panels can be laid out after their rows are rendered.
  useEffect(() => {
    if (!scrollElement || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (pendingOffsetRef.current !== null) restore();
    });
    observer.observe(scrollElement);
    return () => observer.disconnect();
  }, [scrollElement, restore]);

  useEffect(() => {
    if (!scrollElement) return;

    const handleScroll = () => {
      if (pendingOffsetRef.current !== null) return;

      latestOffsetRef.current = scrollElement.scrollTop;
      saveTimerRef.current ??= setTimeout(flush, SAVE_DELAY_MS);
    };

    scrollElement.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollElement.removeEventListener('scroll', handleScroll);
      cancelSave();
    };
  }, [scrollElement, flush, cancelSave]);

  useEffect(() => {
    if (!scrollElement || !hasRows) return;

    const handleUserInput = () => {
      if (pendingOffsetRef.current === null) return;
      pendingOffsetRef.current = null;
      latestOffsetRef.current = scrollElement.scrollTop;
    };

    for (const event of USER_SCROLL_EVENTS) {
      scrollElement.addEventListener(event, handleUserInput, { passive: true });
    }
    return () => {
      for (const event of USER_SCROLL_EVENTS) {
        scrollElement.removeEventListener(event, handleUserInput);
      }
    };
  }, [scrollElement, hasRows]);

  // Flush before tree mutations, on unmount and before the page is reloaded or left.
  useEffect(() => {
    flushCallbacks.set(panelId, flush);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      if (flushCallbacks.get(panelId) === flush) {
        flushCallbacks.delete(panelId);
      }
    };
  }, [panelId, flush]);
}
