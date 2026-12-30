"use client";

import { OUTFITS } from "@pxl/ui/look-fx";

// Deterministic, Kahoot-style unique PXL characters for every tournament player:
// same crisp 16×18 retro-computer mascot as Pxl.tsx, but each player gets their
// own chassis color, CRT phosphor tint, and pixel hat/accessory based on their
// handle, plus optional crown for #1 seed / champion and seasonal outfits.

export type PlayerPxlMood = "idle" | "happy" | "think" | "wow" | "sleep";

const BODY = [
  "..KKKKKKKKKKKK..",
  ".KBBBBBBBBBBBBK.",
  ".KBKKKKKKKKKKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKSSSSSSSSKBK.",
  ".KBKKKKKKKKKKBK.",
  ".KBBBBBBBBBBBBK.",
  ".KBBBBBBBKKKBBK.",
  ".KBBBBBBBBBBBBK.",
  ".KDDDDDDDDDDDDK.",
  "..KKKKKKKKKKKK..",
  "....K......K....",
  "....K......K....",
  "...KK.....KK....",
];

const EYES: [number, number][] = [
  [5, 4], [5, 5], [10, 4], [10, 5],
];
const SLEEPY_EYES: [number, number][] = [
  [4, 5], [5, 5], [10, 5], [11, 5],
];
const MOUTHS: Record<PlayerPxlMood, [number, number][]> = {
  idle: [[7, 7], [8, 7], [7, 8], [8, 8]],
  happy: [[6, 7], [9, 7], [7, 8], [8, 8]],
  think: [[7, 8], [8, 8], [9, 8]],
  wow: [[7, 7], [8, 7], [6, 8], [9, 8], [7, 8], [8, 8]],
  sleep: [[7, 8], [8, 8]],
};

// 8 distinct chassis palettes [body, dark-trim, screen-bg, phosphor-face]
const PALETTES: [string, string, string, string][] = [
  ["#d9c9a0", "#a8956a", "#0f2a1a", "#3ddc5f"], // Classic PXL
  ["#8fd3e8", "#4e9ab5", "#0c2238", "#5ef2ff"], // Glacier Cyan
  ["#f4a6b8", "#c26c82", "#2b1020", "#ff85c0"], // Sakura Pink
  ["#f5c469", "#c28c32", "#291c08", "#ffe066"], // Arcade Gold
  ["#b8a4e8", "#7d64b8", "#1a1130", "#c79bff"], // Grape Synth
  ["#98e0b0", "#55a874", "#0c2818", "#6eff9b"], // Retro Mint
  ["#f29b7e", "#c26346", "#2c140e", "#ff9e7d"], // Coral CRT
  ["#b7c4d6", "#7a8aa3", "#111827", "#7dd3fc"], // Steel Blue
];

// Pixel accessories drawn above/around the chassis [x, y, color]
type Pixel = [number, number, string];
const ACCESSORIES: Pixel[][] = [
  // 0: Antenna
  [[7, -1, "#13162b"], [8, -1, "#13162b"], [7, -2, "#13162b"], [7, -3, "#d7263d"], [8, -3, "#f2b134"]],
  // 1: Headphones
  [[0, 4, "#d7263d"], [0, 5, "#d7263d"], [0, 6, "#d7263d"], [15, 4, "#d7263d"], [15, 5, "#d7263d"], [15, 6, "#d7263d"], [3, -1, "#13162b"], [4, -1, "#13162b"], [5, -1, "#13162b"], [6, -1, "#13162b"], [7, -1, "#13162b"], [8, -1, "#13162b"], [9, -1, "#13162b"], [10, -1, "#13162b"], [11, -1, "#13162b"], [12, -1, "#13162b"]],
  // 2: Baseball cap
  [[4, -1, "#0085ca"], [5, -1, "#0085ca"], [6, -1, "#0085ca"], [7, -1, "#0085ca"], [8, -1, "#0085ca"], [9, -1, "#0085ca"], [10, -1, "#0085ca"], [11, -1, "#0085ca"], [12, -1, "#005f91"], [13, -1, "#005f91"], [5, -2, "#0085ca"], [6, -2, "#0085ca"], [7, -2, "#f5f0e3"], [8, -2, "#0085ca"], [9, -2, "#0085ca"], [10, -2, "#0085ca"]],
  // 3: Wizard hat
  [[3, -1, "#5b4b9a"], [4, -1, "#5b4b9a"], [5, -1, "#5b4b9a"], [6, -1, "#5b4b9a"], [7, -1, "#f2b134"], [8, -1, "#f2b134"], [9, -1, "#5b4b9a"], [10, -1, "#5b4b9a"], [11, -1, "#5b4b9a"], [12, -1, "#5b4b9a"], [5, -2, "#5b4b9a"], [6, -2, "#5b4b9a"], [7, -2, "#5b4b9a"], [8, -2, "#5b4b9a"], [9, -2, "#5b4b9a"], [10, -2, "#5b4b9a"], [6, -3, "#5b4b9a"], [7, -3, "#5b4b9a"], [8, -3, "#5b4b9a"], [7, -4, "#f2b134"]],
  // 4: Pixel shades (cool visor)
  [[4, 4, "#13162b"], [5, 4, "#13162b"], [6, 4, "#13162b"], [7, 4, "#13162b"], [8, 4, "#13162b"], [9, 4, "#13162b"], [10, 4, "#13162b"], [11, 4, "#13162b"], [5, 4, "#5ef2ff"], [10, 4, "#5ef2ff"]],
  // 5: Sprout leaf
  [[7, -1, "#2f9e44"], [8, -1, "#2f9e44"], [6, -2, "#3ddc5f"], [7, -2, "#2f9e44"], [9, -2, "#3ddc5f"], [10, -2, "#3ddc5f"]],
  // 6: Halo
  [[5, -2, "#f2b134"], [6, -2, "#ffe066"], [7, -2, "#ffe066"], [8, -2, "#ffe066"], [9, -2, "#ffe066"], [10, -2, "#f2b134"]],
  // 7: Party / Arcade bow
  [[6, -1, "#d7263d"], [7, -1, "#f2b134"], [8, -1, "#f2b134"], [9, -1, "#d7263d"], [5, -2, "#d7263d"], [10, -2, "#d7263d"]],
];

