import { OUTFITS } from "@/lib/look-fx";

// PXL — the PSUT ACM mascot: a beige retro computer with a green CRT face.
// Drawn as pixel art on a 16×18 grid so it stays crisp at any size.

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
      {BODY.flatMap((row, y) =>
        [...row].map((c, x) =>
          COLORS[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={COLORS[c]} /> : null,
        ),
      )}
      <g className={animate && mood !== "sleep" ? "pxl-eyes" : ""} fill="#3ddc5f">
        {(mood === "sleep" ? SLEEPY_EYES : EYES).map(([x, y]) => (
          <rect key={`e${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      <g fill="#3ddc5f">
        {MOUTHS[mood].map(([x, y]) => (
          <rect key={`m${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      {OUTFITS.map((o) => (
        <g key={o.look} className={`pxl-outfit pxl-outfit-${o.look}`}>
          {o.pixels.map(([x, y, fill], i) => (
            <rect key={i} x={x} y={y} width={1} height={1} fill={fill} />
          ))}
        </g>
      ))}
    </svg>
  );
}
