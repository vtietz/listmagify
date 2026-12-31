import { beforeEach, describe, expect, it } from 'vitest';
import type { PlaybackState } from '@/lib/music-provider/types';
import { usePlayerStore } from './usePlayerStore';

const PLAYLIST_A = 'spotify:playlist:a';
const PLAYLIST_B = 'spotify:playlist:b';

function report(trackUri: string, contextUri: string | null) {
  usePlayerStore.getState().setPlaybackState({
    isPlaying: true,
    track: { id: trackUri, uri: trackUri },
    context: contextUri ? { type: 'playlist', uri: contextUri, href: '' } : null,
  } as PlaybackState);
}

const context = () => usePlayerStore.getState().playbackContext;

describe('playback context reconciliation', () => {
  beforeEach(() => {
    usePlayerStore.setState({ playbackState: null, playbackContext: null });
    // Liked Songs: played without a context URI
    usePlayerStore.getState().setPlaybackContext({ trackUris: ['t1', 't2'], currentIndex: 0, playlistId: 'liked' });
  });

  it('keeps a new context while the provider still reports the previous source', () => {
    report('old', PLAYLIST_A);
    expect(context()?.playlistId).toBe('liked');
  });

  it('drops a confirmed context when the provider reports another source', () => {
    report('t1', null);
    report('t2', PLAYLIST_B);
    expect(context()).toBeNull();
    // A later track without context must not bring Liked Songs back
    report('t1', null);
    expect(context()).toBeNull();
  });

  it('does not move the queue to an externally started track', () => {
    report('t1', null);
    report('t2', null);
    expect(context()?.currentIndex).toBe(0);
  });

  it('keeps a playlist context while its own playlist is reported', () => {
    usePlayerStore.getState().setPlaybackContext({ contextUri: PLAYLIST_A, trackUris: ['t1', 't2'], currentIndex: 0 });
    report('t1', PLAYLIST_A);
    report('t2', PLAYLIST_A);
    expect(context()?.contextUri).toBe(PLAYLIST_A);
  });
});
