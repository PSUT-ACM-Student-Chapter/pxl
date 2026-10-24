// Generated pixel-art avatar: a symmetric 8×8 "space invader" in the chapter's
// palette, derived from the handle so each member always gets the same one.
// (Codeforces userpics are often rate-limited, and this matches the theme.)
// Store cosmetics: an equipped skin recolors it, an equipped frame adds a ring.

import { type Equipped, equippedItem } from "@/lib/store-catalog";

const INKS = ["var(--color-acm)", "var(--color-navy)", "var(--color-grape)", "var(--color-signal)", "var(--color-acm-dark)", "var(--color-crt)"];
const PAPERS = ["var(--color-paper)", "var(--color-sky)", "var(--color-beige)", "var(--color-amber)", "var(--color-phosphor)"];

/** Small deterministic PRNG (FNV-1a seed → mulberry32). */
function rng(seed: string) {
  let h = 0x811c9dc5;
  for (const ch of seed.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sprite(seed: string) {
  const rand = rng(seed);
  const ink = INKS[Math.floor(rand() * INKS.length)];
  let paper = PAPERS[Math.floor(rand() * PAPERS.length)];
  // Dark ink needs a light background.
  if (ink.includes("crt") && paper.includes("phosphor")) paper = PAPERS[0];

  // Rows 1–6, left half (4 columns), mirrored; the middle rows are fuller so it reads as a body.
  const cells: [number, number][] = [];
  for (let y = 1; y <= 6; y++) {
    for (let x = 0; x < 4; x++) {
      const density = y >= 2 && y <= 4 ? 0.62 : 0.42;
      const on = x === 3 && y >= 2 && y <= 4 ? true : rand() < density;
      if (on) cells.push([x, y], [7 - x, y]);
    }
  }
  // Eyes: carve two holes in the face row, symmetric.
  const eyeX = 1 + Math.floor(rand() * 2);
  const eyeY = 2 + Math.floor(rand() * 2);
  const eyes: [number, number][] = [
    [eyeX, eyeY],
    [7 - eyeX, eyeY],
  ];
  const isEye = (x: number, y: number) => eyes.some(([ex, ey]) => ex === x && ey === y);
  return { ink, paper, cells: cells.filter(([x, y]) => !isEye(x, y)), eyes };
}

export function Avatar({ seed, size = 32, label, equipped }: { seed: string; size?: number; label?: string; equipped?: Equipped | null }) {
  const sprited = sprite(seed);
  const skin = equippedItem(equipped, "skin");
  const frame = equippedItem(equipped, "frame");
  const ink = skin?.ink ?? sprited.ink;
  const paper = skin?.paper ?? sprited.paper;
  const eyeFill = skin?.eyes ?? "var(--color-paper)";
  const { cells, eyes } = sprited;
  const svg = (
    <svg
      viewBox="-1 -1 10 10"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="shrink-0 border-2 border-line"
      style={{ background: paper }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={ink} />
      ))}
      {eyes.map(([x, y]) => (
        <rect key={`e${x}-${y}`} x={x} y={y} width={1} height={1} fill={eyeFill} />
      ))}
    </svg>
  );
  if (!frame) return svg;
  const ring = Math.max(2, Math.round(size / 16));
  return (
    <span className="inline-flex shrink-0" style={{ padding: ring, background: frame.ring, boxShadow: frame.glow }} title={frame.name}>
      {svg}
    </span>
  );
}
