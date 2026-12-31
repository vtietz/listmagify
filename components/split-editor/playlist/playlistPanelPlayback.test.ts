import { describe, expect, it } from 'vitest';
import type { PlaybackState } from '@/lib/music-provider/types';
import type { PlaybackContext } from '@features/player/hooks/usePlayerStore';
import { resolvePlayingPanelState } from './playlistPanelPlayback';

const TRACK_URI = 'spotify:track:t1';

function playing(contextUri: string | null): PlaybackState {
  return {
    isPlaying: true,
    track: { id: 't1', uri: TRACK_URI },
    context: contextUri ? { type: 'playlist', uri: contextUri, href: '' } : null,
  } as PlaybackState;
}

function local(overrides: Partial<PlaybackContext> = {}): PlaybackContext {
  return { trackUris: [TRACK_URI], currentIndex: 0, playlistId: 'a', sourceId: 'panel-a', ...overrides };
}

function resolve(playlistId: string | null, playbackState: PlaybackState | null, playbackContext: PlaybackContext | null = null) {
  return resolvePlayingPanelState({ playlistId, playbackState, playbackContext });
}

describe('resolvePlayingPanelState', () => {
  it('matches only the playlist the provider reports', () => {
    const state = playing('spotify:playlist:a');
    expect(resolve('a', state)).toBe(true);
    expect(resolve('b', state)).toBe(false);
  });

  it('prefers the provider context over an outdated local context', () => {
    const state = playing('spotify:playlist:b');
    expect(resolve('a', state, local())).toBe(false);
    expect(resolve('b', state, local())).toBe(true);
  });

  it('matches no playlist when an album is playing', () => {
    expect(resolve('a', playing('spotify:album:x'), local())).toBe(false);
  });

  it('recognizes Liked Songs started in Spotify', () => {
    const state = playing('spotify:user:me:collection');
    expect(resolve('liked', state)).toBe(true);
    expect(resolve('a', state)).toBe(false);
  });

  it('uses the local context when the provider reports none', () => {
    const context = local({ playlistId: 'liked' });
    expect(resolve('liked', playing(null), context)).toBe(true);
    expect(resolve('a', playing(null), context)).toBe(false);
  });

  it('ignores a stale local context', () => {
    expect(resolve('a', playing(null), local({ contextUri: 'spotify:playlist:a' }))).toBe(false);
    expect(resolve('a', playing(null), local({ trackUris: ['spotify:track:other', TRACK_URI] }))).toBe(false);
  });

  it('matches nothing without a playlist or a current track', () => {
    expect(resolve(null, playing('spotify:playlist:a'))).toBe(false);
    expect(resolve('a', null, local())).toBe(false);
  });
});
