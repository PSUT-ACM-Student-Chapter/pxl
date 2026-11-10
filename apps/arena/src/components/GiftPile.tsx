"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Gift } from "@/lib/gifts";

// December's gift pile, on its own page (/gifts): every problem the member
// solves this month is a gift box with its code on it. They sit in a heap at
// the bottom of the box; new ones fall in from the top. The browser remembers
// which ones were seen (localStorage), so only new solves fall. While the page
// is open it asks for a Codeforces refresh every 5 minutes.

const REFRESH_MS = 5 * 60_000;

// Ribbon colors, picked per gift: [ribbon, its shade].
const RIBBONS: [string, string][] = [
  ["#b01020", "#7f0d18"],
  ["#1f8a4c", "#14603a"],
  ["#1f6fd1", "#154b8f"],
  ["#e2a514", "#a2730a"],
  ["#7a4bc4", "#55338a"],
  ["#e0457b", "#a52f58"],
  ["#139c9c", "#0c6b6b"],
];

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/**
 * Where each gift sits: rows from the bottom, the middle filling first. Every
 * other row is shifted half a box (like bricks) and holds one gift fewer, so
 * nothing sticks out on the right.
 */
function layout(n: number, width: number) {
  const w = width >= 900 ? 150 : width >= 520 ? 120 : 96;
  const h = Math.round(w * 0.625);
  const cols = Math.max(1, Math.floor((width - 16) / (w + 6)));
  const left = (width - cols * (w + 6)) / 2;
  const rowH = Math.round(h * 0.86);
  const centerOut = (k: number) => Array.from({ length: k }, (_, i) => i).sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2));
  const spots: { x: number; y: number }[] = [];
  for (let row = 0; spots.length < n; row++) {
    const shifted = row % 2 === 1 && cols > 1;
    const order = centerOut(shifted ? cols - 1 : cols);
    for (const col of order) {
      if (spots.length === n) break;
      spots.push({ x: left + col * (w + 6) + (shifted ? (w + 6) / 2 : 0), y: row * rowH });
    }
  }
  const rows = spots.length ? Math.round(spots[spots.length - 1].y / rowH) + 1 : 0;
  return { w, h, height: rows * rowH + h * 0.3, spots };
}

export function GiftPile({ initial, month, handle, preview }: { initial: Gift[]; month: string; handle: string; preview: boolean }) {
  const [gifts, setGifts] = useState(initial);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  // Which gifts are new since this browser last looked: those fall.
  const remember = useCallback(
    (list: Gift[]) => {
      const key = `pxl-gifts-seen:${month}`;
      let seen: string[] | null = null;
      try {
        seen = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify(list.map((g) => g.key)));
      } catch {
        // No storage: nothing falls (it would replay every visit).
      }
      const known = new Set(seen ?? list.map((g) => g.key));
      setFresh(new Set(list.filter((g) => !known.has(g.key)).map((g) => g.key)));
    },
    [month],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    const first = window.setTimeout(() => remember(initial), 0);
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      await fetch(`/api/refresh/${encodeURIComponent(handle)}`, { method: "POST" }).catch(() => {});
      try {
        const data = (await (await fetch(`/api/gifts${preview ? "?preview=1" : ""}`, { cache: "no-store" })).json()) as { active: boolean; gifts: Gift[] };
        if (data.active) {
          setGifts(data.gifts);
          remember(data.gifts);
        }
      } catch {
        // Offline: try again next time.
      }
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    return () => {
      ro.disconnect();
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [initial, handle, preview, remember]);

  const pile = useMemo(() => (width ? layout(gifts.length, width) : null), [gifts.length, width]);
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // New gifts fall one after another, 0.7 s apart (faster when there are many: at most ~8 s in all).
  const queue = gifts.filter((g) => fresh.has(g.key)).map((g) => g.key);
  const step = Math.min(0.7, 8 / Math.max(1, queue.length));
  const height = Math.max(360, (pile?.height ?? 0) + 140);

  return (
    <div ref={box} className="gift-pile relative w-full overflow-hidden" style={{ height }} aria-label={`${gifts.length} gifts`} role="img">
      <style>{`
.gift-pile .gift{position:absolute;bottom:0}
.gift-pile svg{display:block;overflow:visible}
@keyframes gift-drop{0%{transform:translate(0,calc(var(--fall) * -1)) rotate(var(--r))}80%{transform:translate(0,4px) rotate(calc(var(--r) * -1))}90%{transform:translate(0,-6px) rotate(var(--r))}100%{transform:translate(0,0) rotate(var(--r))}}
`}</style>
      {pile &&
        gifts.map((g, i) => {
          const spot = pile.spots[i];
          const tilt = (hash(g.name) % 7) - 3;
          const falls = fresh.has(g.key) && !reduced;
          const style = {
            left: spot.x,
            bottom: spot.y + 8,
            width: pile.w,
            height: pile.h,
            "--r": `${tilt}deg`,
            "--fall": `${height}px`,
            transform: `rotate(${tilt}deg)`,
            animation: falls ? `gift-drop 1.6s cubic-bezier(.3,.6,.4,1) ${(queue.indexOf(g.key) * step).toFixed(2)}s both` : undefined,
          } as React.CSSProperties;
          return (
            <div key={g.key} className="gift" style={style} title={`${g.key.replace("-", "")} · ${g.name}`}>
              <GiftBox code={g.key.replace("-", "")} ribbon={RIBBONS[hash(g.key) % RIBBONS.length]} flip={hash(g.key) % 2 === 1} />
            </div>
          );
        })}
    </div>
  );
}