const CROWN: Pixel[] = [
  [4, -1, "#f2b134"], [5, -1, "#f2b134"], [6, -1, "#f2b134"], [7, -1, "#f2b134"], [8, -1, "#f2b134"], [9, -1, "#f2b134"], [10, -1, "#f2b134"], [11, -1, "#f2b134"],
  [4, -2, "#ffe066"], [5, -2, "#f2b134"], [7, -2, "#d7263d"], [8, -2, "#d7263d"], [10, -2, "#f2b134"], [11, -2, "#ffe066"],
  [4, -3, "#ffe066"], [7, -3, "#ffe066"], [8, -3, "#ffe066"], [11, -3, "#ffe066"],
];

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function playerPxlAccent(seed: string): string {
  const h = hashSeed(seed);
  return PALETTES[h % PALETTES.length][0];
}

export function PlayerPxl({
  seed,
  mood = "idle",
  size = 44,
  crown = false,
  animate = true,
  className = "",
}: {
  seed: string;
  mood?: PlayerPxlMood;
  size?: number;
  crown?: boolean;
  animate?: boolean;
  className?: string;
}) {
  const h = hashSeed(seed);
  const [body, dark, screen, phosphor] = PALETTES[h % PALETTES.length];
  const accessory = crown ? CROWN : ACCESSORIES[(h >> 4) % ACCESSORIES.length];
  const colors: Record<string, string> = { K: "#13162b", B: body, D: dark, S: screen };

  return (
    <svg
      viewBox="0 -4 16 22"
      width={size}
      height={(size * 22) / 16}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`${seed} PXL avatar`}
      overflow="visible"
      className={`shrink-0 ${animate ? "pxl-bob" : ""} ${className}`}
    >
      {BODY.flatMap((row, y) =>
        [...row].map((c, x) =>
          colors[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[c]} /> : null,
        ),
      )}
      <g className={animate && mood !== "sleep" ? "pxl-eyes" : ""} fill={phosphor}>
        {(mood === "sleep" ? SLEEPY_EYES : EYES).map(([x, y]) => (
          <rect key={`e${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      <g fill={phosphor}>
        {MOUTHS[mood].map(([x, y]) => (
          <rect key={`m${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      {/* Seasonal outfit layer (CSS automatically reveals today's holiday/season look) */}
      {OUTFITS.map((o) => (
        <g key={o.look} className={`pxl-outfit pxl-outfit-${o.look}`}>
          {o.pixels.map(([x, y, fill], i) => (
            <rect key={i} x={x} y={y} width={1} height={1} fill={fill} />
          ))}
        </g>
      ))}
      {/* Player's unique accessory or champion crown */}
      <g>
        {accessory.map(([x, y, fill], i) => (
          <rect key={`acc-${i}`} x={x} y={y} width={1} height={1} fill={fill} />
        ))}
      </g>
    </svg>
  );
}
