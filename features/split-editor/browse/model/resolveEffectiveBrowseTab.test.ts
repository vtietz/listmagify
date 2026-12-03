import { describe, expect, it } from 'vitest';
import { resolveEffectiveBrowseTab } from './resolveEffectiveBrowseTab';

const on = { enabled: true, isLoaded: true };
const off = { enabled: false, isLoaded: true };
const loading = { enabled: false, isLoaded: false };

describe('resolveEffectiveBrowseTab', () => {
  it('falls back to Browse for a stored tab whose service is known to be unavailable', () => {
    expect(resolveEffectiveBrowseTab('lastfm', { lastfm: off, listenbrainz: on })).toBe('browse');
    expect(resolveEffectiveBrowseTab('listenbrainz', { lastfm: on, listenbrainz: off })).toBe('browse');
  });

  it('keeps the stored tab while the status is loading', () => {
    expect(resolveEffectiveBrowseTab('lastfm', { lastfm: loading, listenbrainz: loading })).toBe('lastfm');
    expect(resolveEffectiveBrowseTab('listenbrainz', { lastfm: off, listenbrainz: loading })).toBe('listenbrainz');
  });

  it('keeps available tabs and Browse', () => {
    expect(resolveEffectiveBrowseTab('lastfm', { lastfm: on, listenbrainz: off })).toBe('lastfm');
    expect(resolveEffectiveBrowseTab('listenbrainz', { lastfm: off, listenbrainz: on })).toBe('listenbrainz');
    expect(resolveEffectiveBrowseTab('browse', { lastfm: off, listenbrainz: off })).toBe('browse');
  });
});
