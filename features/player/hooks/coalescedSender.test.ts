import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCoalescedSender } from './coalescedSender';

function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('createCoalescedSender', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('sends only the latest value once the in-flight request completes', async () => {
    const calls: number[] = [];
    const pending: ReturnType<typeof deferred>[] = [];
    const onIdle = vi.fn();
    const sender = createCoalescedSender<number>({
      send: (v) => { calls.push(v); const d = deferred(); pending.push(d); return d.promise; },
      onIdle,
    });

    sender.push(10);
    sender.push(20);
    sender.push(30);
    sender.push(40);
    expect(calls).toEqual([10]);

    pending[0]!.resolve();
    await vi.runAllTimersAsync();
    expect(calls).toEqual([10, 40]);
    expect(onIdle).not.toHaveBeenCalled();

    pending[1]!.resolve();
    await vi.runAllTimersAsync();
    expect(onIdle).toHaveBeenCalledWith(40);
    expect(sender.isBusy()).toBe(false);
  });

  it('respects the minimum interval between requests', async () => {
    const calls: number[] = [];
    const sender = createCoalescedSender<number>({
      send: async (v) => { calls.push(v); },
      minIntervalMs: 150,
    });

    sender.push(1);
    await vi.advanceTimersByTimeAsync(0);
    sender.push(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([1]);

    await vi.advanceTimersByTimeAsync(60);
    expect(calls).toEqual([1, 2]);
  });

  it('drops queued values after a failed request', async () => {
    const calls: number[] = [];
    const first = deferred();
    const onIdle = vi.fn();
    const sender = createCoalescedSender<number>({
      send: (v) => { calls.push(v); return calls.length === 1 ? first.promise : Promise.resolve(); },
      onIdle,
    });

    sender.push(1);
    sender.push(2);
    first.reject(new Error('boom'));
    await vi.runAllTimersAsync();

    expect(calls).toEqual([1]);
    expect(onIdle).toHaveBeenCalledWith(1);
  });

  it('keeps a queued value for another target when a request fails', async () => {
    type Req = { target: string; value: number };
    const calls: Req[] = [];
    const first = deferred();
    const sender = createCoalescedSender<Req>({
      send: (r) => { calls.push(r); return calls.length === 1 ? first.promise : Promise.resolve(); },
      dropPendingOnError: (failed, pending) => failed.target === pending.target,
    });

    sender.push({ target: 'A', value: 1 });
    sender.push({ target: 'B', value: 2 });
    first.reject(new Error('boom'));
    await vi.runAllTimersAsync();

    expect(calls).toEqual([{ target: 'A', value: 1 }, { target: 'B', value: 2 }]);
  });
});
