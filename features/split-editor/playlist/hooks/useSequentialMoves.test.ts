import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));

vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({ apiFetch }));
vi.mock('@/lib/ui/toast', () => ({ toast }));

import { useSequentialMoves } from './useSequentialMoves';

const params = {
  playlistId: 'p',
  providerId: 'spotify' as const,
  expectedUris: ['a', 'b'],
  moves: [{ fromIndex: 0, toIndex: 2 }],
};

describe('useSequentialMoves', () => {
  beforeEach(() => vi.resetAllMocks());

  it('runs the first move against the verified version', async () => {
    apiFetch.mockResolvedValueOnce({ snapshotId: 'verified' }).mockResolvedValueOnce({ snapshotId: 'next' });
    const { result } = renderHook(() => useSequentialMoves());

    await act(async () => expect(await result.current.execute(params)).toBe(true));

    expect(apiFetch.mock.calls[0]![0]).toContain('/verify-order');
    expect(JSON.parse(apiFetch.mock.calls[0]![1].body)).toEqual({ uris: ['a', 'b'] });
    expect(JSON.parse(apiFetch.mock.calls[1]![1].body)).toMatchObject({ fromIndex: 0, snapshotId: 'verified' });
  });

  it('moves nothing when the playlist changed', async () => {
    apiFetch.mockRejectedValueOnce(new Error('Playlist changed'));
    const { result } = renderHook(() => useSequentialMoves());

    await act(async () => expect(await result.current.execute(params)).toBe(false));

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(result.current.state.isMoving).toBe(false);
    expect(toast.error).toHaveBeenCalledWith('Order not saved: Playlist changed');
  });
});
