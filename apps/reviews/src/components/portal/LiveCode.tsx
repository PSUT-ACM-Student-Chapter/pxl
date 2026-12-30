"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { getLiveCodeBatch, type LiveCodeBatch } from "@/app/lecture-actions";
import type { Portal } from "@/lib/access";
import { isStaleDeploymentError, STALE_RELOAD_COOLDOWN_MS, tryReloadForStaleDeployment } from "@pxl/ui/stale-action";

export function LiveCode({
  portal,
  lectureId,
  big = false,
  rotateSeconds,
  initial,
}: {
  portal: Portal;
  lectureId: string;
  big?: boolean;
  rotateSeconds: number;
  initial?: LiveCodeBatch;
}) {
  const [batch, setBatch] = useState<LiveCodeBatch | null>(initial ?? null);
  const [skew, setSkew] = useState(() => (initial ? initial.serverNow - Date.now() : 0));
  const [now, setNow] = useState(() => Date.now());
  const [qr, setQr] = useState<string>("");
  const [lost, setLost] = useState(false);
  const loadingRef = useRef(false);
  const failuresRef = useRef(0);

  // Server-adjusted current timestamp so client clock drift doesn't desync the window.
  const serverNow = now + skew;
  const active = batch?.codes.find((c) => c.endsAt > serverNow) ?? null;
  const code = active?.code ?? null;
  const origin = batch?.origin ?? "";

  // Tick every 500 ms for the countdown bar (background tabs throttle timers, so we compare against endsAt).
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Generate the QR SVG locally in the browser whenever the active code rotates.
  useEffect(() => {
    if (!code || !origin) return;
    let cancelled = false;
    void QRCode.toString(`${origin}/j/${code}`, {
      type: "svg",
      margin: 1,
      color: { dark: "#13162b", light: "#f5f0e3" },
    }).then((svg) => {
      if (!cancelled) setQr(svg);
    });
    return () => {
      cancelled = true;
    };
  }, [origin, code]);

  // Only call the server when the pre-fetched 15-minute batch is missing or exhausted.
  useEffect(() => {
    if (active || lost) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout>;
    const refetch = async () => {
      if (document.hidden || loadingRef.current || cancelled) return;
      loadingRef.current = true;
      try {
        const next = await getLiveCodeBatch(portal, lectureId);
        if (cancelled) return;
        failuresRef.current = 0;
        setSkew(next.serverNow - Date.now());
        setBatch(next);
        setNow(Date.now());
      } catch (err) {
        if (cancelled) return;
        if (isStaleDeploymentError(err)) {
          if (!tryReloadForStaleDeployment()) {
            retryTimer = setTimeout(refetch, STALE_RELOAD_COOLDOWN_MS);
          }
          return;
        }
        if (++failuresRef.current >= 3) setLost(true);
        else retryTimer = setTimeout(refetch, 5000);
      } finally {
        loadingRef.current = false;
      }
    };
    const onVisible = () => {
      if (!document.hidden && !cancelled) void refetch();
    };
    void refetch();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, lost, portal, lectureId]);

  const left = active ? Math.min(rotateSeconds, Math.max(0, Math.ceil((active.endsAt - serverNow) / 1000))) : 0;

  if (lost) {
    return (
      <p className="crt px-4 py-3 text-xl">
        ! can&apos;t load the code — this lecture may have been deleted or you were logged out. refresh the page.
      </p>
    );
  }

  if (!active || !qr) return <p className="font-term text-2xl">&gt; generating code<span className="blink">_</span></p>;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className={big ? "w-[min(50vh,80vw)]" : "w-56"} dangerouslySetInnerHTML={{ __html: qr }} />
      <div className={`crt px-4 py-1 tracking-[0.3em] ${big ? "text-8xl" : "text-5xl"}`}>{active.code}</div>
      <div className={`h-3 border-2 border-ink bg-white ${big ? "w-96" : "w-56"}`} aria-label={`${left} seconds left`}>
        <div className="h-full bg-acm transition-[width] duration-1000 ease-linear" style={{ width: `${(left / rotateSeconds) * 100}%` }} />
      </div>
      <p className={`font-term ${big ? "text-3xl" : "text-lg"}`}>new code in {left}s</p>
    </div>
  );
}
