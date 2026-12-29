"use client";

import { useEffect, useRef, useState } from "react";
import { captureIdeEvent } from "@/components/PostHogAnalytics";
import { currentTimer, timerKey, timerTotal, toggleTimer, type TimerState } from "@/lib/ide";

export const AUTO_TIMER_KEY = "pxl-ide:auto-timer";

/**
 * Segmented stopwatch control for the open file:
 * - Left: recessed clock readout (pulsing green when running, amber when paused, muted at 00:00:00)
 * - Middle: dedicated Play / Pause SVG button
 * - Right: dedicated Reset SVG button (when elapsed > 0) with 2-step confirmation
 */
export function IdeTimer({
  fileId,
  value,
  onChange,
  className = "",
  startSignal = 0,
}: {
  fileId: string;
  value?: TimerState;
  onChange?: (next: TimerState | undefined) => void;
  className?: string;
  startSignal?: number;
}) {
  const [timer, setTimer] = useState<{ key: string; t: TimerState } | null>(null);
  const [now, setNow] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const seenSignal = useRef(startSignal);
  const controlled = Boolean(onChange);

  useEffect(() => {
    const id = setTimeout(() => {
      const n = Date.now();
      if (controlled && value) {
        setTimer({ key: timerKey(fileId, n), t: value });
      } else {
        setTimer(load(fileId, n));
      }
      setNow(n);
      setConfirmReset(false);
    }, 0);
    return () => clearTimeout(id);
  }, [fileId, controlled, value]);

  const running = timer?.t.since != null;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (!confirmReset) return;
    const id = setTimeout(() => setConfirmReset(false), 4000);
    return () => clearTimeout(id);
  }, [confirmReset]);

  useEffect(() => {
    if (!startSignal || startSignal === seenSignal.current) return;
    seenSignal.current = startSignal;
    const id = setTimeout(() => {
      const n = Date.now();
      const current = controlled && value ? { key: timerKey(fileId, n), t: value } : load(fileId, n);
      if (current.t.since !== null) return;
      const next = toggleTimer(current.t, n);
      if (onChange) {
        onChange(next);
      } else {
        try {
          localStorage.setItem(current.key, JSON.stringify(next));
        } catch {}
      }
      setTimer({ key: current.key, t: next });
      setNow(n);
      captureIdeEvent("ide_timer_started", { source: "auto" });
    }, 0);
    return () => clearTimeout(id);
  }, [startSignal, fileId, controlled, value, onChange]);

  const toggle = () => {
    const n = Date.now();
    const { key, t } =
      controlled && value
        ? { key: timerKey(fileId, n), t: value }
        : running && timer
          ? timer
          : load(fileId, n);
    const next = toggleTimer(t, n);
    if (t.since === null && next.since !== null) {
      captureIdeEvent("ide_timer_started", { source: "manual" });
    }
    if (onChange) {
      onChange(next);
      setTimer({ key, t: next });
    } else {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
      setTimer(next.since === null && key !== timerKey(fileId, n) ? load(fileId, n) : { key, t: next });
    }
    setNow(n);
    setConfirmReset(false);
  };

  const reset = () => {
    const n = Date.now();
    const todayKey = timerKey(fileId, n);
    const yesterdayKey = timerKey(fileId, n - 86_400_000);
    const fresh: TimerState = { ms: 0, since: null };
    try {
      localStorage.setItem(todayKey, JSON.stringify(fresh));
      localStorage.removeItem(yesterdayKey);
    } catch {}
    if (onChange) onChange(undefined);
    setTimer({ key: todayKey, t: fresh });
    setNow(n);
    setConfirmReset(false);
  };

  const total = Math.max(0, timer ? timerTotal(timer.t, now) : 0);
  const paused = !running && total > 0;
  const totalSec = Math.floor(total / 1000);
  const formatted = [Math.floor(totalSec / 3600), Math.floor((totalSec % 3600) / 60), totalSec % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");

  const frameBorder = running ? "border-phosphor/80" : paused ? "border-amber/80" : "border-paper/35";
  const digitColor = running ? "text-phosphor" : paused ? "text-amber" : "text-paper/70";

  return (
    <div
      role="group"
      aria-label="File timer"
      className={`inline-flex h-8 shrink-0 items-stretch overflow-hidden border-2 bg-black/25 font-mono text-xs ${frameBorder} ${className}`}
    >
      {/* Recessed clock readout */}
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 tabular-nums select-none ${digitColor}`}
        title={running ? "Timer is running" : paused ? "Timer is paused" : "Timer is stopped"}
      >
        <span
          aria-hidden
          className={`inline-block h-2 w-2 rounded-full ${
            running ? "animate-pulse bg-phosphor" : paused ? "bg-amber" : "border border-paper/45"
          }`}
        />
        <span className="font-semibold tracking-tight">{formatted}</span>
      </span>

      {/* Dedicated Play / Pause button */}
      <button
        type="button"
        onClick={toggle}
        disabled={!timer}
        aria-label={running ? "Pause timer" : paused ? "Resume timer" : "Start timer"}
        title={running ? "Pause timer" : paused ? "Resume timer" : "Start timer"}
        className={`inline-flex w-8 items-center justify-center border-l border-paper/20 transition ${
          running
            ? "bg-phosphor/15 text-phosphor hover:bg-amber hover:text-navy"
            : "text-paper/85 hover:bg-phosphor hover:text-navy"
        }`}
      >
        {running ? (
          <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
            <rect x="3.5" y="2.5" width="3.2" height="11" rx="0.5" />
            <rect x="9.3" y="2.5" width="3.2" height="11" rx="0.5" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M4 2.5L13.5 8L4 13.5V2.5Z" />
          </svg>
        )}
      </button>

      {/* Dedicated Reset button (only when elapsed > 0), with inline confirmation */}
      {total > 0 && (
        confirmReset ? (
          <span className="inline-flex items-center gap-1 border-l border-signal/60 bg-signal/25 px-2 text-[11px] text-paper">
            <span>Reset?</span>
            <button
              type="button"
              onClick={reset}
              className="px-1 font-bold text-phosphor hover:underline"
              aria-label="Confirm reset timer"
            >
              ✓
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="px-0.5 text-paper/80 hover:text-paper"
              aria-label="Cancel reset timer"
            >
              ✕
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            aria-label="Reset timer"
            title="Reset timer to 00:00:00"
            className="inline-flex w-7 items-center justify-center border-l border-paper/20 text-paper/70 transition hover:bg-signal hover:text-white"
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
              <path d="M3 8a5 5 0 1 0 1.4-3.5L3 6" />
              <path d="M3 2.5V6h3.5" />
            </svg>
          </button>
        )
      )}
    </div>
  );
}

function load(fileId: string, now: number) {
  return currentTimer(fileId, now, (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
}
