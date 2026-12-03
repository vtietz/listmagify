import { describe, expect, it } from 'vitest';
import { resolveMobileOverlay } from './resolveMobileOverlay';

const on = { enabled: true, isLoaded: true };
const off = { enabled: false, isLoaded: true };
const loading = { enabled: false, isLoaded: false };

describe('resolveMobileOverlay', () => {
  it('drops a saved overlay whose feature is known to be unavailable', () => {
    expect(resolveMobileOverlay('lastfm', { lastfm: off, listenbrainz: on })).toBe('none');
    expect(resolveMobileOverlay('listenbrainz', { lastfm: on, listenbrainz: off })).toBe('none');
  });

  it('keeps the saved overlay while the status is loading or the feature is available', () => {
    expect(resolveMobileOverlay('lastfm', { lastfm: loading, listenbrainz: loading })).toBe('lastfm');
    expect(resolveMobileOverlay('listenbrainz', { lastfm: off, listenbrainz: on })).toBe('listenbrainz');
  });

  it('leaves other overlays alone', () => {
    for (const overlay of ['none', 'panel2', 'search', 'recs', 'player'] as const) {
      expect(resolveMobileOverlay(overlay, { lastfm: off, listenbrainz: off })).toBe(overlay);
    }
  });
});
