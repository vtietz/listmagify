import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { finishReorder, holdReorderReloads, loadPageOutsideDrag } from './reorderReload';

const key = playlistTracksInfiniteByProvider('p1', 'spotify');
const loadTracks = vi.fn();
let queryClient: QueryClient;
let closePanel: () => void;

beforeEach(async () => {
  vi.useFakeTimers();
  queryClient = new QueryClient();
  loadTracks.mockReset().mockResolvedValue({ pages: [], pageParams: [] });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  closePanel = renderHook(() => useQuery({ queryKey: key, queryFn: () => loadTracks() }), { wrapper }).unmount;
  await vi.advanceTimersByTimeAsync(0);
  loadTracks.mockClear();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(10_000);
  closePanel();
  queryClient.clear();
  vi.useRealTimers();
});

const move = () => finishReorder(queryClient, 'p1', 'spotify', 's1');

it('loads the tracks once after a series of moves', async () => {
  for (let i = 0; i < 4; i += 1) {
    move();
    await vi.advanceTimersByTimeAsync(2000);
  }
  expect(loadTracks).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(10_000);
  expect(loadTracks).toHaveBeenCalledTimes(1);
});

it('waits while a change is being saved', async () => {
  const isMutating = vi.spyOn(queryClient, 'isMutating').mockReturnValue(1);
  move();
  await vi.advanceTimersByTimeAsync(7000);
  expect(loadTracks).not.toHaveBeenCalled();

  isMutating.mockReturnValue(0);
  await vi.advanceTimersByTimeAsync(3000);
  expect(loadTracks).toHaveBeenCalledTimes(1);
});

it('does not load during a drag, but afterwards', async () => {
  move();
  const release = holdReorderReloads();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(loadTracks).not.toHaveBeenCalled();

  release();
  await vi.advanceTimersByTimeAsync(3000);
  expect(loadTracks).toHaveBeenCalledTimes(1);
});

it('drops tracks that arrive during a drag and loads them again afterwards', async () => {
  const shown = queryClient.getQueryData(key);
  loadTracks.mockImplementationOnce(() => new Promise((resolve) => {
    setTimeout(() => resolve({ pages: ['changed'], pageParams: [] }), 1000);
  }));
  move();
  await vi.advanceTimersByTimeAsync(3500);
  expect(loadTracks).toHaveBeenCalledTimes(1);

  const release = holdReorderReloads();
  await vi.advanceTimersByTimeAsync(5000);
  expect(queryClient.getQueryData(key)).toEqual(shown);

  release();
  await vi.advanceTimersByTimeAsync(3000);
  expect(loadTracks).toHaveBeenCalledTimes(2);
});

it('loads a further page only once a change is saved, and not if it is no longer needed', async () => {
  const load = vi.fn(async () => {});
  const unneeded = vi.fn(async () => {});
  const isMutating = vi.spyOn(queryClient, 'isMutating').mockReturnValue(1);
  loadPageOutsideDrag({ queryClient, queryKey: key, load });
  loadPageOutsideDrag({ queryClient, queryKey: key, load: unneeded })();
  await vi.advanceTimersByTimeAsync(1000);
  expect(load).not.toHaveBeenCalled();

  isMutating.mockReturnValue(0);
  await vi.advanceTimersByTimeAsync(300);
  expect(load).toHaveBeenCalledTimes(1);
  expect(unneeded).not.toHaveBeenCalled();
});
