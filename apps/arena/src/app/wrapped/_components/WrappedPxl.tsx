// PXL Rewind Costume Wardrobe: the 16×18 PXL mascot dressed in 12 hand-crafted
// pixel-art costumes for End-of-Year, Winter, Christmas, Summer, Spring,
// Silly PXL, Champion, DP Wizard, Gladiator, 2 AM Owl, Sensei, and Retro OG.
// Pure SVG with merged per-color paths for crisp pixel art and minimal DOM.

export type PxlCostume =
  | "eoy"
  | "winter"
  | "christmas"
  | "summer"
  | "spring"
  | "silly"
  | "champion"
  | "wizard"
  | "knight"
  | "owl"
  | "sensei"
  | "retro";

export type PxlMood = "idle" | "happy" | "think" | "wow" | "sleep" | "silly";

export const PXL_COSTUMES: { id: PxlCostume; label: string; icon: string }[] = [
  { id: "eoy", label: "EoY Party", icon: "🎉" },
  { id: "winter", label: "Winter", icon: "🧣" },
  { id: "christmas", label: "Christmas", icon: "🎅" },
  { id: "summer", label: "Summer", icon: "🕶" },
  { id: "spring", label: "Spring", icon: "🌸" },
  { id: "silly", label: "Silly PXL", icon: "🤪" },
  { id: "champion", label: "Champion", icon: "👑" },
  { id: "wizard", label: "DP Wizard", icon: "🧙" },
  { id: "knight", label: "Gladiator", icon: "⚔" },
  { id: "owl", label: "2 AM Owl", icon: "☕" },
  { id: "sensei", label: "Sensei", icon: "🎓" },
  { id: "retro", label: "Retro OG", icon: "📼" },
];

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

const BODY_COLORS: Record<string, string> = {
  K: "#13162b",
  B: "#d9c9a0",
  D: "#a8956a",
  S: "#0f2a1a",
};

const PALETTE: Record<string, string> = {
  K: "#13162b",
  W: "#f5f5f5",
  R: "#d7263d",
  C: "#2f4a7a",
  G: "#f2b134",
  Y: "#f2d046",
  P: "#f4a6c0",
  Q: "#e0457b",
  L: "#3ddc5f",
  E: "#2e8b57",
  B: "#0085ca",
  H: "#cfe8f7",
  N: "#3a3f5c",
  U: "#6b4cb8",
  V: "#9a8ae6",
  O: "#e07b24",
  T: "#7a4a21",
  A: "#94a3b8",
};

type Piece = { at: [number, number]; rows: string[] };

