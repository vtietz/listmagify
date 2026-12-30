import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { usePlaylistTrackCheck } from './usePlaylistTrackCheck';

describe('usePlaylistTrackCheck', () => {
  it.each(['spotify', 'tidal'] as const)('finds duplicates of %s playlists at their playlist-wide position', (providerId) => {
    const queryClient = new QueryClient();
    const track = (id: string, position: number) => ({ uri: `${providerId}:track:${id}`, position });
    queryClient.setQueryData(playlistTracksInfiniteByProvider('p', providerId), {
      // TIDAL positions restart on every page
      pages: [{ tracks: [track('a', 0), track('b', 1)] }, { tracks: [track('c', 0)] }],
      pageParams: [null, 'next'],
    });
    const { result } = renderHook(() => usePlaylistTrackCheck(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });

    const uri = `${providerId}:track:c`;
    const check = result.current.checkForAnyDuplicates([{ playlistId: 'p', providerId }], [uri]);

    expect(check.playlistsWithDuplicates).toEqual(['p']);
    expect(check.results[0]!.existingPositions).toEqual([{ uri, position: 2 }]);
  });
});
