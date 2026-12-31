import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn().mockRejectedValue(new Error('offline')) }));
vi.mock('@/lib/ui/toast', () => ({ toast: { error: vi.fn() } }));

import { apiFetch } from '@/lib/api/client';
import { useAddTracks } from './useAddTracks';

it('reloads the playlist before a failed add settles, as some tracks may have been added', async () => {
  const client = new QueryClient();
  const loadTracks = vi.fn().mockResolvedValue({ pages: [] });
  const { result } = renderHook(() => {
    useQuery({ queryKey: playlistTracksInfiniteByProvider('p', 'spotify'), queryFn: loadTracks });
    return useAddTracks();
  }, { wrapper: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  ) });
  await waitFor(() => expect(loadTracks).toHaveBeenCalledOnce());

  await act(async () => {
    await expect(
      result.current.mutateAsync({ playlistId: 'p', providerId: 'spotify', trackUris: ['spotify:track:a'] })
    ).rejects.toThrow('offline');
  });
  expect(loadTracks).toHaveBeenCalledTimes(2);
});

it('fails with the number of added tracks when only a part was added', async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({ error: 'Only 1 of 2', addedCount: 1 });
  const { result } = renderHook(() => useAddTracks(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    ),
  });

  await act(async () => {
    await expect(result.current.mutateAsync({ playlistId: 'p', trackUris: ['a', 'b'] }))
      .rejects.toMatchObject({ name: 'PartialAddError', message: 'Only 1 of 2', addedCount: 1 });
  });
});