const COSTUME_PIECES: Record<PxlCostume, Piece[]> = {
  // End-of-Year: tall striped party hat + confetti sparkles + festive bowtie
  eoy: [
    { at: [5, -6], rows: ["..Y..", "..R..", ".BYB.", ".RGR.", "BRBRB", "YBYBY"] },
    { at: [1, -4], rows: ["Y..", "..Q"] },
    { at: [13, -3], rows: [".L", "B."] },
    { at: [5, 11], rows: ["Q.G.Q", "QQGQQ", "Q.G.Q"] },
  ],
  // Cozy Winter: pompom beanie, striped scarf, navy coat & steaming cocoa mug
  winter: [
    { at: [7, -4], rows: ["WW"] },
    { at: [5, -3], rows: ["BBBBBB"] },
    { at: [3, -2], rows: ["BBBBBBBBBB"] },
    { at: [2, -1], rows: ["WWWWWWWWWWWW"] },
    { at: [2, 11], rows: ["CCCCCGCCCCCC", "CCCCCGCCCCCC", "CCCCCCCCCCCC"] },
    { at: [1, 10], rows: ["RRWRRWRRWRRWRR"] },
    { at: [11, 11], rows: ["RR", "WW", "RR"] },
  ],
  // Christmas: Santa hat + holly leaf + festive red-and-green scarf
  christmas: [
    { at: [2, -6], rows: ["........RRWW", ".......RRR..", ".....RRRRR..", "...RRRRRRRR.", "..RRRRRRRRRR", "WWWWWWWWWWWW"] },
    { at: [1, 10], rows: ["RREERREERREERR"] },
    { at: [11, 11], rows: ["EE", "RR", "GG"] },
  ],
  // Summer: cool pixel shades + sunny straw visor
  summer: [
    { at: [2, -2], rows: [".YYYYYYYYYY.", "YBBBBBBBBBBY"] },
    { at: [3, 3], rows: ["GGGGGGGGGG", "GHKKGGKKHG", ".KKK..KKK."] },
    { at: [13, -4], rows: ["Y.Y", ".Y.", "Y.Y"] },
  ],
  // Spring: blooming pixel flower + cute leaf sprout on top
  spring: [
    { at: [6, -5], rows: [".PP.", "PYYP", ".PP.", "..L.", ".LL."] },
    { at: [11, -3], rows: [".Q.", "QYQ", ".Q."] },
  ],
  // Silly PXL: colorful propeller beanie + googly eyes + pink tongue sticking out!
  silly: [
    { at: [4, -5], rows: ["GGGGGGGG"] },
    { at: [7, -4], rows: ["KK"] },
    { at: [4, -3], rows: ["RRBBYYLL"] },
    { at: [3, -2], rows: ["RRBBYYLLRR"] },
    { at: [2, -1], rows: ["KKKKKKKKKKKK"] },
    // Googly eyes inside the CRT screen
    { at: [4, 4], rows: ["WW", "WK"] },
    { at: [10, 4], rows: ["KW", "WW"] },
    // Silly pink tongue!
    { at: [7, 8], rows: ["QQ", "QQ"] },
  ],
  // PXL Champion: golden royal crown with ruby & emerald gems + red cape trim
  champion: [
    { at: [3, -5], rows: ["G...GG...G", "GG.GGGG.GG", "GRGGGGGGCG", "GGGGGGGGGG", "YYYYYYYYYY"] },
    { at: [1, 10], rows: ["W", "R", "R", "R"] },
    { at: [14, 10], rows: ["W", "R", "R", "R"] },
  ],
  // DP Wizard: starry purple wizard hat with golden band
  wizard: [
    { at: [3, -7], rows: [".......U..", "......UU..", ".....UYU..", "....UUUU..", "...UUUUU..", "..UGGGGGU.", "UUUUUUUUUU"] },
    { at: [13, -5], rows: ["Y"] },
    { at: [2, -4], rows: ["Y"] },
  ],
  // Gladiator: steel helmet with red plume + pixel sword on the side
  knight: [
    { at: [6, -5], rows: ["RRRR", "RRRR"] },
    { at: [3, -3], rows: [".AAAAAAAA.", "AAAAAAAAAA", "AAKAAAAKAA"] },
    { at: [15, 4], rows: ["A", "A", "A", "A", "A", "G", "T"] },
  ],
  // 2 AM Owl: headphones + steaming coffee cup
  owl: [
    { at: [3, -2], rows: ["KKKKKKKKKK"] },
    { at: [0, 2], rows: ["KK", "BB", "BB", "BB", "KK"] },
    { at: [14, 2], rows: ["KK", "BB", "BB", "BB", "KK"] },
    // Little steaming coffee cup on the right
    { at: [14, 10], rows: [".H.", "H..", "WWW", "WTW", "WWW"] },
  ],
  // Sensei: graduation mortarboard with golden tassel + smart glasses
  sensei: [
    { at: [2, -4], rows: ["...KKKKKK...", "KKKKKKKKKKKK", "...KKKKKK..G", "...........G"] },
    { at: [4, 4], rows: ["HHH..HHH", "H.H..H.H", "HHH..HHH"] },
  ],
  // Retro OG: neon 80s sweatband + glowing visor vibe
  retro: [
    { at: [2, 1], rows: ["QQQQQQQQQQQQ", "BBBBBBBBBBBB"] },
    { at: [4, -3], rows: ["..LL..LL..", ".LLLLLLLL."] },
  ],
};

function unitPath(pts: readonly (readonly [number, number])[]) {
  return pts.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("");
}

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
  BODY.flatMap((row, y) => [...row].flatMap((c, x) => (BODY_COLORS[c] ? ([[x, y, BODY_COLORS[c]]] as const) : []))),
);

const EYES_PATH = unitPath([
  [5, 4],
  [5, 5],
  [10, 4],
  [10, 5],
]);
const SLEEPY_EYES_PATH = unitPath([
  [4, 5],
  [5, 5],
  [10, 5],
  [11, 5],
]);

const MOUTH_PATHS: Record<PxlMood, string> = {
  idle: unitPath([
    [7, 7],
    [8, 7],
    [7, 8],
    [8, 8],
  ]),
  happy: unitPath([
    [6, 7],
    [9, 7],
    [7, 8],
    [8, 8],
  ]),
  think: unitPath([
    [7, 8],
    [8, 8],
    [9, 8],
  ]),
  wow: unitPath([
    [7, 7],
    [8, 7],
    [6, 8],
    [9, 8],
    [7, 8],
    [8, 8],
  ]),
  sleep: unitPath([
    [7, 8],
    [8, 8],
  ]),
  silly: unitPath([
    [6, 7],
    [7, 7],
    [8, 7],
    [9, 7],
  ]),
};

const COSTUME_PATHS: Record<PxlCostume, { fill: string; d: string }[]> = Object.fromEntries(
  (Object.keys(COSTUME_PIECES) as PxlCostume[]).map((id) => [
    id,
    groupByFill(
      COSTUME_PIECES[id].flatMap(({ at: [ox, oy], rows }) =>
        rows.flatMap((row, y) => [...row].flatMap((c, x) => (PALETTE[c] ? ([[ox + x, oy + y, PALETTE[c]]] as const) : []))),
      ),
    ),
  ]),
) as Record<PxlCostume, { fill: string; d: string }[]>;

export type CardThemeId = "crt" | "navy" | "sunset" | "gold";

