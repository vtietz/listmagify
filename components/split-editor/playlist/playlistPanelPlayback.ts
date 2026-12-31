import { usePlayerStore } from '@features/player/hooks/usePlayerStore';
import { isLikedSongsPlaylist } from '@/lib/sync/likedSongs';
import type { Track } from '@/lib/music-provider/types';

type PlaybackState = ReturnType<typeof usePlayerStore.getState>['playbackState'];
type PlaybackContext = ReturnType<typeof usePlayerStore.getState>['playbackContext'];

export function getActivePlayPosition({
  isPlayingPanel,
  playbackState,
  filteredTracks,
}: {
  isPlayingPanel: boolean;
  playbackState: PlaybackState;
  filteredTracks: Track[];
}) {
  if (!isPlayingPanel || !playbackState?.isPlaying || !playbackState.track?.id) {
    return -1;
  }
  const activeTrackIndex = filteredTracks.findIndex((track) => track.id === playbackState.track?.id);
  return filteredTracks[activeTrackIndex]?.position ?? activeTrackIndex;
}

function matchesProviderContext(contextUri: string, playlistId: string): boolean {
  if (isLikedSongsPlaylist(playlistId)) {
    return contextUri.endsWith(':collection');
  }
  return contextUri.endsWith(`:playlist:${playlistId}`);
}

/**
 * Whether playback comes from the playlist shown in a panel. Merely containing
 * the current track is not enough: the same track can be in several playlists.
 *
 * The context reported by the provider wins, because it also covers playback
 * started outside the app. The local context is only used when the provider
 * reports none, i.e. for tracks played without a playlist URI (Liked Songs).
 */
export function resolvePlayingPanelState({
  playlistId,
  playbackContext,
  playbackState,
}: {
  playlistId: string | null | undefined;
  playbackContext: PlaybackContext;
  playbackState: PlaybackState;
}): boolean {
  const currentTrackUri = playbackState?.track?.uri;
  if (!playlistId || !currentTrackUri) {
    return false;
  }

  const providerContextUri = playbackState.context?.uri;
  if (providerContextUri) {
    return matchesProviderContext(providerContextUri, playlistId);
  }

  // A local context with a URI would have been reported by the provider, so it
  // is stale here; so is one whose current queue entry is not playing.
  return Boolean(
    playbackContext
    && !playbackContext.contextUri
    && playbackContext.playlistId === playlistId
    && playbackContext.trackUris[playbackContext.currentIndex] === currentTrackUri
  );
}
