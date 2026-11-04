"use client";

import { useEffect, useState } from "react";
import type { Gift } from "@/lib/gifts";

// December, on every page: gifts falling with the snowflakes, behind the page.
// Each carries one of the member's solved problem codes, drawn like the first
// sketch (wobbly box, red bow or blue sparkles). The more they solve this
// month, the more fall: one per solve, up to MAX. Follows the ❄ effects
// switch; none with reduced motion or in the IDE. The pile of all of them is
// on /gifts.

const MAX = 30;

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export function FallingGifts({ on: initiallyOn }: { on: boolean }) {
  const [on, setOn] = useState(initiallyOn);
  const [codes, setCodes] = useState<string[]>([]);

  // The ❄ button in the corner turns these off and on with the snowflakes.
  useEffect(() => {
    const flip = (e: Event) => setOn(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener("pxl:fx", flip);
    return () => window.removeEventListener("pxl:fx", flip);
  }, []);

  useEffect(() => {
    if (!on) return;
    let alive = true;
    // Admins can preview outside December with ?gifts=preview (kept for the tab).
    let preview = false;
    try {
      if (new URLSearchParams(location.search).get("gifts") === "preview") sessionStorage.setItem("pxl-gifts-preview", "1");
      preview = sessionStorage.getItem("pxl-gifts-preview") === "1";
    } catch {
      // No storage: no preview.
    }
    fetch(`/api/gifts${preview ? "?preview=1" : ""}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ active: boolean; gifts: Gift[] }>)
      .then((d) => alive && setCodes(d.active ? d.gifts.map((g) => g.key.replace("-", "")) : []))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [on]);

  if (!on || !codes.length) return null;
  // One falling gift per solve (newest first), up to MAX.
  const falling = codes.slice(-MAX).reverse();
  return (
    <div aria-hidden className="falling-gifts">
      <style>{`
.falling-gifts{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.falling-gift{position:absolute;top:-60px;animation:gift-fall linear infinite}
.falling-gift>div{animation:gift-sway 5s ease-in-out infinite alternate}
@keyframes gift-fall{to{transform:translateY(calc(100vh + 120px))}}
@keyframes gift-sway{from{transform:translateX(calc(var(--sway) * -.5)) rotate(-10deg)}to{transform:translateX(calc(var(--sway) * .5)) rotate(10deg)}}
@media (prefers-reduced-motion:reduce){.falling-gifts{display:none}}
:root:has(.ide-workspace) .falling-gifts{display:none}
`}</style>
      {falling.map((code, i) => {
        const h = hash(`${code}:${i}`);
        const width = 54 + (h % 18);
        const duration = 16 + (h % 13);
        return (
          <span
            key={`${code}-${i}`}
            className="falling-gift"
            style={{
              left: `${(h % 1000) / 10}%`,
              width,
              height: Math.round(width / 1.5),
              animationDuration: `${duration}s`,
              animationDelay: `-${(h >> 3) % duration}s`,
            }}
          >
            <div style={{ width: "100%", height: "100%", ["--sway" as string]: `${20 + (h % 30)}px`, animationDelay: `-${h % 5}s` }}>
              <SketchGift code={code} seed={h} />
            </div>
          </span>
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
function SketchGift({ code, seed }: { code: string; seed: number }) {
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
