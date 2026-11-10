import { OUTFITS } from "@/lib/look-fx";

// PXL — the PSUT ACM mascot: a beige retro computer with a green CRT face.
// Drawn as pixel art on a 16×18 grid so it stays crisp at any size.

type Mood = "idle" | "happy" | "think" | "wow";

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
const MOUTHS: Record<Mood, [number, number][]> = {
  idle: [[7, 7], [8, 7], [7, 8], [8, 8]],
  happy: [[6, 7], [9, 7], [7, 8], [8, 8]],
  think: [[7, 8], [8, 8], [9, 8]],
  wow: [[7, 7], [8, 7], [6, 8], [9, 8], [7, 8], [8, 8]],
};

const COLORS: Record<string, string> = {
  K: "var(--color-ink)",
  B: "var(--color-beige)",
  D: "var(--color-beige-dark)",
  S: "var(--color-crt)",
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
      <g className={animate ? "pxl-eyes" : ""} fill="var(--color-phosphor)">
        {EYES.map(([x, y]) => (
          <rect key={`e${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      <g fill="var(--color-phosphor)">
        {MOUTHS[mood].map(([x, y]) => (
          <rect key={`m${x}-${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </g>
      {/* Seasonal and holiday outfits (look-fx.ts): CSS shows today's. */}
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
