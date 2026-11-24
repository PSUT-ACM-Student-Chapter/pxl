"use client";

import { useEffect, useState } from "react";
import { getLiveCode, type LiveCode as Live } from "@/app/lecture-actions";
import type { Portal } from "@/lib/access";

export function LiveCode({
  portal,
  lectureId,
  big = false,
  rotateSeconds,
}: {
  portal: Portal;
  lectureId: string;
  big?: boolean;
  rotateSeconds: number;
}) {
  const [live, setLive] = useState<Live | null>(null);
  const [lost, setLost] = useState(false);
  const [flipsAt, setFlipsAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const load = async () => {
      if (document.hidden) return;
      try {
        const next = await getLiveCode(portal, lectureId);
        if (cancelled) return;
        failures = 0;
        setLive(next);
        setFlipsAt(Date.now() + next.secondsLeft * 1000);
        // Refetch right after the code flips.
        timer = setTimeout(load, next.secondsLeft * 1000 + 300);
      } catch {
        if (cancelled) return;
        // Lecture deleted, access revoked, or offline: stop after a few tries
        // instead of polling forever.
        if (++failures >= 3) setLost(true);
        else timer = setTimeout(load, 5000);
      }
    };
    const onVisible = () => {
      if (!document.hidden && !cancelled) {
        clearTimeout(timer);
        void load();
      }
    };
    void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [portal, lectureId]);

  useEffect(() => {
    // Count down to an absolute deadline: background tabs throttle timers.
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const left = Math.min(rotateSeconds, Math.max(0, Math.ceil((flipsAt - now) / 1000)));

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
