/**
 * Coalesces rapid value updates (e.g. slider drags) into a minimal stream of
 * requests: at most one request in flight, and only the latest value is sent
 * once it completes. Intermediate values are dropped.
 */
export interface CoalescedSender<T> {
  /** Queue a value; it will be sent as soon as no request is in flight. */
  push: (value: T) => void;
  /** Whether a request is in flight or a value is queued. */
  isBusy: () => boolean;
  /** Drop any queued value (an in-flight request still completes). */
  cancel: () => void;
}

export interface CoalescedSenderOptions<T> {
  send: (value: T) => Promise<unknown>;
  /** Called when the queue is drained after the last request settled. */
  onIdle?: (lastSent: T) => void;
  /** Minimum delay between the start of two consecutive requests (ms). */
  minIntervalMs?: number;
  /**
   * Whether a failure of `failed` should also drop the queued `pending` value.
   * Defaults to always. Use it to keep values for a different target (e.g. a
   * different device) when a request for the previous target fails.
   */
  dropPendingOnError?: (failed: T, pending: T) => boolean;
}

export function createCoalescedSender<T>({
  send,
  onIdle,
  minIntervalMs = 0,
  dropPendingOnError = () => true,
}: CoalescedSenderOptions<T>): CoalescedSender<T> {
  let inFlight = false;
  let hasPending = false;
  let pending: T | undefined;
  let lastStartedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (inFlight || !hasPending || timer) {
      return;
    }

    const wait = lastStartedAt + minIntervalMs - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        flush();
      }, wait);
      return;
    }

    const value = pending as T;
    hasPending = false;
    pending = undefined;
    inFlight = true;
    lastStartedAt = Date.now();

    send(value)
      .catch(() => {
        // Errors are surfaced by the send function itself; drop queued values
        // for the same target so a failing device doesn't get hammered.
        if (hasPending && dropPendingOnError(value, pending as T)) {
          hasPending = false;
          pending = undefined;
        }
      })
      .finally(() => {
        inFlight = false;
        if (hasPending) {
          flush();
        } else {
          onIdle?.(value);
        }
      });
  };

  return {
    push(value: T) {
      pending = value;
      hasPending = true;
      flush();
    },
    isBusy: () => inFlight || hasPending,
    cancel() {
      hasPending = false;
      pending = undefined;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
