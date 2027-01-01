/**
 * Tests that usePlaylistTracksInfinite always ends up with every page loaded,
 * including after refetches that stop early or caches rebuilt from page 1.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { apiFetch, RateLimitApiError } from '@/lib/api/client';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { holdReorderReloads } from '@/lib/spotify/mutations/reorderReload';
import { usePlaylistTracksInfinite } from './usePlaylistTracksInfinite';

vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(),
}));

const mockApiFetch = vi.mocked(apiFetch);
const PAGE_SIZE = 50;

let serverTrackCount = 0;

function pageFor(url: string) {
  const cursor = new URL(url, 'http://local').searchParams.get('nextCursor');
  const offset = cursor ? Number(cursor) : 0;
  const end = Math.min(offset + PAGE_SIZE, serverTrackCount);
  return {
    tracks: Array.from({ length: end - offset }, (_, i) => ({
      id: `t${offset + i}`,
      uri: `spotify:track:t${offset + i}`,
      name: `Track ${offset + i}`,
      artists: [],
      durationMs: 0,
    })),
    snapshotId: 'snap',
    total: serverTrackCount,
    nextCursor: end < serverTrackCount ? String(end) : null,
  };
}

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => usePlaylistTracksInfinite({ playlistId: 'pl1', providerId: 'spotify' }), { wrapper });
  return { queryClient, ...hook };
}

describe('usePlaylistTracksInfinite', () => {
  beforeEach(() => {
    mockApiFetch.mockReset();
    mockApiFetch.mockImplementation(async (url: string) => pageFor(url) as never);
  });

  it('loads every page on initial load', async () => {
    serverTrackCount = 120;
    const { result } = setup();

    await waitFor(() => expect(result.current.hasLoadedAll).toBe(true));
    expect(result.current.allTracks).toHaveLength(120);
  });

  it('loads the new tail after a refetch when the playlist grew past a page boundary', async () => {
    serverTrackCount = 100;
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.allTracks).toHaveLength(100));

    serverTrackCount = 130;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: playlistTracksInfiniteByProvider('pl1', 'spotify') });
    });

    await waitFor(() => expect(result.current.allTracks).toHaveLength(130));
    expect(result.current.hasLoadedAll).toBe(true);
  });

  it('recovers after the cache was rebuilt from the first page only', async () => {
    serverTrackCount = 150;
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.allTracks).toHaveLength(150));

    await act(async () => {
      await queryClient.resetQueries({ queryKey: playlistTracksInfiniteByProvider('pl1', 'spotify') });
    });

    await waitFor(() => {
      expect(result.current.hasLoadedAll).toBe(true);
      expect(result.current.allTracks).toHaveLength(150);
    });
    expect(queryClient.getQueryData<{ pages: unknown[] }>(
      playlistTracksInfiniteByProvider('pl1', 'spotify')
    )?.pages).toHaveLength(3);
  });

  it.each([
    ['the first page', (url: string) => url.includes('/tracks')],
    ['a later page', (url: string) => url.includes('nextCursor')],
  ])('loads the rest once the quota is available again after %s failed', async (_page, isBlocked) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serverTrackCount = 120;
      let blockedRequests = 0;
      let isQuotaUsedUp = true;
      mockApiFetch.mockImplementation(async (url: string) => {
        if (isQuotaUsedUp && isBlocked(url)) {
          blockedRequests += 1;
          throw new RateLimitApiError('quota', 3_600_000, {});
        }
        return pageFor(url) as never;
      });
      const { result } = setup();
      await waitFor(() => expect(result.current.error).toBeTruthy());

      await act(() => vi.advanceTimersByTimeAsync(3_500_000));
      expect(blockedRequests).toBe(1);

      isQuotaUsedUp = false;
      await act(() => vi.advanceTimersByTimeAsync(110_000));
      await waitFor(() => expect(result.current.hasLoadedAll).toBe(true));
      expect(result.current.allTracks).toHaveLength(120);
      expect(result.current.error).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the first request once although React mounts twice in development', async () => {
    serverTrackCount = 10;
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode><QueryClientProvider client={queryClient}>{children}</QueryClientProvider></StrictMode>
    );
    const { result } = renderHook(() => usePlaylistTracksInfinite({ playlistId: 'pl1' }), { wrapper });

    await waitFor(() => expect(result.current.hasLoadedAll).toBe(true));
    expect(mockApiFetch).toHaveBeenCalledTimes(1);
  });

  it('requests no further pages after a reload was cancelled', async () => {
    serverTrackCount = 150;
    const { result, queryClient } = setup();
    await waitFor(() => expect(result.current.allTracks).toHaveLength(150));
    mockApiFetch.mockClear();
    mockApiFetch.mockImplementation(async (url: string) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return pageFor(url) as never;
    });

    const queryKey = playlistTracksInfiniteByProvider('pl1', 'spotify');
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey });
      await new Promise((resolve) => setTimeout(resolve, 10));
      await queryClient.cancelQueries({ queryKey });
      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    expect(mockApiFetch).toHaveBeenCalledTimes(1);
    expect(result.current.allTracks).toHaveLength(150);
  });

  it.each([
    ['reload', (url: string) => url.includes('/tracks'), 120],
    ['later page', (url: string) => url.includes('nextCursor'), 50],
  ])('does not retry a failed %s during a drag', async (_what, isBlocked, shownCount) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serverTrackCount = 120;
      let isQuotaUsedUp = shownCount === 50;
      mockApiFetch.mockImplementation(async (url: string) => {
        if (isQuotaUsedUp && isBlocked(url)) throw new RateLimitApiError('quota', 5000, {});
        return pageFor(url) as never;
      });
      const { result, queryClient } = setup();
      await waitFor(() => expect(result.current.allTracks).toHaveLength(shownCount));
      if (!isQuotaUsedUp) {
        isQuotaUsedUp = true;
        await act(() => queryClient.invalidateQueries({
          queryKey: playlistTracksInfiniteByProvider('pl1', 'spotify'),
        }));
      }
      await waitFor(() => expect(result.current.error).toBeTruthy());
      isQuotaUsedUp = false;
      mockApiFetch.mockClear();

      const release = holdReorderReloads();
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(mockApiFetch).not.toHaveBeenCalled();

      release();
      await act(() => vi.advanceTimersByTimeAsync(5000));
      await waitFor(() => expect(result.current.allTracks).toHaveLength(120));
      expect(result.current.error).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['after a rate limit', true],
    ['of the normal loading', false],
  ])('cancels a page %s that is on its way when a drag starts', async (_which, isRetry) => {
    serverTrackCount = 120;
    let nextPageRequests = 0;
    let answerPage = () => {};
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.includes('nextCursor=50')) {
        nextPageRequests += 1;
        if (isRetry && nextPageRequests === 1) throw new RateLimitApiError('quota', 0, {});
        if (nextPageRequests === (isRetry ? 2 : 1)) await new Promise<void>((resolve) => { answerPage = resolve; });
      }
      return pageFor(url) as never;
    });
    const { result } = setup();
    const expectedRequests = isRetry ? 2 : 1;
    await waitFor(() => expect(nextPageRequests).toBe(expectedRequests), { timeout: 3000 });

    const release = holdReorderReloads();
    await act(async () => {
      answerPage();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(result.current.allTracks).toHaveLength(50);
    expect(nextPageRequests).toBe(expectedRequests);

    act(() => release());
    await waitFor(() => expect(result.current.allTracks).toHaveLength(120));
    expect(nextPageRequests).toBe(expectedRequests + 1);
    expect(result.current.error).toBeNull();
  });

  it('drops a page waiting for the end of a drag when the query is disabled', async () => {
    serverTrackCount = 120;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const release = holdReorderReloads();
    const { result, rerender } = renderHook(
      ({ enabled }) => usePlaylistTracksInfinite({ playlistId: 'pl1', enabled }),
      { wrapper, initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current.allTracks).toHaveLength(50));

    rerender({ enabled: false });
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(mockApiFetch).toHaveBeenCalledTimes(1);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.allTracks).toHaveLength(120));
  });
});
