import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PlaybackState, Track } from '@/lib/music-provider/types';
import { useAutoScrollPlayback } from './useAutoScrollPlayback';

const tracks = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, uri: `uri:${i}`, name: `T${i}` }) as Track);
const playing = (id: string) => ({ track: { id } }) as PlaybackState;

function setup(autoScrollEnabled = true, playbackState: PlaybackState | null = playing('t50')) {
  const scrollToIndex = vi.fn();
  const base: Parameters<typeof useAutoScrollPlayback>[0] = {
    panelId: 'panel-1',
    isPlayingPanel: true,
    autoScrollEnabled,
    playbackState,
    filteredTracks: tracks,
    virtualizer: { range: { startIndex: 0, endIndex: 10 }, scrollToIndex } as never,
    playlistId: 'pl-1',
  };
  const { rerender } = renderHook((props: typeof base) => useAutoScrollPlayback(props), { initialProps: base });
  return { scrollToIndex, update: (next: Partial<typeof base>) => rerender({ ...base, ...next }) };
}

describe('useAutoScrollPlayback', () => {
  it('does not scroll when the track list changes while the same song plays', () => {
    const { scrollToIndex, update } = setup();

    update({ filteredTracks: tracks.slice(1) });

    expect(scrollToIndex).not.toHaveBeenCalled();
  });

  it('follows the playback when the song changes', () => {
    const { scrollToIndex, update } = setup();

    update({ playbackState: playing('t51') });

    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith(54, { align: 'end', behavior: 'smooth' });
  });

  it('scrolls to the first song when playback starts from idle', () => {
    const { scrollToIndex, update } = setup(true, null);

    // The panel can be recognized as the source one render after the song is known.
    update({ playbackState: playing('t50'), isPlayingPanel: false });
    expect(scrollToIndex).not.toHaveBeenCalled();
    update({ playbackState: playing('t50') });
    update({ playbackState: playing('t50'), filteredTracks: tracks.slice(1) });

    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith(53, { align: 'end', behavior: 'smooth' });
  });

  it('ignores song changes when disabled', () => {
    const { scrollToIndex, update } = setup(false);

    update({ playbackState: playing('t51') });

    expect(scrollToIndex).not.toHaveBeenCalled();
  });
});
