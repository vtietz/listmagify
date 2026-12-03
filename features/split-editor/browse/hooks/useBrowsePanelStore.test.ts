import { beforeEach, describe, expect, it } from 'vitest';
import {
  LISTENBRAINZ_DEFAULTS,
  migrateBrowsePanelState,
  useBrowsePanelStore,
} from './useBrowsePanelStore';

describe('migrateBrowsePanelState', () => {
  it('adds ListenBrainz defaults for v3 state and leaves Last.fm fields untouched', () => {
    const v3 = {
      isOpen: true,
      activeTab: 'lastfm',
      lastfmUsername: 'alice',
      lastfmSource: 'lastfm-top',
      lastfmPeriod: '7day',
    };

    expect(migrateBrowsePanelState(v3, 3)).toEqual({ ...v3, ...LISTENBRAINZ_DEFAULTS });
  });

  it('keeps existing ListenBrainz values', () => {
    const migrated = migrateBrowsePanelState({ listenbrainzUsername: 'bob' }, 3);
    expect(migrated.listenbrainzUsername).toBe('bob');
    expect(migrated.listenbrainzPeriod).toBe('all_time');
  });

  it('still runs older migrations', () => {
    const migrated = migrateBrowsePanelState({ activeTab: 'spotify' }, 1);
    expect(migrated.activeTab).toBe('browse');
    expect(migrated.listenbrainzSource).toBe('recent');
  });
});

describe('ListenBrainz store actions', () => {
  beforeEach(() => {
    useBrowsePanelStore.setState({
      ...LISTENBRAINZ_DEFAULTS,
      listenbrainzSelection: [],
      listenbrainzAnchorIndex: null,
      lastfmSelection: [4],
    });
  });

  it('toggles, ranges, and clears the selection without touching Last.fm', () => {
    const store = useBrowsePanelStore.getState();
    store.toggleListenbrainzSelection(2);
    store.selectListenbrainzRange(2, 4);
    expect(useBrowsePanelStore.getState().listenbrainzSelection).toEqual([2, 3, 4]);
    expect(useBrowsePanelStore.getState().listenbrainzAnchorIndex).toBe(4);

    store.toggleListenbrainzSelection(3);
    expect(useBrowsePanelStore.getState().listenbrainzSelection).toEqual([2, 4]);

    store.clearListenbrainzSelection();
    expect(useBrowsePanelStore.getState().listenbrainzSelection).toEqual([]);
    expect(useBrowsePanelStore.getState().lastfmSelection).toEqual([4]);
  });

  it('clears the selection when the source changes', () => {
    useBrowsePanelStore.getState().toggleListenbrainzSelection(1);
    useBrowsePanelStore.getState().setListenbrainzSource('top');
    expect(useBrowsePanelStore.getState()).toMatchObject({
      listenbrainzSource: 'top',
      listenbrainzSelection: [],
      listenbrainzAnchorIndex: null,
    });
  });
});

describe('query changes clear row-index selections', () => {
  beforeEach(() => {
    useBrowsePanelStore.setState({
      ...LISTENBRAINZ_DEFAULTS,
      listenbrainzUsername: 'alice',
      listenbrainzSelection: [1, 2],
      listenbrainzAnchorIndex: 2,
      lastfmUsername: 'alice',
      lastfmSource: 'lastfm-recent',
      lastfmPeriod: '3month',
      lastfmSelection: [3],
      lastfmAnchorIndex: 3,
    });
  });

  it.each([
    ['username', () => useBrowsePanelStore.getState().setListenbrainzUsername('bob')],
    ['period', () => useBrowsePanelStore.getState().setListenbrainzPeriod('year')],
    ['source', () => useBrowsePanelStore.getState().setListenbrainzSource('loved')],
  ])('clears the ListenBrainz selection when the %s changes', (_field, change) => {
    change();
    expect(useBrowsePanelStore.getState()).toMatchObject({ listenbrainzSelection: [], listenbrainzAnchorIndex: null });
    expect(useBrowsePanelStore.getState().lastfmSelection).toEqual([3]);
  });

  it.each([
    ['username', () => useBrowsePanelStore.getState().setLastfmUsername('bob')],
    ['period', () => useBrowsePanelStore.getState().setLastfmPeriod('7day')],
    ['source', () => useBrowsePanelStore.getState().setLastfmSource('lastfm-loved')],
  ])('clears the Last.fm selection when the %s changes', (_field, change) => {
    change();
    expect(useBrowsePanelStore.getState()).toMatchObject({ lastfmSelection: [], lastfmAnchorIndex: null });
    expect(useBrowsePanelStore.getState().listenbrainzSelection).toEqual([1, 2]);
  });

  it('keeps the selection when the same value is set again (e.g. debounced input on mount)', () => {
    useBrowsePanelStore.getState().setListenbrainzUsername('alice');
    useBrowsePanelStore.getState().setLastfmUsername('alice');
    useBrowsePanelStore.getState().setLastfmPeriod('3month');
    expect(useBrowsePanelStore.getState().listenbrainzSelection).toEqual([1, 2]);
    expect(useBrowsePanelStore.getState().lastfmSelection).toEqual([3]);
  });
});
