import { OUTFITS } from "@/lib/look-fx";

// PXL — the PSUT ACM mascot: a beige retro computer with a green CRT face.
// Drawn as pixel art on a 16×18 grid merged into per-color SVG paths for minimal DOM size.

type Mood = "idle" | "happy" | "think" | "wow" | "sleep";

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

// Face pixels in screen coordinates [x, y].
const EYES: [number, number][] = [
  [5, 4], [5, 5], [10, 4], [10, 5],
];
// Closed eyes: flat lines.
const SLEEPY_EYES: [number, number][] = [
  [4, 5], [5, 5], [10, 5], [11, 5],
];
const MOUTHS: Record<Mood, [number, number][]> = {
  idle: [[7, 7], [8, 7], [7, 8], [8, 8]],
  happy: [[6, 7], [9, 7], [7, 8], [8, 8]],
  think: [[7, 8], [8, 8], [9, 8]],
  wow: [[7, 7], [8, 7], [6, 8], [9, 8], [7, 8], [8, 8]],
  sleep: [[7, 8], [8, 8]],
};

// PXL's seasonal and holiday outfits (shared with Reviews and psutacm.com):
// every outfit is drawn, and CSS shows today's, so PXL dresses up wherever
// he appears.
// Fixed colors, so PXL looks the same in light and dark mode.
const COLORS: Record<string, string> = {
  K: "#13162b",
  B: "#d9c9a0",
  D: "#a8956a",
  S: "#0f2a1a",
};

const unitPath = (pts: readonly (readonly [number, number])[]) => pts.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("");

function groupByFill(pixels: readonly (readonly [number, number, string])[]) {
  const byFill = new Map<string, string[]>();
  for (const [x, y, fill] of pixels) {
    const cmds = byFill.get(fill) ?? [];
    cmds.push(`M${x} ${y}h1v1h-1z`);
    byFill.set(fill, cmds);
  }
  return [...byFill.entries()].map(([fill, cmds]) => ({ fill, d: cmds.join("") }));
}

const BODY_PATHS = groupByFill(
  BODY.flatMap((row, y) =>
    [...row].flatMap((c, x) => (COLORS[c] ? ([[x, y, COLORS[c]]] as const) : [])),
  ),
);
const EYES_PATH = unitPath(EYES);
const SLEEPY_EYES_PATH = unitPath(SLEEPY_EYES);
const MOUTH_PATHS: Record<Mood, string> = {
  idle: unitPath(MOUTHS.idle),
  happy: unitPath(MOUTHS.happy),
  think: unitPath(MOUTHS.think),
  wow: unitPath(MOUTHS.wow),
  sleep: unitPath(MOUTHS.sleep),
};
const OUTFIT_PATHS = OUTFITS.map((o) => ({ look: o.look, paths: groupByFill(o.pixels) }));

export function Pxl({
  mood = "idle",
  size = 128,
  animate = true,
  className = "",
}: {
  mood?: Mood;
  size?: number;
  animate?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 18"
      width={size}
      height={(size * 18) / 16}
      shapeRendering="crispEdges"
      role="img"
      aria-label="PXL, the PSUT ACM mascot"
      overflow="visible"
      style={{ "--pxl-size": size } as React.CSSProperties}
      className={`pxl ${animate ? "pxl-bob" : ""} ${className}`}
    >
      {BODY_PATHS.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
      <path className={animate && mood !== "sleep" ? "pxl-eyes" : ""} d={mood === "sleep" ? SLEEPY_EYES_PATH : EYES_PATH} fill="#3ddc5f" />
      <path d={MOUTH_PATHS[mood]} fill="#3ddc5f" />
      {OUTFIT_PATHS.map((o) => (
        <g key={o.look} className={`pxl-outfit pxl-outfit-${o.look}`}>
          {o.paths.map((p) => (
            <path key={p.fill} d={p.d} fill={p.fill} />
          ))}
        </g>
      ))}
    </svg>
  );
}
