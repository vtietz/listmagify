import { useEffect, useRef } from 'react';
import type { PlaybackState } from '@/lib/music-provider/types';
import type { Track } from '@/lib/music-provider/types';
import type { Virtualizer } from '@tanstack/react-virtual';

interface UseAutoScrollPlaybackProps {
  panelId: string;
  isPlayingPanel: boolean;
  autoScrollEnabled: boolean;
  playbackState: PlaybackState | null;
  filteredTracks: Track[];
  virtualizer: Virtualizer<HTMLDivElement, Element> | null;
  playlistId: string | null | undefined;
}

/** Scroll the playing track into view when it is at or below the end of the visible range. */
function followPlayingTrack(
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  tracks: Track[],
  trackId: string,
): void {
  const trackIndex = tracks.findIndex((track) => track.id === trackId);
  const range = virtualizer.range;
  if (trackIndex === -1 || !range || trackIndex < range.endIndex - 2) return;

  try {
    const targetIndex = Math.min(trackIndex + 3, tracks.length - 1);
    virtualizer.scrollToIndex(targetIndex, { align: 'end', behavior: 'smooth' });
  } catch (error) {
    console.error('[PlaylistPanel] Failed to auto-scroll during playback:', error);
  }
}

export function useAutoScrollPlayback({
  panelId: _panelId,
  isPlayingPanel,
  autoScrollEnabled,
  playbackState,
  filteredTracks,
  virtualizer,
  playlistId,
}: UseAutoScrollPlaybackProps): void {
  const prevAutoScrollRef = useRef(autoScrollEnabled);
  const lastTrackIdRef = useRef(playbackState?.track?.id ?? null);

  // Immediately scroll to playing track when toggle is enabled (any panel with the track)
  useEffect(() => {
    const wasDisabled = !prevAutoScrollRef.current;
    const isNowEnabled = autoScrollEnabled;
    prevAutoScrollRef.current = autoScrollEnabled;

    if (wasDisabled && isNowEnabled) {
      if (!playbackState?.track?.id || !virtualizer || !playlistId) return;

      const trackId = playbackState.track.id;
      const trackIndex = filteredTracks.findIndex((track) => track.id === trackId);

      if (trackIndex !== -1) {
        try {
          const targetIndex = Math.max(0, trackIndex - 3);
          virtualizer.scrollToIndex(targetIndex, { align: 'start', behavior: 'smooth' });
        } catch (error) {
          console.error('[PlaylistPanel] Failed to scroll to playing track:', error);
        }
      }
    }
  }, [autoScrollEnabled, playbackState?.track?.id, virtualizer, filteredTracks, playlistId]);

  // Auto-scroll during playback when track changes (only in source panel, when near bottom)
  useEffect(() => {
    const trackId = playbackState?.track?.id;
    // Not recording other playback lets a song count as new once this panel plays it.
    if (!trackId || !isPlayingPanel) return;

    // Edits also re-run this effect; only an actual song change may scroll the list.
    const previousTrackId = lastTrackIdRef.current;
    lastTrackIdRef.current = trackId;
    if (previousTrackId === trackId) return;

    if (!autoScrollEnabled || !virtualizer || !playlistId) return;

    followPlayingTrack(virtualizer, filteredTracks, trackId);
  }, [autoScrollEnabled, isPlayingPanel, playbackState?.track?.id, virtualizer, filteredTracks, playlistId]);
}
