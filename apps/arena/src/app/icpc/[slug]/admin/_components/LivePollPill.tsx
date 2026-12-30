"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { formatUpdatedAgo } from "@/lib/icpc-smart-poll";
import type { SmartPollStore } from "../_hooks/useSmartPoll";

export function LivePollPill({ store }: { store: SmartPollStore }) {
  const { status, paused, refreshing, lastUpdatedAtMs } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const [nowMs, setNowMs] = useState<number>(() => lastUpdatedAtMs ?? 0);

  useEffect(() => {
    if (lastUpdatedAtMs === null) return;
    const syncTimer = setTimeout(() => setNowMs(Date.now()), 0);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      setNowMs(Date.now());
    }, 5_000);
    return () => {
      clearTimeout(syncTimer);
      clearInterval(interval);
    };
  }, [lastUpdatedAtMs]);

  const effectiveNow = nowMs > 0 ? nowMs : (lastUpdatedAtMs ?? 0);
  const agoLabel = formatUpdatedAgo(lastUpdatedAtMs, effectiveNow);

  const dotCls =
    status === "error"
      ? "bg-signal"
      : status === "paused" || status === "stopped"
        ? "bg-ink/40"
        : "bg-emerald-500";

  const statusText =
    status === "paused"
      ? "Paused"
      : status === "stopped"
        ? "Manual"
        : status === "error"
          ? "Reconnecting"
          : "Live";

  return (
    <div
      role="group"
      className="inline-flex flex-wrap items-center gap-1.5 rounded-[2px] border border-line/40 bg-surface px-2 py-1 font-mono text-[11px] text-ink/80"
      aria-label="Live telemetry polling controls"
    >
      <span className="inline-flex items-center gap-1.5 font-bold text-title">
        <span aria-hidden="true" className={`inline-block h-2 w-2 rounded-full ${dotCls}`} />
        <span>{statusText}</span>
      </span>
      <span className="text-ink/35" aria-hidden="true">·</span>
      <span className="tabular-nums text-ink/70" title={lastUpdatedAtMs ? new Date(lastUpdatedAtMs).toLocaleTimeString() : undefined}>
        {refreshing
          ? "updating…"
          : lastUpdatedAtMs === null
            ? agoLabel
            : `updated ${agoLabel}`}
      </span>
      {status !== "stopped" && (
        <button
          type="button"
          aria-pressed={paused}
          onClick={store.togglePaused}
          className="ml-0.5 cursor-pointer rounded-[2px] border border-line/35 bg-panel px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink hover:border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-10 pointer-coarse:px-2.5"
        >
          {paused ? "Resume" : "Pause"}
        </button>
      )}
      <button
        type="button"
        disabled={refreshing}
        onClick={store.refreshNow}
        aria-label="Refresh live telemetry now"
        title="Refresh live telemetry now"
        className="cursor-pointer rounded-[2px] border border-line/35 bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink hover:border-line disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-10 pointer-coarse:min-w-10"
      >
        ↻
      </button>
    </div>
  );
}
