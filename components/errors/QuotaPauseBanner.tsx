"use client";

import { useEffect } from "react";
import { PauseCircle, X } from "lucide-react";
import { useQuotaPauseStore, type QuotaPause } from "@/lib/errors/quotaPauseStore";
import { useErrorStore } from "@/lib/errors/store";
import { getProviderDisplayName } from "@/lib/music-provider/providerLabels";
import type { MusicProviderId } from "@/lib/music-provider/types";

function formatResetTime(until: number): string {
  const reset = new Date(until);
  const time = reset.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (reset.toDateString() === new Date().toDateString()) return time;
  return `${reset.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

/** Tells that a provider's quota is used up while the data loaded so far stays usable. */
export function QuotaPauseBanner() {
  const pauses = useQuotaPauseStore((state) => state.pauses);

  return (Object.entries(pauses) as Array<[MusicProviderId, QuotaPause]>).map(([providerId, pause]) => (
    <ProviderPause key={providerId} providerId={providerId} pause={pause} />
  ));
}

function ProviderPause({ providerId, pause }: { providerId: MusicProviderId; pause: QuotaPause }) {
  const dismiss = useQuotaPauseStore((state) => state.dismiss);
  const clear = useQuotaPauseStore((state) => state.clear);
  const openDialog = useErrorStore((state) => state.openDialog);

  useEffect(() => {
    const timer = setTimeout(() => clear(providerId), Math.max(0, pause.until - Date.now()));
    return () => clearTimeout(timer);
  }, [providerId, pause.until, clear]);

  if (pause.isDismissed) return null;

  const providerName = getProviderDisplayName(providerId);
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b border-yellow-500/30 bg-yellow-500/10 px-4 py-1.5 text-sm"
    >
      <PauseCircle className="h-4 w-4 shrink-0 text-yellow-500" />
      <p className="min-w-0 flex-1">
        {providerName} paused until {formatResetTime(pause.until)}: the request quota is used up.
        What is already loaded stays visible, but loading and saving may fail.
      </p>
      <button type="button" className="shrink-0 underline underline-offset-2" onClick={() => openDialog(pause.error)}>
        Details
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        className="shrink-0 rounded p-1 hover:bg-yellow-500/20"
        onClick={() => dismiss(providerId)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
