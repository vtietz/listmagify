/**
 * Responsive volume control on top of a remote (polled) volume value.
 *
 * - The slider reflects the user's input immediately (local optimistic value).
 * - Requests are coalesced: one in flight at a time, latest value wins.
 * - After the last request settles, the local value is held briefly so a
 *   stale poll result doesn't make the slider jump back.
 * - Every queued value is bound to the device it was set for. Switching the
 *   target device drops queued values and the optimistic slider state, so a
 *   value dragged on device A is never sent to (or shown for) device B.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createCoalescedSender, type CoalescedSender } from './coalescedSender';

/** How long to keep the local value after the last request settled. */
export const VOLUME_HOLD_MS = 2000;
/** Minimum spacing between volume requests (ms). */
export const VOLUME_MIN_INTERVAL_MS = 150;
const DEFAULT_UNMUTE_VOLUME = 50;

type VolumeTarget = string | null;

type VolumeRequest = {
  volumePercent: number;
  deviceId: VolumeTarget;
};

type LocalVolume = {
  volumePercent: number;
  deviceId: VolumeTarget;
};

function clampVolume(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function useVolumeControl(
  remoteVolume: number,
  deviceId: VolumeTarget,
  sendVolume: (volumePercent: number, deviceId: VolumeTarget) => Promise<unknown>,
) {
  const [localVolume, setLocalVolume] = useState<LocalVolume | null>(null);
  const [prevDeviceId, setPrevDeviceId] = useState(deviceId);
  const sendRef = useRef(sendVolume);
  const deviceIdRef = useRef(deviceId);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAudibleRef = useRef<number>(remoteVolume > 0 ? remoteVolume : DEFAULT_UNMUTE_VOLUME);
  const senderRef = useRef<CoalescedSender<VolumeRequest> | null>(null);

  useEffect(() => {
    sendRef.current = sendVolume;
  }, [sendVolume]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  // Target changed: discard the optimistic value (adjusting state during render,
  // so switching back to a device never resurrects a canceled value).
  if (prevDeviceId !== deviceId) {
    setPrevDeviceId(deviceId);
    setLocalVolume(null);
  }

  // Target changed: drop anything queued for the previous device. An in-flight
  // request still completes, but it carries its own target device.
  useEffect(() => {
    if (deviceIdRef.current === deviceId) return;
    deviceIdRef.current = deviceId;
    senderRef.current?.cancel();
    clearHoldTimer();
  }, [deviceId, clearHoldTimer]);

  useEffect(() => () => {
    senderRef.current?.cancel();
    clearHoldTimer();
  }, [clearHoldTimer]);

  // Lazily created on first use (outside render).
  const getSender = useCallback((): CoalescedSender<VolumeRequest> => {
    if (!senderRef.current) {
      senderRef.current = createCoalescedSender<VolumeRequest>({
        send: (request) => sendRef.current(request.volumePercent, request.deviceId),
        minIntervalMs: VOLUME_MIN_INTERVAL_MS,
        // A failure for device A must not discard a change queued for device B.
        dropPendingOnError: (failed, pending) => failed.deviceId === pending.deviceId,
        onIdle: () => {
          clearHoldTimer();
          holdTimerRef.current = setTimeout(() => {
            holdTimerRef.current = null;
            setLocalVolume(null);
          }, VOLUME_HOLD_MS);
        },
      });
    }
    return senderRef.current;
  }, [clearHoldTimer]);

  // Optimistic value only applies to the device it was set for.
  const volumePercent = localVolume && localVolume.deviceId === deviceId
    ? localVolume.volumePercent
    : remoteVolume;

  useEffect(() => {
    if (volumePercent > 0) {
      lastAudibleRef.current = volumePercent;
    }
  }, [volumePercent]);

  const setVolume = useCallback((value: number) => {
    const next = clampVolume(value);
    const target = deviceIdRef.current;
    clearHoldTimer();
    setLocalVolume({ volumePercent: next, deviceId: target });
    getSender().push({ volumePercent: next, deviceId: target });
  }, [clearHoldTimer, getSender]);

  const toggleMute = useCallback(() => {
    setVolume(volumePercent > 0 ? 0 : lastAudibleRef.current || DEFAULT_UNMUTE_VOLUME);
  }, [setVolume, volumePercent]);

  return { volumePercent, setVolume, toggleMute };
}
