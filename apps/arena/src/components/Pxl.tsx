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

// What PXL wears for each season and holiday (src/lib/looks.ts): pixel rows
// placed at [x, y], some above his head (negative y; the SVG doesn't clip
// them). Every outfit is drawn, and CSS shows today's, so PXL dresses up
// wherever he appears.
const OUTFIT_ROWS: Record<string, { at: [number, number]; rows: string[] }[]> = {
  // A leaf that landed on his head.
  fall: [{ at: [8, -3], rows: ["...O", ".ORO", "OOO.", "T..."] }],
  // A beanie with a pompom, a coat with gold buttons, and a striped scarf.
  winter: [
    { at: [7, -4], rows: ["WW"] },
    { at: [5, -3], rows: ["RRRRRR"] },
    { at: [3, -2], rows: ["RRRRRRRRRR"] },
    { at: [2, -1], rows: ["WWWWWWWWWWWW"] },
    { at: [2, 11], rows: ["CCCCCGCCCCCC", "CCCCCGCCCCCC", "CCCCCCCCCCCC"] },
    { at: [1, 10], rows: ["RRWRRWRRWRRWRR"] },
    { at: [10, 11], rows: ["RR", "WW", "RR", ".R"] },
  ],
  // A flower growing out of the top.
  spring: [{ at: [9, -4], rows: [".P.", "PYP", ".P.", ".GL"] }],
  // Gold-rimmed sunglasses.
  summer: [{ at: [3, 3], rows: ["GGGGGGGGGG", "GHNNGGNNNG", ".NNN..NNN."] }],
  // A fanoos (lantern) and a crescent.
  ramadan: [
    { at: [9, -6], rows: [".G.", "GGG", "GYG", "GYG", "GYG", "GGG"] },
    { at: [4, -5], rows: [".GG", "G..", "G..", ".GG"] },
  ],
  // A white cap with gold stitching.
  "eid-al-fitr": [{ at: [3, -2], rows: [".WWWWWWWW.", "WGWWGWWGWW"] }],
  "eid-al-adha": [{ at: [3, -2], rows: [".WWWWWWWW.", "WGWWGWWGWW"] }],
  // A crescent and a star.
  "hijri-new-year": [{ at: [8, -6], rows: [".GG...", "G....Y", "G.....", "G.....", ".GG..."] }],
  mawlid: [{ at: [8, -6], rows: [".GG...", "G....Y", "G.....", "G.....", ".GG..."] }],
  "isra-miraj": [{ at: [8, -6], rows: [".GG...", "G....Y", "G.....", "G.....", ".GG..."] }],
  // A red-and-white shmagh with a black agal.
  "independence-day": [
    { at: [1, -3], rows: ["...MWMWMWMW...", "..KKKKKKKKKK..", ".MWMWMWMWMWMW."] },
    { at: [0, 0], rows: ["MW", "WM", "MW", "WM", ".M"] },
    { at: [14, 0], rows: ["WM", "MW", "WM", "MW", "M."] },
  ],
  "army-day": [
    { at: [1, -3], rows: ["...MWMWMWMW...", "..KKKKKKKKKK..", ".MWMWMWMWMWMW."] },
    { at: [0, 0], rows: ["MW", "WM", "MW", "WM", ".M"] },
    { at: [14, 0], rows: ["WM", "MW", "WM", "MW", "M."] },
  ],
  // A hard hat.
  "labour-day": [
    { at: [3, -3], rows: ["...GGGG...", ".GGGGGGGG."] },
    { at: [2, -1], rows: ["GGGGGGGGGGGG"] },
  ],
  // A heart.
  "mothers-day": [{ at: [9, -5], rows: [".Q.Q.", "QQQQQ", ".QQQ.", "..Q.."] }],
  // A party hat.
  "new-year": [{ at: [6, -7], rows: ["..Y..", "..R..", ".BRB.", ".RBR.", "RBRBR", "BRBRB"] }],
  // A Santa hat.
  christmas: [
    {
      at: [2, -6],
      rows: ["........RRWW", ".......RRR..", ".....RRRRR..", "...RRRRRRRR.", "..RRRRRRRRRR", "WWWWWWWWWWWW"],
    },
  ],
  // A witch's hat.
  halloween: [
    { at: [3, -7], rows: ["........U.", ".......UU.", "......UUU.", "....UUUU..", "...UUUUUU.", "...OOOOOO.", "UUUUUUUUUU"] },
  ],
  // A jester's hat.
  "april-fools": [
    { at: [2, -6], rows: ["G..........G", ".R........B.", ".RR......BB.", "..RRR..BBB..", "..RRRRBBBB..", "RRRRRRBBBBBB"] },
  ],
};
const OUTFIT_COLORS: Record<string, string> = {
  O: "#e07b24",
  R: "#c4452b",
  T: "#7a4a21",
  W: "#f5f5f5",
  C: "#2f4a7a",
  G: "#f2b134",
  P: "#f4a6c0",
  Y: "#f2d046",
  L: "#4caf50",
  K: "#13162b",
  H: "#cfe8f7",
  N: "#3a3f5c",
  U: "#5a3a8f",
  M: "#ce1126",
  B: "#0085ca",
  Q: "#e0457b",
};
const OUTFITS = Object.entries(OUTFIT_ROWS).map(([season, parts]) => ({
  season,
  pixels: parts.flatMap(({ at: [ox, oy], rows }) =>
    rows.flatMap((row, y) => [...row].flatMap((c, x) => (OUTFIT_COLORS[c] ? [[ox + x, oy + y, OUTFIT_COLORS[c]] as const] : []))),
  ),
}));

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
        <g key={o.season} className={`pxl-outfit pxl-outfit-${o.season}`}>
          {o.pixels.map(([x, y, fill], i) => (
            <rect key={i} x={x} y={y} width={1} height={1} fill={fill} />
          ))}
        </g>
      ))}
    </svg>
  );
}
