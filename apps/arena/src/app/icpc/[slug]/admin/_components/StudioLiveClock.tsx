"use client";

import { useEffect, useRef, useState } from "react";
import { formatHubCountdown } from "@/lib/icpc-hub-alerts";
import type { StudioContest } from "../_types";

export function StudioLiveClock({
  status,
  startsAtIso,
  endsAtIso,
  freezeStartsAtIso,
  serverNowMs,
  onBoundaryCrossed,
}: {
  status: StudioContest["status"];
  startsAtIso: string;
  endsAtIso: string;
  freezeStartsAtIso?: string | null;
  serverNowMs: number;
  onBoundaryCrossed: () => void;
}) {
  const [nowMs, setNowMs] = useState(serverNowMs);
  const offsetRef = useRef(0);
  const refreshedKeyRef = useRef("");
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);
  const freezeMs = freezeStartsAtIso ? Date.parse(freezeStartsAtIso) : Number.NaN;

  useEffect(() => {
    offsetRef.current = serverNowMs - Date.now();
    const t = setTimeout(() => setNowMs(serverNowMs), 0);
    return () => clearTimeout(t);
  }, [serverNowMs]);

  const onBoundaryCrossedRef = useRef(onBoundaryCrossed);
  useEffect(() => {
    onBoundaryCrossedRef.current = onBoundaryCrossed;
  }, [onBoundaryCrossed]);

  useEffect(() => {
    if (status !== "scheduled" && status !== "running") return;
    const freezeArmedFromBefore = Number.isFinite(freezeMs) && serverNowMs < freezeMs;
    const id = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now() + offsetRef.current;
      setNowMs(now);
      if (status === "scheduled" && now >= startMs) {
        const key = `start:${startsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      } else if (status === "running" && now >= endMs) {
        const key = `end:${endsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      } else if (status === "running" && freezeArmedFromBefore && now >= freezeMs) {
        const key = `freeze:${freezeStartsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      }
    }, 1_000);
    return () => clearInterval(id);
  }, [status, startsAtIso, endsAtIso, freezeStartsAtIso, startMs, endMs, freezeMs, serverNowMs]);

  const label =
    status === "draft"
      ? "DRAFT · NOT SCHEDULED"
      : status === "ended"
        ? "CONTEST ENDED"
        : status === "archived"
          ? "ARCHIVED"
          : status === "running"
            ? nowMs < endMs
              ? `REMAINING ${formatHubCountdown(endMs - nowMs)}`
              : "CONTEST ENDED"
            : nowMs < startMs
              ? `STARTS IN ${formatHubCountdown(startMs - nowMs)}`
              : nowMs < endMs
                ? `REMAINING ${formatHubCountdown(endMs - nowMs)}`
                : "CONTEST ENDED";

  return (
    <div
      className={`border-2 border-line px-4 py-2.5 text-right font-mono ${
        status === "running"
          ? "bg-console text-phosphor"
          : status === "scheduled"
            ? "bg-sky/20 text-ink"
            : status === "ended"
              ? "bg-amber/20 text-ink"
              : "bg-surface text-ink/75"
      }`}
    >
      <p className="text-[10px] uppercase tracking-wider opacity-75">Contest Clock</p>
      <p className="text-base font-bold tracking-tight">⏱ {label}</p>
    </div>
  );
}
