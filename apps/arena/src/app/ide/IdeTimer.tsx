"use client";

import { useEffect, useRef, useState } from "react";
import { currentTimer, timerKey, timerTotal, toggleTimer, type TimerState } from "@/lib/ide";

// The same file in PXL Arena (src/app/ide/IdeTimer.tsx) and the PXL IDE
// (src/components/IdeTimer.tsx): keep the two in step.

export const AUTO_TIMER_KEY = "pxl-ide:auto-timer";

/**
 * ⏱ start/stop for the open file, showing today's total (Amman day). Kept in
 * this browser's localStorage only, so it survives a reload and never needs
 * the network. shortcut: a stretch running past midnight counts on the day it
 * started (currentTimer); split it at midnight if anyone asks.
 */
export function IdeTimer({ fileId, className = "", startSignal = 0 }: { fileId: string; className?: string; startSignal?: number }) {
  const [timer, setTimer] = useState<{ key: string; t: TimerState } | null>(null);
  const [now, setNow] = useState(0);
  const seenSignal = useRef(startSignal);

  useEffect(() => {
    const id = setTimeout(() => {
      const n = Date.now();
      setTimer(load(fileId, n));
      setNow(n);
    }, 0);
    return () => clearTimeout(id);
  }, [fileId]);

  const running = timer?.t.since != null;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  // Allow parent IDE to start the timer (e.g. from the "Start timer?" prompt or auto-start on new file).
  useEffect(() => {
    if (!startSignal || startSignal === seenSignal.current) return;
    seenSignal.current = startSignal;
    const id = setTimeout(() => {
      const n = Date.now();
      const { key, t } = load(fileId, n);
      if (t.since !== null) return;
      const next = toggleTimer(t, n);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
      setTimer({ key, t: next });
      setNow(n);
    }, 0);
    return () => clearTimeout(id);
  }, [startSignal, fileId]);

  const toggle = () => {
    const n = Date.now();
    // Starting picks up today's total (the day may have changed); stopping adds to the day it started.
    const { key, t } = running && timer ? timer : load(fileId, n);
    const next = toggleTimer(t, n);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage blocked (private mode): the timer still runs until the page closes.
    }
    // Stopping yesterday's stretch after midnight: show today's total again.
    setTimer(next.since === null && key !== timerKey(fileId, n) ? load(fileId, n) : { key, t: next });
    setNow(n);
  };

  const total = timer ? timerTotal(timer.t, now) : 0;
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!timer}
      aria-pressed={running}
      title={`${running ? "Stop" : "Start"} the timer: today's time on this file, kept in this browser only`}
      className={className}
    >
      {running ? "■" : "⏱"} {new Date(total).toISOString().slice(11, 19)}
    </button>
  );
}

function load(fileId: string, now: number) {
  return currentTimer(fileId, now, (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null; // Storage blocked: start from zero.
    }
  });
}
