"use client";

import { useEffect, useState } from "react";
import { getLiveCode, type LiveCode as Live } from "@/app/lecture-actions";
import type { Portal } from "@/lib/access";

export function LiveCode({
  portal,
  lectureId,
  big = false,
  rotateSeconds,
  initial = null,
  closesInMs = null,
}: {
  portal: Portal;
  lectureId: string;
  big?: boolean;
  rotateSeconds: number;
  initial?: Live | null;
  /** Milliseconds until the review window closes (server-computed to avoid client clock skew). */
  closesInMs?: number | null;
}) {
  const [live, setLive] = useState<Live | null>(initial);
  const [closed, setClosed] = useState(() => closesInMs !== null && closesInMs <= 0);
  const [lost, setLost] = useState(false);
  const [flipsAt, setFlipsAt] = useState(() => (initial ? Date.now() + initial.secondsLeft * 1000 : 0));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (closed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const deadline = closesInMs !== null ? Date.now() + closesInMs : null;

    const isPastClose = () => deadline !== null && Date.now() >= deadline;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (cancelled || document.visibilityState !== "visible") return;
      if (isPastClose()) {
        timer = setTimeout(() => setClosed(true), 0);
        return;
      }
      timer = setTimeout(load, ms);
    };

    const load = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (isPastClose()) {
        setClosed(true);
        return;
      }
      try {
        const next = await getLiveCode(portal, lectureId);
        if (cancelled) return;
        if (!next) {
          setClosed(true);
          return;
        }
        failures = 0;
        setLive(next);
        setFlipsAt(Date.now() + next.secondsLeft * 1000);
        // Refetch right after the code flips.
        schedule(next.secondsLeft * 1000 + 300);
      } catch {
        if (cancelled) return;
        // Lecture deleted, access revoked, or offline: stop after a few tries
        // instead of polling forever.
        if (++failures >= 3) setLost(true);
        else schedule(5000);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (isPastClose()) setClosed(true);
        else load();
      } else {
        clearTimeout(timer);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (initial && initial.secondsLeft > 2) schedule(initial.secondsLeft * 1000 + 300);
    else load();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [portal, lectureId, initial, closesInMs, closed]);

  useEffect(() => {
    if (closed || lost) return;
    // Count down to an absolute deadline: background tabs throttle timers.
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [closed, lost]);

  const left = Math.min(rotateSeconds, Math.max(0, Math.ceil((flipsAt - now) / 1000)));

  if (closed) {
    return <p className={`crt px-4 py-3 ${big ? "text-4xl" : "text-2xl"}`}>REVIEWS CLOSED</p>;
  }

  if (lost) {
    return (
      <p className="crt px-4 py-3 text-xl">
        ! can&apos;t load the code — this lecture may have been deleted or you were logged out. refresh the page.
      </p>
    );
  }

  if (!live) return <p className="font-term text-2xl">&gt; generating code<span className="blink">_</span></p>;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className={big ? "w-[min(50vh,80vw)]" : "w-56"} dangerouslySetInnerHTML={{ __html: live.qr }} />
      <div className={`crt px-4 py-1 tracking-[0.3em] ${big ? "text-8xl" : "text-5xl"}`}>{live.code}</div>
      <div className={`h-3 border-2 border-ink bg-white ${big ? "w-96" : "w-56"}`} aria-label={`${left} seconds left`}>
        <div className="h-full bg-acm transition-[width] duration-1000 ease-linear" style={{ width: `${(left / rotateSeconds) * 100}%` }} />
      </div>
      <p className={`font-term ${big ? "text-3xl" : "text-lg"}`}>new code in {left}s</p>
    </div>
  );
}
