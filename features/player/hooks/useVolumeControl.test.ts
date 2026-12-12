import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVolumeControl, VOLUME_HOLD_MS } from './useVolumeControl';

function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type Props = { remote: number; deviceId: string | null };

describe('useVolumeControl', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(initial: Props) {
    const calls: Array<{ volume: number; deviceId: string | null }> = [];
    const pending: ReturnType<typeof deferred>[] = [];
    const send = vi.fn((volume: number, deviceId: string | null) => {
      calls.push({ volume, deviceId });
      const d = deferred();
      pending.push(d);
      return d.promise;
    });
    const hook = renderHook(
      ({ remote, deviceId }: Props) => useVolumeControl(remote, deviceId, send),
      { initialProps: initial },
    );
    return { hook, calls, pending };
  }

  it('shows the local value immediately and falls back to remote after the hold', async () => {
    const { hook, pending } = setup({ remote: 30, deviceId: 'A' });

    act(() => { hook.result.current.setVolume(70); });
    expect(hook.result.current.volumePercent).toBe(70);

    await act(async () => { pending[0]!.resolve(); await vi.advanceTimersByTimeAsync(0); });
    expect(hook.result.current.volumePercent).toBe(70);

    await act(async () => { await vi.advanceTimersByTimeAsync(VOLUME_HOLD_MS); });
    expect(hook.result.current.volumePercent).toBe(30);
  });

  it('never sends a value queued for device A to device B', async () => {
    const { hook, calls, pending } = setup({ remote: 30, deviceId: 'A' });

    act(() => { hook.result.current.setVolume(40); });
    act(() => { hook.result.current.setVolume(60); }); // queued behind in-flight 40
    expect(calls).toEqual([{ volume: 40, deviceId: 'A' }]);

    hook.rerender({ remote: 80, deviceId: 'B' });
    expect(hook.result.current.volumePercent).toBe(80);

    await act(async () => { pending[0]!.resolve(); await vi.runAllTimersAsync(); });
    expect(calls).toEqual([{ volume: 40, deviceId: 'A' }]);
    expect(hook.result.current.volumePercent).toBe(80);
  });

  it('sends new changes after a switch to the new device', async () => {
    const { hook, calls, pending } = setup({ remote: 30, deviceId: 'A' });

    act(() => { hook.result.current.setVolume(40); });
    hook.rerender({ remote: 80, deviceId: 'B' });
    act(() => { hook.result.current.setVolume(90); });

    await act(async () => { pending[0]!.resolve(); await vi.runAllTimersAsync(); });
    expect(calls).toEqual([
      { volume: 40, deviceId: 'A' },
      { volume: 90, deviceId: 'B' },
    ]);
  });

  it('restores the last audible volume when unmuting', () => {
    const { hook, calls } = setup({ remote: 35, deviceId: 'A' });

    act(() => { hook.result.current.toggleMute(); });
    expect(hook.result.current.volumePercent).toBe(0);
    act(() => { hook.result.current.toggleMute(); });
    expect(hook.result.current.volumePercent).toBe(35);
    expect(calls[0]).toEqual({ volume: 0, deviceId: 'A' });
  });

  it('still sends a change for device B when the in-flight request for A fails', async () => {
    const { hook, calls, pending } = setup({ remote: 30, deviceId: 'A' });

    act(() => { hook.result.current.setVolume(40); });
    hook.rerender({ remote: 80, deviceId: 'B' });
    act(() => { hook.result.current.setVolume(90); });

    await act(async () => { pending[0]!.reject(new Error('boom')); await vi.advanceTimersByTimeAsync(200); });
    expect(calls).toEqual([
      { volume: 40, deviceId: 'A' },
      { volume: 90, deviceId: 'B' },
    ]);
  });

  it('does not restore a canceled value when switching back to a device', async () => {
    const { hook, pending } = setup({ remote: 30, deviceId: 'A' });

    act(() => { hook.result.current.setVolume(70); });
    await act(async () => { pending[0]!.resolve(); await vi.advanceTimersByTimeAsync(0); });
    expect(hook.result.current.volumePercent).toBe(70); // hold timer active

    hook.rerender({ remote: 80, deviceId: 'B' });
    hook.rerender({ remote: 30, deviceId: 'A' });
    expect(hook.result.current.volumePercent).toBe(30);

    await act(async () => { await vi.advanceTimersByTimeAsync(VOLUME_HOLD_MS * 2); });
    expect(hook.result.current.volumePercent).toBe(30);
  });
});
