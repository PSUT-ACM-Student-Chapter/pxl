"use client";

import { useEffect, useState } from "react";
import { formatHiitCountdown } from "@/lib/hiit-rules";

/**
 * Hydration-safe live countdown to a HIIT day's 24h on-time deadline.
 * Tracks `nowMs` (seeded from `serverNow()`) and derives `remainingMs` so switching
 * days never flashes stale countdown values and expired days schedule zero timers.
 */
export function HiitCountdown({
  deadlineAtIso,
  initialNowMs,
  prefix = "",
  suffix = "left for on-time",
}: {
  deadlineAtIso: string;
  initialNowMs: number;
  prefix?: string;
  suffix?: string;
}) {
  const deadlineMs = new Date(deadlineAtIso).getTime();
  const [nowMs, setNowMs] = useState(initialNowMs);

  useEffect(() => {
    if (!Number.isFinite(deadlineMs) || initialNowMs >= deadlineMs) return;
    let id: ReturnType<typeof setInterval> | null = null;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      if (now >= deadlineMs && id) {
        clearInterval(id);
        id = null;
      }
    };
    const kick = setTimeout(() => {
      tick();
      if (Date.now() < deadlineMs) {
        id = setInterval(tick, 30_000);
      }
    }, 0);
    return () => {
      clearTimeout(kick);
      if (id) clearInterval(id);
    };
  }, [deadlineMs, initialNowMs]);

  const remainingMs = deadlineMs - nowMs;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return <span>On-time window ended</span>;
  }

  return (
    <span>
      {prefix}
      {formatHiitCountdown(remainingMs)} {suffix}
    </span>
  );
}
