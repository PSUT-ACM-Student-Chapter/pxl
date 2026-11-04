"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

// December's gift pile: every problem the member solves this month is a gift
// box with its problem code on it, drawn like a sketch. New ones fall from the
// top and land on the pile along the bottom of the screen (in front of the
// page but click-through, at most a fifth of the screen high), so by the end
// of the month there's a heap. Gifts they've already seen just sit there.
// The browser remembers which ones (localStorage); the server only says what
// was solved (/api/gifts). Follows the seasonal effects switch.

type Gift = { key: string; name: string; at: number };

const REFRESH_MS = 5 * 60_000;

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** Where each gift sits: rows from the bottom, the middle filling first, every other row shifted like bricks. */
function layout(n: number, width: number, height: number) {
  // Boxes are drawn 3:2 (GiftBox's 120×80); they shrink as the pile grows.
  let w = 78;
  let h = Math.round(w / 1.5);
  const fits = (bw: number, bh: number) => {
    const cols = Math.max(1, Math.floor((width - 16) / (bw + 4)));
    return { cols, rows: Math.ceil(n / cols), ok: Math.ceil(n / cols) * (bh - 4) <= height * 0.2 };
  };
  let f = fits(w, h);
  while (!f.ok && w > 26) {
    w -= 4;
    h = Math.round(w / 1.5);
    f = fits(w, h);
  }
  const { cols } = f;
  const order = Array.from({ length: cols }, (_, i) => i).sort((a, b) => Math.abs(a - (cols - 1) / 2) - Math.abs(b - (cols - 1) / 2));
  const left = (width - cols * (w + 4)) / 2;
  return {
    w,
    h,
    spots: Array.from({ length: n }, (_, i) => {
      const row = Math.floor(i / cols);
      const col = order[i % cols];
      return { x: left + col * (w + 4) + (row % 2 ? (w + 4) / 2 : 0), y: row * (h - 4) };
    }),
  };
}

