"use client";

import { useEffect, useState } from "react";
import type { Gift } from "@/lib/gifts";

// December, on every page: gifts falling with the snowflakes, behind the page.
// Each carries one of the member's solved problem codes in handwriting, on a
// box dressed one of three ways (a red bow, a wreath and garland with lights,
// or blue snowflakes), after the falling-gifts sketch. The more they solve this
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

const INK = "var(--color-ink)";
const HAND = "var(--font-hand), 'Comic Sans MS', cursive";

/** A snowflake burst: strokes through one point (and a darker, smaller one on top when `dark`). */
function Flake({ x, y, r, dark = false }: { x: number; y: number; r: number; dark?: boolean }) {
  const arms = (len: number) =>
    [0, 30, 60, 90, 120, 150].map((a) => {
      const t = (a * Math.PI) / 180;
      return `M${(x - Math.cos(t) * len).toFixed(1)},${(y - Math.sin(t) * len).toFixed(1)} L${(x + Math.cos(t) * len).toFixed(1)},${(y + Math.sin(t) * len).toFixed(1)}`;
    }).join(" ");
  return (
    <>
      <path d={arms(r)} stroke="#12a4d9" strokeWidth="4" strokeLinecap="round" />
      {dark && <path d={arms(r * 0.6)} stroke="#08559a" strokeWidth="3.5" strokeLinecap="round" />}
    </>
  );
}

/** Little lights on the greenery: red, yellow, white and blue dots. */
function Lights({ dots }: { dots: [number, number][] }) {
  const colors = ["#e0233a", "#f2c21b", "#ffffff", "#2aa8e0"];
  return (
    <>
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="2" fill={colors[i % colors.length]} />
      ))}
    </>
  );
}

/**
 * One falling gift, after the sketch: a clean black box with the problem code
 * handwritten inside, dressed one of three ways: a red ribbon bow, a wreath
 * and garland with lights, or blue snowflakes.
 */
function SketchGift({ code, seed }: { code: string; seed: number }) {
  const look = seed % 3;
  return (
    <svg viewBox="0 0 200 125" width="100%" height="100%" strokeLinecap="round" strokeLinejoin="round">
      <rect x="14" y="40" width="172" height="78" rx="3" fill="var(--color-surface)" stroke={INK} strokeWidth="7" />
      <text x="100" y="94" textAnchor="middle" fill={INK} fontFamily={HAND} fontSize={code.length > 5 ? 36 : 42} textLength={code.length > 5 ? 130 : undefined} lengthAdjust="spacingAndGlyphs">
        {code}
      </text>
      {look === 0 && (
        // A red ribbon bow on the lid, its ends trailing along the top.
        <g fill="none" stroke="#d10000" strokeWidth="6">
          <path d="M98,40 C90,28 72,6 58,10 C46,14 50,30 66,36 C76,40 88,40 98,42" />
          <path d="M102,40 C112,26 132,8 146,10 C156,12 154,28 138,34 C126,40 112,40 102,42" />
          <path d="M96,44 C82,40 70,34 60,38 C52,40 48,48 46,56" />
          <path d="M104,44 C118,50 128,56 138,50 C146,44 152,46 158,50" />
          <circle cx="100" cy="42" r="6" fill="#b80000" stroke="none" />
        </g>
      )}
      {look === 1 && (
        // A wreath with a little red bow on the top-left corner, a garland over the top-right one.
        <>
          <circle cx="28" cy="44" r="15" fill="none" stroke="#0a8a3a" strokeWidth="11" />
          <circle cx="28" cy="44" r="15" fill="none" stroke="#0b6b2f" strokeWidth="4" strokeDasharray="6 7" />
          <path d="M20,30 C14,24 14,34 22,32 C30,30 34,24 36,30 C38,36 28,34 22,32" fill="none" stroke="#b0102c" strokeWidth="3.5" />
          <Lights dots={[[16, 40], [22, 56], [34, 58], [42, 46], [38, 36], [18, 50], [30, 30]]} />
          <path d="M150,34 C164,38 178,50 190,70" fill="none" stroke="#0a8a3a" strokeWidth="15" />
          <path d="M152,34 C166,40 178,52 188,68" fill="none" stroke="#0b6b2f" strokeWidth="5" strokeDasharray="7 6" />
          <Lights dots={[[154, 32], [162, 40], [170, 42], [176, 50], [182, 58], [186, 66], [166, 34], [180, 46]]} />
        </>
      )}
      {look === 2 && (
        // Blue snowflakes on the corners, with flurries around them.
        <>
          <Flake x={16} y={42} r={13} dark />
          <Flake x={164} y={38} r={15} />
          <Flake x={14} y={116} r={12} />
          <Flake x={182} y={114} r={12} />
          <Flake x={176} y={102} r={6} dark />
          {[[44, 30], [52, 36], [62, 26], [10, 92], [18, 98], [8, 82], [48, 118], [58, 122], [130, 118], [142, 120], [138, 104], [190, 84], [186, 96]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="2.4" fill="#12a4d9" />
          ))}
        </>
      )}
    </svg>
  );
}
