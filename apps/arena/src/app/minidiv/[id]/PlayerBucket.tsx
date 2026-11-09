"use client";

import { useEffect, useRef, useState } from "react";
import { rankColor, rankInk } from "@/lib/scoring";

// The Mini Div's players as little pixel people piled in a bucket: one per
// player, shirt in their Codeforces rank colour, the host with a crown.
// Rows fill from the bottom, the middle first, every other row shifted half a
// figure (like bricks). Someone who joins while you watch drops in.

type Player = { userId: string; handle: string; rating: number | null };

const SKIN = ["#f6d2b0", "#e9b98f", "#c98e62", "#a46a43", "#7a4c2e"];
const HAIR = ["#13162b", "#4a2c17", "#8a5a2b", "#d8b25a", "#b0412c", "#5b4b9a"];
const CELL_W = 60;
const CELL_H = 86;

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** A 16×20 pixel person. */
function Figure({ shirt, seed, crown }: { shirt: string; seed: number; crown: boolean }) {
  const skin = SKIN[seed % SKIN.length];
  const hair = HAIR[(seed >> 3) % HAIR.length];
  const longHair = (seed >> 6) % 3 === 0;
  return (
    <svg viewBox="0 -4 16 24" width="44" height="66" shapeRendering="crispEdges" aria-hidden>
      {crown && <path d="M4 -1h1v-2h1v1h1v-2h2v2h1v-1h1v2h1v1h-8z" fill="var(--color-amber)" />}
      <rect x="4" y="1" width="8" height="2" fill={hair} />
      <rect x="4" y="3" width="8" height="6" fill={skin} />
      {longHair && <rect x="3" y="2" width="1" height="6" fill={hair} />}
      {longHair && <rect x="12" y="2" width="1" height="6" fill={hair} />}
      <rect x="6" y="5" width="1" height="1" fill="#13162b" />
      <rect x="9" y="5" width="1" height="1" fill="#13162b" />
      <rect x="7" y="7" width="2" height="1" fill="#13162b" opacity="0.5" />
      <rect x="3" y="9" width="10" height="6" fill={shirt} />
      <rect x="1" y="9" width="2" height="5" fill={shirt} />
      <rect x="13" y="9" width="2" height="5" fill={shirt} />
      <rect x="1" y="14" width="2" height="1" fill={skin} />
      <rect x="13" y="14" width="2" height="1" fill={skin} />
      <rect x="5" y="15" width="2" height="4" fill="#0b1f4b" />
      <rect x="9" y="15" width="2" height="4" fill="#0b1f4b" />
    </svg>
  );
}

/**
 * Spots from the bottom row up, centre first; every other row is shifted half
 * a cell and holds one fewer. Rows are kept narrow for the player count
 * (about √(1.5n) wide), so they pile up in a heap rather than a line.
 */
function layout(n: number, width: number) {
  const fit = Math.max(2, Math.floor(width / CELL_W));
  const cols = Math.min(fit, Math.max(3, Math.ceil(Math.sqrt(n * 1.5))));
  const centerOut = (k: number) => Array.from({ length: k }, (_, i) => i).sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2));
  const left = (width - cols * CELL_W) / 2;
  const spots: { x: number; y: number }[] = [];
  for (let row = 0; spots.length < n; row++) {
    const shifted = row % 2 === 1;
    for (const col of centerOut(shifted ? cols - 1 : cols)) {
      if (spots.length === n) break;
      spots.push({ x: left + col * CELL_W + (shifted ? CELL_W / 2 : 0), y: row * (CELL_H - 22) });
    }
  }
  const rows = spots.length ? Math.round(spots[spots.length - 1].y / (CELL_H - 22)) + 1 : 0;
  return { spots, height: rows * (CELL_H - 22) + 22 };
}