/**
 * One gift, after the sketch: a black-outlined box, a puffy bow on top with
 * white highlights, ribbon tails draped over the corners, and the problem
 * code handwritten inside. `flip` mirrors the bow and tails for variety.
 */
function GiftBox({ code, ribbon: [main, shade], flip }: { code: string; ribbon: [string, string]; flip: boolean }) {
  const ribbon = { fill: main, stroke: shade, strokeWidth: 2.5, strokeLinejoin: "round" as const };
  const shine = { fill: "none", stroke: "#f2f2f2", strokeWidth: 2.2, strokeLinecap: "round" as const };
  return (
    <svg viewBox="0 0 200 125" width="100%" height="100%">
      <rect x="18" y="44" width="164" height="76" rx="2" fill="var(--color-surface)" stroke="var(--color-ink)" strokeWidth="5" />
      <text
        x="100"
        y="98"
        textAnchor="middle"
        fill="var(--color-ink)"
        fontFamily="var(--font-hand), 'Comic Sans MS', cursive"
        fontSize={code.length > 5 ? 34 : 40}
        textLength={code.length > 5 ? 128 : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {code}
      </text>
      <g transform={flip ? "translate(200 0) scale(-1 1)" : undefined}>
        {/* The long tail over the left corner, hanging down the side. */}
        <path {...ribbon} d="M44,40 C34,38 24,40 18,48 C14,56 13,70 14,96 L16,108 L22,96 L28,104 L30,92 C29,74 28,60 31,52 C34,46 40,44 46,43 Z" />
        <path {...shine} d="M20,58 L19,68 M26,98 L29,103" />
        {/* The short flap over the right corner. */}
        <path {...ribbon} d="M168,42 C175,40 181,42 184,46 L190,58 C189,64 186,66 183,64 C177,58 172,52 168,46 Z" />
        <path {...shine} d="M178,48 L181,55" />
        {/* The bow: two puffy loops and a knot, sitting on the lid. */}
        <path {...ribbon} d="M96,44 C86,38 72,22 62,20 C52,20 46,30 48,44 C50,54 62,58 78,56 C86,55 92,50 96,44 Z" />
        <path {...ribbon} d="M104,44 C114,38 128,20 140,20 C150,22 154,32 152,44 C150,54 138,58 122,56 C114,55 108,50 104,44 Z" />
        <path d="M60,26 C66,36 78,46 90,48 C78,42 68,34 62,24 Z M140,26 C134,36 122,46 110,48 C122,42 132,34 138,24 Z" fill={shade} opacity="0.55" />
        <ellipse cx="100" cy="46" rx="9" ry="8" {...ribbon} />
        <path {...shine} d="M55,30 L53,38 M56,50 C62,54 68,54 72,52 M140,28 C136,34 132,38 126,42 M126,52 C132,52 138,50 142,46 M99,42 L98,46" />
      </g>
    </svg>
  );
}
