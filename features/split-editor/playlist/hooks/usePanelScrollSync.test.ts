import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@/lib/music-provider/types';
import { flushAllPanelScrollPositions, usePanelScrollSync } from './usePanelScrollSync';

const VIEWPORT = 400;
const ROW = 40;

const makeTracks = (ids: Array<number | string>) => ids.map((id) => ({ uri: `uri:${id}` }) as Track);
const ids = Array.from({ length: 250 }, (_, index) => index);

/** Scroll container that clamps like a browser; `resize` changes the content height. */
function createScrollElement(contentHeight: number) {
  const element = document.createElement('div');
  document.body.append(element);
  let height = contentHeight;
  let top = 0;
  Object.defineProperties(element, {
    clientHeight: { get: () => VIEWPORT },
    scrollHeight: { get: () => Math.max(height, VIEWPORT) },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, Math.max(height, VIEWPORT) - VIEWPORT));
      },
    },
  });
  return {
    element,
    resize(next: number) {
      height = next;
      const before = top;
      element.scrollTop = top;
      return before !== top;
    },
    userScroll(value: number) {
      element.dispatchEvent(new Event('wheel'));
      element.scrollTop = value;
      element.dispatchEvent(new Event('scroll'));
    },
  };
}

type Options = Parameters<typeof usePanelScrollSync>[0];

function setup(contentHeight: number, overrides: Partial<Options> = {}) {
  const scroll = createScrollElement(contentHeight);
  const setScroll = vi.fn();
  let props: Options = {
    panelId: 'panel-1',
    playlistKey: 'spotify:a',
    viewKey: 'spotify:a',
    tracks: makeTracks(ids),
    rowHeight: ROW,
    scrollElement: scroll.element,
    targetScrollOffset: 0,
    hasRows: true,
    contentSize: contentHeight,
    isComplete: true,
    setScroll,
    ...overrides,
  };
  const hook = renderHook((p: Options) => usePanelScrollSync(p), { initialProps: props });
  return {
    ...scroll,
    setScroll,
    unmount: hook.unmount,
    update(next: Partial<Options>) {
      props = { ...props, ...next };
      if (next.contentSize !== undefined) {
        const clamped = scroll.resize(next.contentSize);
        hook.rerender(props);
        if (clamped) scroll.element.dispatchEvent(new Event('scroll'));
        return;
      }
      hook.rerender(props);
    },
  };
}

