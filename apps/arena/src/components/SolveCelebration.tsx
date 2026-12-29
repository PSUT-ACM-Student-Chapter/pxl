"use client";

import { useEffect, useState } from "react";
import { shopItem, type CelebrationKind } from "@/lib/shop-catalog";

const CELEBRATE_EVENT = "pxl:celebrate";

export type CelebrateDetail = {
  itemId?: string | null;
  kind?: CelebrationKind;
  label?: string;
};

/** Trigger a retro AC celebration overlay (listened to by `<SolveCelebrationHost />` in RootLayout). */
export function triggerSolveCelebration(detail: CelebrateDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CelebrateDetail>(CELEBRATE_EVENT, { detail }));
}

type ActiveCelebration = {
  id: number;
  kind: CelebrationKind;
  label: string;
  reducedMotion: boolean;
};

const CONFETTI_PIECES = [
  { left: "8%", delay: "0ms", color: "#0085ca" },
  { left: "16%", delay: "80ms", color: "#3ddc5f" },
  { left: "24%", delay: "40ms", color: "#f2b134" },
  { left: "34%", delay: "120ms", color: "#e0457b" },
  { left: "44%", delay: "60ms", color: "#9a8ae6" },
  { left: "54%", delay: "20ms", color: "#0085ca" },
  { left: "64%", delay: "100ms", color: "#3ddc5f" },
  { left: "74%", delay: "50ms", color: "#f2b134" },
  { left: "84%", delay: "90ms", color: "#e0457b" },
  { left: "92%", delay: "30ms", color: "#0085ca" },
] as const;

const MATRIX_COLS = ["10%", "22%", "35%", "48%", "61%", "74%", "87%"] as const;

const FIREWORK_BURSTS = [
  { left: "22%", top: "24%", color: "#f2b134", delay: "0ms" },
  { left: "50%", top: "18%", color: "#0085ca", delay: "180ms" },
  { left: "78%", top: "26%", color: "#3ddc5f", delay: "320ms" },
] as const;

/**
 * Lightweight, zero-dependency retro AC celebration host rendered once in RootLayout.
 * Strictly respects `prefers-reduced-motion` and keeps a persistent `aria-live` announcer.
 */
export function SolveCelebrationHost() {
  const [active, setActive] = useState<ActiveCelebration | null>(null);

  useEffect(() => {
    let seq = 0;
    let clearTimer: number | null = null;

    const onCelebrate = (e: Event) => {
      const detail = (e as CustomEvent<CelebrateDetail>).detail ?? {};
      let kind = detail.kind;
      if (!kind && detail.itemId) {
        const found = shopItem(detail.itemId);
        if (found?.slot === "celebration") kind = found.effect;
      }
      if (!kind) return;

      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      seq += 1;
      setActive({
        id: seq,
        kind,
        label: detail.label?.trim() || "ACCEPTED!",
        reducedMotion,
      });
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => setActive(null), reducedMotion ? 2200 : 2600);
    };

    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => {
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, []);

  return (
    <>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {active?.label ?? ""}
      </div>
      {active && (
        <div key={active.id} aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
          <div className="absolute top-18 left-1/2 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-[2px] border-[3px] border-line bg-surface px-4 py-2 text-center shadow-[4px_4px_0_0_var(--color-shadow)]">
            <p className="font-pixel text-[10px] leading-relaxed text-title">
              <span className="mr-1.5 text-phosphor">✦</span>
              {active.label}
            </p>
          </div>

          {!active.reducedMotion && active.kind === "confetti" && (
            <div className="absolute inset-x-0 top-0 h-full">
              {CONFETTI_PIECES.map((p, idx) => (
                <span
                  key={idx}
                  className="pxl-celeb-confetti absolute top-0 h-3 w-3 border border-line"
                  style={{ left: p.left, backgroundColor: p.color, animationDelay: p.delay }}
                />
              ))}
            </div>
          )}

          {!active.reducedMotion && active.kind === "fireworks" && (
            <div className="absolute inset-0">
              {FIREWORK_BURSTS.map((b, idx) => (
                <span
                  key={idx}
                  className="pxl-celeb-firework absolute h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-dashed"
                  style={{ left: b.left, top: b.top, borderColor: b.color, animationDelay: b.delay }}
                />
              ))}
            </div>
          )}

          {!active.reducedMotion && active.kind === "matrix" && (
            <div className="absolute inset-0">
              {MATRIX_COLS.map((left, idx) => (
                <span
                  key={idx}
                  className="pxl-celeb-matrix absolute top-0 font-mono text-sm font-bold text-phosphor drop-shadow-[0_0_6px_rgba(61,220,95,0.85)]"
                  style={{ left, animationDelay: `${idx * 90}ms` }}
                >
                  {idx % 2 === 0 ? "AC\n01\n10\nAC" : "01\nAC\n11\n00"}
                </span>
              ))}
            </div>
          )}

          {!active.reducedMotion && active.kind === "zoomies" && (
            <div className="pxl-celeb-zoomies absolute right-0 bottom-16 left-0 flex items-center gap-4 text-3xl">
              <span>🐈‍⬛</span>
              <span>🐈</span>
              <span>🐾</span>
              <span className="border-2 border-line bg-amber px-2 py-1 font-pixel text-[10px] text-console">
                ZOOMIES!
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
}