export function PlayerBucket({ players, host }: { players: Player[]; host: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Players already here when the page opened don't fall; later joiners do,
  // and land on top of the pile (arrival order keeps everyone else in place).
  const known = useRef<Set<string> | null>(null);
  const [falling, setFalling] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<string[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ids = players.map((p) => p.userId).join(",");
  useEffect(() => {
    const t = setTimeout(() => {
      const now = ids ? ids.split(",") : [];
      const prev = known.current;
      const fresh = prev ? now.filter((id) => !prev.has(id)) : [];
      known.current = new Set(now);
      setFalling(new Set(fresh));
      setOrder((o) => {
        const still = o.filter((id) => known.current!.has(id));
        return [...still, ...now.filter((id) => !still.includes(id))];
      });
    }, 0);
    return () => clearTimeout(t);
  }, [ids]);

  const byId = new Map(players.map((p) => [p.userId, p]));
  const placed = order.map((id) => byId.get(id)).filter((p): p is Player => Boolean(p));
  const pile = width ? layout(placed.length, width) : null;
  const inner = Math.max(150, (pile?.height ?? 0) + 24);

  return (
    <figure className="mx-auto w-full max-w-2xl" aria-label={`${players.length} player${players.length === 1 ? "" : "s"}: ${players.map((p) => p.handle).join(", ")}`}>
      <style>{`
@keyframes bucket-drop{0%{transform:translateY(calc(var(--fall) * -1))}75%{transform:translateY(3px)}88%{transform:translateY(-4px)}100%{transform:translateY(0)}}
@keyframes bucket-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}
@media (prefers-reduced-motion: reduce){.bucket-fig{animation:none!important}}
`}</style>
      {/* The handle, then the rim and the bucket itself (an SVG trapezoid behind the pile). */}
      <svg viewBox="0 0 100 14" className="mx-auto -mb-1 block h-8 w-1/2 text-ink" preserveAspectRatio="none" aria-hidden>
        <path d="M6 14 C 14 -2, 86 -2, 94 14" fill="none" stroke="currentColor" strokeWidth="3" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="relative z-10 mx-0 h-4 border-[3px] border-line bg-beige" />
      <div className="relative" style={{ height: inner }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
          <path d="M1 0 H99 L93 99 H7 Z" fill="var(--color-sky)" fillOpacity="0.45" stroke="var(--color-ink)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          <path d="M4 30 H96 M5.5 60 H94.5" stroke="var(--color-ink)" strokeOpacity="0.12" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div ref={box} className="absolute bottom-2 left-[9%] right-[9%] top-0 overflow-hidden">
          {players.length === 0 && <p className="absolute inset-x-0 bottom-6 text-center font-term text-lg text-ink/60">empty. be the first one in!</p>}
          {pile &&
            placed.map((p, i) => {
              const spot = pile.spots[i];
              const seed = hash(p.handle);
              const drop = falling.has(p.userId);
              return (
                <div
                  key={p.userId}
                  className="bucket-fig absolute flex flex-col items-center"
                  title={`${p.handle}${p.rating ? ` · ${p.rating}` : ""}${p.handle === host ? " · host" : ""}`}
                  style={
                    {
                      left: spot.x,
                      bottom: spot.y,
                      width: CELL_W,
                      "--fall": `${inner + 60}px`,
                      animation: drop ? "bucket-drop 1.1s cubic-bezier(.3,.6,.4,1) both" : `bucket-bob 2.4s ease-in-out ${(seed % 20) / 10}s infinite`,
                    } as React.CSSProperties
                  }
                >
                  <Figure shirt={p.rating ? rankColor(p.rating) : "#3a3f5c"} seed={seed} crown={p.handle === host} />
                  <span className="max-w-full truncate px-0.5 font-term text-sm leading-none" style={{ color: rankInk(p.rating) }}>
                    {p.handle}
                  </span>
                </div>
              );
            })}
        </div>
      </div>
      <figcaption className="mt-2 text-center font-term text-lg">
        &gt; {players.length} player{players.length === 1 ? "" : "s"} in the bucket
      </figcaption>
    </figure>
  );
}