export const CARD_THEMES: {
  id: CardThemeId;
  label: string;
  icon: string;
  outerBg: string;
  dotColor: string;
  panelBg: string;
  panelInk: string;
  panelMuted: string;
  tileBg: string;
  tileInk: string;
  tileLabel: string;
  border: string;
  accent: string;
  accentInk: string;
  footerInk: string;
}[] = [
  {
    id: "crt",
    label: "CRT Phosphor",
    icon: "🖥️",
    outerBg: "#071a11",
    dotColor: "rgba(61,220,95,0.18)",
    panelBg: "#0f2a1a",
    panelInk: "#e8ffe8",
    panelMuted: "#9de8ad",
    tileBg: "#081c11",
    tileInk: "#3ddc5f",
    tileLabel: "#9de8ad",
    border: "#3ddc5f",
    accent: "#3ddc5f",
    accentInk: "#071a11",
    footerInk: "#9de8ad",
  },
  {
    id: "navy",
    label: "PSUT Arcade",
    icon: "🎮",
    outerBg: "#0b1f4b",
    dotColor: "rgba(0,133,202,0.24)",
    panelBg: "#f5f0e3",
    panelInk: "#13162b",
    panelMuted: "#334155",
    tileBg: "#ffffff",
    tileInk: "#0b1f4b",
    tileLabel: "#005f91",
    border: "#13162b",
    accent: "#0085ca",
    accentInk: "#ffffff",
    footerInk: "#cfe8f7",
  },
  {
    id: "sunset",
    label: "Vapor Arcade",
    icon: "🌆",
    outerBg: "#1b1035",
    dotColor: "rgba(224,69,123,0.22)",
    panelBg: "#26164a",
    panelInk: "#f8f4ff",
    panelMuted: "#d4c2f8",
    tileBg: "#160d2e",
    tileInk: "#f2d046",
    tileLabel: "#f4a6c0",
    border: "#e0457b",
    accent: "#e0457b",
    accentInk: "#ffffff",
    footerInk: "#f4a6c0",
  },
  {
    id: "gold",
    label: "Champion Gold",
    icon: "👑",
    outerBg: "#1a1408",
    dotColor: "rgba(242,177,52,0.20)",
    panelBg: "#241c0c",
    panelInk: "#fff8e7",
    panelMuted: "#e5d09e",
    tileBg: "#140f05",
    tileInk: "#f2b134",
    tileLabel: "#e5d09e",
    border: "#f2b134",
    accent: "#f2b134",
    accentInk: "#13162b",
    footerInk: "#f2d046",
  },
];

export function isValidCostume(v: string | null | undefined): v is PxlCostume {
  return Boolean(v && Object.hasOwn(COSTUME_PATHS, v));
}

export function isValidCardTheme(v: string | null | undefined): v is CardThemeId {
  return Boolean(v && CARD_THEMES.some((t) => t.id === v));
}

export function getCardTheme(id: string | null | undefined) {
  return CARD_THEMES.find((t) => t.id === id) ?? CARD_THEMES[0];
}

export function defaultCostumeFor(archetypeId: string, hasChampion: boolean): PxlCostume {
  if (hasChampion) return "champion";
  switch (archetypeId) {
    case "sensei":
      return "sensei";
    case "dp_wizard":
      return "wizard";
    case "duelist":
      return "knight";
    case "midnight_sniper":
      return "owl";
    case "chaos_merchant":
      return "silly";
    case "icpc_squad":
      return "champion";
    case "arena_rookie":
      return "spring";
    case "community_pillar":
      return "retro";
    default:
      return "eoy";
  }
}

/** Pure SVG path data for rendering PXL identically in React and server ImageResponse PNGs. */
export function getWrappedPxlSvgPaths(costume: PxlCostume = "eoy", mood: PxlMood = "happy") {
  const showDefaultEyes = costume !== "silly" && costume !== "summer";
  return {
    bodyPaths: BODY_PATHS,
    eyePath: showDefaultEyes ? (mood === "sleep" ? SLEEPY_EYES_PATH : EYES_PATH) : null,
    mouthPath: MOUTH_PATHS[costume === "silly" ? "silly" : mood] ?? MOUTH_PATHS.happy,
    costumePaths: COSTUME_PATHS[costume] ?? COSTUME_PATHS.eoy,
  };
}

export function WrappedPxl({
  costume = "eoy",
  mood = "happy",
  size = 112,
  animate = true,
  className = "",
}: {
  costume?: PxlCostume;
  mood?: PxlMood;
  size?: number;
  animate?: boolean;
  className?: string;
}) {
  const { bodyPaths, eyePath, mouthPath, costumePaths } = getWrappedPxlSvgPaths(costume, mood);
  return (
    <svg
      viewBox="-1 -7 18 26"
      width={size}
      height={Math.round((size * 26) / 18)}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`PXL mascot wearing ${costume} costume`}
      className={`${animate ? "pxl-bob" : ""} ${className}`}
    >
      {bodyPaths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
      {eyePath && (
        <path
          className={animate && mood !== "sleep" ? "pxl-eyes" : ""}
          d={eyePath}
          fill="#3ddc5f"
        />
      )}
      <path d={mouthPath} fill="#3ddc5f" />
      {costumePaths.map((p) => (
        <path key={p.fill} d={p.d} fill={p.fill} />
      ))}
    </svg>
  );
}
