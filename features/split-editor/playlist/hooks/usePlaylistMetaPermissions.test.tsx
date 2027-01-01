import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@features/auth/hooks/useProviderQueryEnabled', () => ({ useProviderQueryEnabled: () => true }));

import { apiFetch } from '@/lib/api/client';
import { usePlaylistMetaPermissions } from './usePlaylistMetaPermissions';

it.each([
  ['own', 'me', false, true],
  ['collaborative', 'someone', true, true],
  ['foreign', 'someone', false, false],
])('derives the permission for a %s playlist without a request of its own', async (_kind, ownerId, collaborative, isEditable) => {
  const mockApiFetch = vi.mocked(apiFetch).mockReset().mockImplementation(async (url: string) => (
    url.startsWith('/api/me') ? { id: 'me' } : { id: 'p1', name: 'P', owner: { id: ownerId }, collaborative }
  ));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  const { result } = renderHook(() => usePlaylistMetaPermissions('p1', 'spotify'), { wrapper });

  await waitFor(() => expect(result.current.permissionsData).toEqual({ isEditable }));
  expect(result.current.isEditable).toBe(isEditable);
  expect(mockApiFetch).toHaveBeenCalledTimes(2);
});