export function GiftPile({ handle, on: initiallyOn }: { handle: string; on: boolean }) {
  // The seasonal effects switch (the ❄ button in the corner) hides and shows the pile too.
  const [on, setOn] = useState(initiallyOn);
  useEffect(() => {
    const flip = (e: Event) => setOn(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener("pxl:fx", flip);
    return () => window.removeEventListener("pxl:fx", flip);
  }, []);
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [month, setMonth] = useState("");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Admins can preview outside December with ?gifts=preview (kept for the tab).
  const preview = useCallback(() => {
    try {
      if (new URLSearchParams(location.search).get("gifts") === "preview") sessionStorage.setItem("pxl-gifts-preview", "1");
      return sessionStorage.getItem("pxl-gifts-preview") === "1";
    } catch {
      return false;
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/gifts${preview() ? "?preview=1" : ""}`, { cache: "no-store" });
      const data = (await r.json()) as { active: boolean; month?: string; gifts: Gift[] };
      if (!data.active || !data.month) return setGifts([]);
      const key = `pxl-gifts-seen:${data.month}`;
      let seen: string[] = [];
      try {
        seen = JSON.parse(localStorage.getItem(key) ?? "[]");
      } catch {
        // No storage: everything counts as seen, so nothing replays.
        seen = data.gifts.map((g) => g.key);
      }
      const known = new Set(seen);
      setFresh(new Set(data.gifts.filter((g) => !known.has(g.key)).map((g) => g.key)));
      setMonth(data.month);
      setGifts(data.gifts);
      try {
        localStorage.setItem(key, JSON.stringify(data.gifts.map((g) => g.key)));
      } catch {
        // Fine: they'd just fall again next time.
      }
    } catch {
      // Offline or signed out: no gifts this time.
    }
  }, [preview]);

  useEffect(() => {
    if (!on) return;
    const measure = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", measure);
    const first = window.setTimeout(() => {
      measure();
      void load();
    }, 0);
    // A new accepted problem shows up after the next refresh from Codeforces (at most every 5 minutes per member).
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      await fetch(`/api/refresh/${encodeURIComponent(handle)}`, { method: "POST" }).catch(() => {});
      await load();
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [on, handle, load]);

  const pile = useMemo(() => (size.w ? layout(gifts.length, size.w, size.h) : null), [gifts.length, size]);
  if (!on || !pile || !gifts.length) return null;

  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // New gifts fall one after another, 0.7 s apart (faster when there are many: the shower lasts at most ~8 s).
  const queue = gifts.filter((g) => fresh.has(g.key)).map((g) => g.key);
  const step = Math.min(0.7, 8 / Math.max(1, queue.length));
  return (
    <div aria-hidden className="gift-pile" data-month={month}>
      <style>{`
.gift-pile{position:fixed;inset:0;z-index:25;overflow:hidden;pointer-events:none}
@media (max-width:767px){.gift-pile{bottom:calc(var(--lookfx-bottom,12px) - 12px)}}
.gift{position:absolute;bottom:0}
.gift svg{display:block;overflow:visible}
@keyframes gift-drop{0%{transform:translate(0,-110vh) rotate(var(--r))}80%{transform:translate(0,4px) rotate(calc(var(--r) * -1))}90%{transform:translate(0,-6px) rotate(var(--r))}100%{transform:translate(0,0) rotate(var(--r))}}
:root:has(.ide-workspace) .gift-pile{display:none}
`}</style>
      {gifts.map((g, i) => {
        const spot = pile.spots[i];
        const tilt = (hash(g.name) % 9) - 4;
        const falls = fresh.has(g.key) && !reduced;
        const style = {
          left: spot.x,
          bottom: spot.y,
          width: pile.w,
          height: pile.h,
          "--r": `${tilt}deg`,
          transform: `rotate(${tilt}deg)`,
          animation: falls ? `gift-drop 1.6s cubic-bezier(.3,.6,.4,1) ${(queue.indexOf(g.key) * step).toFixed(2)}s both` : undefined,
        } as React.CSSProperties;
        return (
          <div key={g.key} className="gift" style={style}>
            <GiftBox code={g.key.replace("-", "")} seed={hash(g.key)} />
          </div>
        );
      })}
    </div>
  );
}

/** A small deterministic jitter, so every box is drawn a little differently (by hand). */
function jitter(seed: number, i: number, amount: number) {
  const x = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * amount;
}

/**
 * One gift, drawn like a sketch: a wobbly outlined box, its lid a line that
 * sticks out on both sides, the problem code written big inside, and either
 * a red bow on top or blue sparkles on the corners.
 */
function GiftBox({ code, seed }: { code: string; seed: number }) {
  const j = (i: number, a = 2.5) => jitter(seed, i, a);
  // Box corners (viewBox 120×80, the lid at y≈14).
  const tl = [10 + j(1), 18 + j(2)];
  const tr = [106 + j(3), 17 + j(4)];
  const br = [108 + j(5), 74 + j(6)];
  const bl = [12 + j(7), 77 + j(8)];
  const box = `M${tl} L${tr} L${br} L${bl} Z`;
  const lid = `M${4 + j(9)},${14 + j(10, 1.5)} Q60,${12 + j(11, 2)} ${116 + j(12)},${14 + j(13, 1.5)}`;
  const bow = seed % 2 === 0;
  const star = (x: number, y: number, s: number) =>
    `M${x},${y - s} L${x + s * 0.3},${y - s * 0.3} L${x + s},${y} L${x + s * 0.3},${y + s * 0.3} L${x},${y + s} L${x - s * 0.3},${y + s * 0.3} L${x - s},${y} L${x - s * 0.3},${y - s * 0.3} Z`;
  return (
    <svg viewBox="0 0 120 80" width="100%" height="100%" strokeLinecap="round" strokeLinejoin="round">
      <path d={box} fill="var(--color-surface)" stroke="var(--color-ink)" strokeWidth="4.5" />
      <path d={lid} fill="none" stroke="var(--color-ink)" strokeWidth="5" />
      <text
        x="59"
        y="56"
        textAnchor="middle"
        fill="var(--color-ink)"
        fontFamily="var(--font-hand), 'Comic Sans MS', cursive"
        fontSize={code.length > 5 ? 26 : 32}
        textLength={code.length > 4 ? 76 : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {code}
      </text>
      {bow ? (
        // Two loops meeting on the lid.
        <path
          d={`M60,13 C${48 + j(14)},6 ${30 + j(15)},-6 ${36 + j(16)},-10 C${44 + j(17)},-15 ${56 + j(18)},0 60,13 C${66 + j(19)},0 ${74 + j(20)},-12 ${82 + j(21)},-8 C${88 + j(22)},-3 ${74 + j(23)},6 60,13`}
          fill="none"
          stroke="#e01b2f"
          strokeWidth="3.5"
        />
      ) : (
        <g fill="#38c4f2" stroke="#38c4f2" strokeWidth="1.5">
          <path d={star(14, 14, 7)} />
          <path d={star(92 + j(24, 4), 12, 6)} />
          <path d={star(108, 72, 7)} />
        </g>
      )}
    </svg>
  );
}