describe('usePanelScrollSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('saves the final position of a fast scroll', () => {
    const { userScroll, setScroll } = setup(10_000);

    userScroll(1000);
    userScroll(2000);
    userScroll(3000);
    act(() => vi.advanceTimersByTime(200));

    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 3000);
  });

  it('keeps the position when the track list changes, even with an outdated stored offset', () => {
    const { element, userScroll, update } = setup(10_000, { targetScrollOffset: 500 });

    userScroll(3000);
    update({ contentSize: 9960, targetScrollOffset: 500 });
    act(() => vi.runAllTimers());

    expect(element.scrollTop).toBe(3000);
  });

  it('keeps the visible tracks in place when tracks are inserted or removed above', () => {
    const { element, userScroll, update } = setup(10_000);
    userScroll(3010);

    update({ tracks: makeTracks(['x', ...ids.slice(0, 5), 'y', ...ids.slice(5)]), contentSize: 10_080 });
    expect(element.scrollTop).toBe(3010 + 2 * ROW);

    update({ tracks: makeTracks(ids), contentSize: 10_000 });
    expect(element.scrollTop).toBe(3010);
  });

  it('does not move when tracks are inserted at a visible position', () => {
    const { element, userScroll, update } = setup(10_000);
    userScroll(3000);

    update({ tracks: makeTracks([...ids.slice(0, 78), 'x', ...ids.slice(78)]), contentSize: 10_040 });

    expect(element.scrollTop).toBe(3000);
  });

  it('keeps the top row when the row height changes', () => {
    const { element, userScroll, update } = setup(10_000);
    userScroll(3000);

    update({ rowHeight: 28, contentSize: 7000 });
    expect(element.scrollTop).toBe(2100);

    // The list is measured one render after the row height changed.
    update({ rowHeight: ROW, isComplete: false });
    update({ contentSize: 10_000, isComplete: true });
    expect(element.scrollTop).toBe(3000);
  });

  it('flushes the live position before its scroll event was delivered', () => {
    const { element, userScroll, setScroll, unmount } = setup(10_000);
    userScroll(1000);

    element.scrollTop = 4000;
    flushAllPanelScrollPositions();
    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 4000);

    // A detached element has no scroll position; the flushed one must survive the unmount.
    element.scrollTop = 0;
    element.remove();
    unmount();
    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 4000);
  });

  it('saves the position when the page is left', () => {
    const { userScroll, setScroll } = setup(10_000);

    userScroll(1500);
    window.dispatchEvent(new Event('pagehide'));

    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 1500);
  });

  it('does not follow rows when the search filter changes', () => {
    const { element, userScroll, update } = setup(10_000);
    userScroll(3000);

    update({ viewKey: 'search', tracks: makeTracks(ids.slice(50)), contentSize: 8000 });

    expect(element.scrollTop).toBe(3000);
  });

  it('restores the stored offset on mount', () => {
    const { element } = setup(10_000, { targetScrollOffset: 2500 });

    expect(element.scrollTop).toBe(2500);
  });

  it('waits for rows and enough pages before restoring', () => {
    const { element, setScroll, update } = setup(800, {
      targetScrollOffset: 5000,
      hasRows: false,
      isComplete: false,
      contentSize: 0,
    });
    expect(element.scrollTop).toBe(0);

    update({ hasRows: true, contentSize: 4000 });
    expect(element.scrollTop).toBe(0);

    update({ contentSize: 8000 });
    expect(element.scrollTop).toBe(5000);
    expect(setScroll).not.toHaveBeenCalled();
  });

  it('restores as far as possible when the complete list is shorter', () => {
    const { element } = setup(1000, { targetScrollOffset: 5000 });

    expect(element.scrollTop).toBe(600);
  });

  it('does not override a user who scrolls while pages are loading', () => {
    const { element, userScroll, update } = setup(4000, { targetScrollOffset: 5000, isComplete: false });

    userScroll(300);
    update({ contentSize: 8000, isComplete: true });

    expect(element.scrollTop).toBe(300);
  });

  it('returns to the position after the rows were replaced by a loading state', () => {
    const { element, userScroll, update } = setup(10_000);

    userScroll(3000);
    update({ hasRows: false, contentSize: 0 });
    expect(element.scrollTop).toBe(0);
    act(() => vi.runAllTimers());
    update({ hasRows: true, contentSize: 10_000 });

    expect(element.scrollTop).toBe(3000);
  });

  it('scrolls to the top when another playlist is selected', () => {
    const { element, userScroll, update, setScroll } = setup(10_000);

    userScroll(3000);
    update({ playlistKey: 'spotify:b', targetScrollOffset: 0 });
    act(() => vi.runAllTimers());

    expect(element.scrollTop).toBe(0);
    expect(setScroll).not.toHaveBeenCalledWith('panel-1', 3000);
  });

  it('tracks scrolling when the scroll container appears after mount', () => {
    const { element, userScroll, update, setScroll } = setup(10_000, { scrollElement: null, playlistKey: 'spotify:' });

    update({ scrollElement: element, playlistKey: 'spotify:a' });
    userScroll(1200);
    act(() => vi.advanceTimersByTime(200));

    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 1200);
  });

  it('flushes the current position on demand and on unmount', () => {
    const { userScroll, setScroll, unmount } = setup(10_000);

    userScroll(1500);
    flushAllPanelScrollPositions();
    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 1500);

    userScroll(1700);
    unmount();
    expect(setScroll).toHaveBeenLastCalledWith('panel-1', 1700);
  });
});
