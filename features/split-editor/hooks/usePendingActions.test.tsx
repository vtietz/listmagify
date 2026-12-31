import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { MatchEngineTask } from '@/lib/matching/matchEngine';
import type { TrackPayload } from '@features/dnd/model/types';
import { PartialAddError } from '@/lib/spotify/mutations/partialAddError';
import { usePendingActions } from './usePendingActions';
import { usePendingStateStore } from './state';

const { mutateAsync, tasks } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  tasks: [] as MatchEngineTask[],
}));

vi.mock('@/lib/spotify/playlistMutations', () => ({ useAddTracks: () => ({ mutateAsync }) }));
vi.mock('@/lib/ui/toast', () => ({ toast: { info: vi.fn() } }));
vi.mock('@/lib/matching/matchEngine', () => ({
  getMatchEngine: () => ({
    enqueue: (task: MatchEngineTask) => { tasks.push(task); },
    cancel: vi.fn(),
  }),
}));

const PLAYLIST = 'playlist-1';

function payload(title: string): TrackPayload {
  return {
    title,
    artists: ['Artist'],
    normalizedArtists: ['artist'],
    album: null,
    durationSec: 100,
    sourceProvider: 'spotify',
  } as TrackPayload;
}

function renderActions() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePendingActions(), { wrapper }).result;
}

type Actions = ReturnType<typeof renderActions>;

function enqueue(actions: Actions, position: number, ...titles: string[]) {
  act(() => {
    actions.current.enqueuePendingFromBrowseDrop({
      targetPlaylistId: PLAYLIST,
      targetProviderId: 'tidal',
      insertPosition: position,
      payloads: titles.map(payload),
    });
  });
}

/** Report matches for the given tasks (by enqueue order) and let the inserts finish. */
async function match(...indexes: number[]) {
  await act(async () => {
    for (const index of indexes) {
      const task = tasks[index]!;
      void task.onMatched({ trackUri: `uri:${task.payload.title}` } as Parameters<typeof task.onMatched>[0]);
    }
    await vi.advanceTimersByTimeAsync(100);
  });
}

/** Playlist content after replaying all add requests in order. */
function replay(initial: string[]): string[] {
  const result = [...initial];
  for (const [request] of mutateAsync.mock.calls) {
    expect(request.position).toBeLessThanOrEqual(result.length);
    result.splice(request.position, 0, ...request.trackUris.map((uri: string) => uri.replace('uri:', '')));
  }
  return result;
}

describe('usePendingActions matched inserts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tasks.length = 0;
    mutateAsync.mockReset().mockResolvedValue({});
    usePendingStateStore.setState({ byPlaylist: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Markers at 1 and 3 of [a, b, c]; the second position counts the first insert.
  it.each([
    ['matched together', [[0, 1]]],
    ['first marker matched first', [[0], [1]]],
    ['second marker matched first', [[1], [0]]],
  ])('adds the track at every marker: %s', async (_name, matches) => {
    const actions = renderActions();
    enqueue(actions, 1, 'X');
    enqueue(actions, 4, 'X');

    for (const indexes of matches) await match(...indexes);

    expect(replay(['a', 'b', 'c'])).toEqual(['a', 'X', 'b', 'c', 'X']);
    expect(usePendingStateStore.getState().getPendingForPlaylist(PLAYLIST)).toEqual([]);
  });

  it('keeps one request, in order, for tracks dropped at one spot', async () => {
    const actions = renderActions();
    enqueue(actions, 1, 'X', 'Y', 'Z');

    await match(2, 0, 1);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(replay(['a', 'b'])).toEqual(['a', 'X', 'Y', 'Z', 'b']);
  });

  it('keeps positions correct when a second track is added before the first has matched', async () => {
    const first = renderActions();
    const second = renderActions();
    enqueue(first, 1, 'X');
    enqueue(first, 4, 'X');
    enqueue(second, 2, 'Y');
    enqueue(second, 6, 'Y');

    await match(3, 0, 2, 1);

    expect(replay(['a', 'b', 'c'])).toEqual(['a', 'X', 'Y', 'b', 'c', 'X', 'Y']);
  });

  it('still adds at the second marker when the first is cancelled', async () => {
    const actions = renderActions();
    enqueue(actions, 1, 'X');
    enqueue(actions, 4, 'X');

    act(() => actions.current.cancelPendingById(tasks[0]!.pendingId));
    await match(1);

    expect(replay(['a', 'b', 'c'])).toEqual(['a', 'b', 'c', 'X']);
  });

  it('still adds at the second marker when the first insert fails', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('nope'));
    const actions = renderActions();
    enqueue(actions, 1, 'X');
    enqueue(actions, 4, 'X');

    await match(0, 1);

    expect(mutateAsync.mock.calls.map(([request]) => request.position)).toEqual([1, 3]);
    expect(usePendingStateStore.getState().getPendingForPlaylist(PLAYLIST))
      .toMatchObject([{ status: 'unresolved', position: 1 }]);
  });

  describe('canceling while the add request is running', () => {
    async function cancelInFlight(settle: (request: { resolve: (v: unknown) => void; reject: (e: Error) => void }) => void) {
      let request!: Parameters<typeof settle>[0];
      mutateAsync.mockImplementationOnce(() => new Promise((resolve, reject) => { request = { resolve, reject }; }));
      const actions = renderActions();
      enqueue(actions, 1, 'X');
      enqueue(actions, 3, 'Y');
      await match(0);
      act(() => actions.current.cancelPendingById(tasks[0]!.pendingId));
      await match(1);
      expect(mutateAsync).toHaveBeenCalledTimes(1);

      await act(async () => {
        settle(request);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(usePendingStateStore.getState().getPendingForPlaylist(PLAYLIST)).toEqual([]);
    }

    it('keeps later tracks in place when the add succeeds', async () => {
      await cancelInFlight(({ resolve }) => resolve({}));

      expect(replay(['a', 'b', 'c'])).toEqual(['a', 'X', 'b', 'Y', 'c']);
    });

    it('drops the canceled track when the add fails', async () => {
      await cancelInFlight(({ reject }) => reject(new Error('nope')));

      expect(mutateAsync.mock.calls[1]![0].position).toBe(2);
    });
  });

  it('settles the added part of a partly added batch before the next marker', async () => {
    mutateAsync.mockRejectedValueOnce(new PartialAddError('partial', 2));
    const actions = renderActions();
    enqueue(actions, 1, 'X', 'Y', 'Z');
    enqueue(actions, 5, 'W');

    await match(0, 1, 2, 3);

    // [a, X, Y, b, c] after the partial add: W belongs after b.
    expect(mutateAsync.mock.calls.map(([request]) => request.position)).toEqual([1, 4]);
    expect(usePendingStateStore.getState().getPendingForPlaylist(PLAYLIST))
      .toMatchObject([{ sourceMeta: { title: 'Z' }, status: 'unresolved', position: 3 }]);
  });
});
