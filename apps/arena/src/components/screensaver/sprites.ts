import { OUTFITS } from "@pxl/ui/look-fx";

// Crisp pixel-art sprites rendered directly onto an HTML5 Canvas.
// Every grid is drawn at integer pixel scale so edges stay razor-sharp.

export type PxlMood = "idle" | "happy" | "think" | "wow" | "sleepy";

const PXL_BODY = [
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

const PXL_EYES: Record<"open" | "blink" | "sleepy", readonly [number, number][]> = {
  open: [[5, 4], [5, 5], [10, 4], [10, 5]],
  blink: [[5, 5], [10, 5]],
  sleepy: [[4, 5], [5, 5], [10, 5], [11, 5]],
};

const PXL_MOUTHS: Record<PxlMood, readonly [number, number][]> = {
  idle: [[7, 7], [8, 7], [7, 8], [8, 8]],
  happy: [[6, 7], [9, 7], [7, 8], [8, 8]],
  think: [[7, 8], [8, 8], [9, 8]],
  wow: [[7, 7], [8, 7], [6, 8], [9, 8], [7, 8], [8, 8]],
  sleepy: [[7, 8], [8, 8]],
};

export const PXL_PHOSPHOR_PALETTES = [
  { crt: "#0f2a1a", phosphor: "#3ddc5f", name: "Classic Phosphor" },
  { crt: "#0b2238", phosphor: "#38bdf8", name: "ACM Cyan" },
  { crt: "#2a1f0b", phosphor: "#f2b134", name: "Amber Terminal" },
  { crt: "#251238", phosphor: "#c084fc", name: "Grape CRT" },
  { crt: "#2e1018", phosphor: "#fb7185", name: "Signal Rose" },
  { crt: "#0f2926", phosphor: "#2dd4bf", name: "Mint Glow" },
] as const;

export const OUTFIT_COUNT = OUTFITS.length;

function drawGrid(
  ctx: CanvasRenderingContext2D,
  grid: readonly string[],
  palette: Record<string, string>,
  x: number,
  y: number,
  scale: number,
  flipX = false,
) {
  const w = grid[0]?.length ?? 0;
  const rx = Math.round(x);
  const ry = Math.round(y);
  for (let row = 0; row < grid.length; row++) {
    const line = grid[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      const fill = palette[ch];
      if (!fill) continue;
      const drawCol = flipX ? w - 1 - col : col;
      ctx.fillStyle = fill;
      ctx.fillRect(rx + drawCol * scale, ry + row * scale, scale, scale);
    }
  }
}

export function drawPxl(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    scale: number;
    mood?: PxlMood;
    blink?: boolean;
    flipX?: boolean;
    crtColor?: string;
    phosphorColor?: string;
    outfitIndex?: number | null;
    wings?: number; // 0 = no wings, >0 = flap phase
    glow?: boolean;
  },
) {
  const {
    x,
    y,
    scale,
    mood = "idle",
    blink = false,
    flipX = false,
    crtColor = "#0f2a1a",
    phosphorColor = "#3ddc5f",
    outfitIndex = null,
    wings = 0,
    glow = true,
  } = opts;

  ctx.save();
  if (glow) {
    ctx.fillStyle = phosphorColor;
    ctx.globalAlpha = 0.16;
    ctx.fillRect(Math.round(x - scale), Math.round(y - scale), 18 * scale, 17 * scale);
    ctx.globalAlpha = 1;
  }

  // Optional flapping wings (Flying PXLs mode)
  if (wings > 0) {
    const flapUp = Math.sin(wings) >= 0;
    const wingGrid = flapUp ? WING_UP : WING_DOWN;
    const wingPalette = { W: "#f5f0e3", S: "#cfe8f7", K: "#13162b" };
    drawGrid(ctx, wingGrid, wingPalette, x - 7 * scale, y + (flapUp ? 1 : 5) * scale, scale, false);
    drawGrid(ctx, wingGrid, wingPalette, x + 15 * scale, y + (flapUp ? 1 : 5) * scale, scale, true);
  }

  drawGrid(
    ctx,
    PXL_BODY,
    {
      K: "#13162b",
      B: "#d9c9a0",
      D: "#a8956a",
      S: crtColor,
    },
    x,
    y,
    scale,
    flipX,
  );

  // Face pixels
  const rx = Math.round(x);
  const ry = Math.round(y);
  const eyeSet = mood === "sleepy" ? PXL_EYES.sleepy : blink ? PXL_EYES.blink : PXL_EYES.open;
  ctx.fillStyle = phosphorColor;
  for (const [ex, ey] of eyeSet) {
    const px = flipX ? 15 - ex : ex;
    ctx.fillRect(rx + px * scale, ry + ey * scale, scale, scale);
  }
  for (const [mx, my] of PXL_MOUTHS[mood]) {
    const px = flipX ? 15 - mx : mx;
    ctx.fillRect(rx + px * scale, ry + my * scale, scale, scale);
  }

  // Optional seasonal outfit from look-fx.ts
  if (outfitIndex !== null && outfitIndex >= 0 && outfitIndex < OUTFITS.length) {
    const outfit = OUTFITS[outfitIndex];
    for (const [ox, oy, fill] of outfit.pixels) {
      const px = flipX ? 15 - ox : ox;
      ctx.fillStyle = fill;
      ctx.fillRect(rx + px * scale, ry + oy * scale, scale, scale);
    }
  }
  ctx.restore();
}

const WING_UP = [
  "..KKKK..",
  ".KWWWWK.",
  "KWWWSWWK",
  ".KWWWSWK",
  "..KWWWK.",
  "...KKK..",
];

const WING_DOWN = [
  "...KKK..",
  "..KWWWK.",
  ".KWWWSWK",
  "KWWWSWWK",
  ".KWWWWK.",
  "..KKKK..",
];

// ---------------------------------------------------------------------------
// Pixel Cats (14x11) — walk 1, walk 2, jump/play, sleep
// ---------------------------------------------------------------------------

export type CatPalette = {
  name: string;
  fur: string;
  stripe: string;
  belly: string;
  nose: string;
  eye: string;
};

export const CAT_PALETTES: readonly CatPalette[] = [
  { name: "Marmalade", fur: "#f59e0b", stripe: "#b45309", belly: "#fef3c7", nose: "#fb7185", eye: "#13162b" },
  { name: "Tuxedo", fur: "#27272a", stripe: "#18181b", belly: "#f4f4f5", nose: "#f472b6", eye: "#3ddc5f" },
  { name: "Mochi", fur: "#f5f0e3", stripe: "#d97706", belly: "#ffffff", nose: "#fb7185", eye: "#0284c7" },
];

const CAT_WALK_1 = [
  ".........K..K.",
  "........KFKFK.",
  ".K.....KFFFFFK",
  "KFK....KFEFEFK",
  ".KFK..KFFFNFFK",
  "..KFFFFSFFSFFK",
  "..KFFFFFFFFFK.",
  "..KFFBBBBFFFK.",
  "...KFFK..KFFK.",
  "...KFK....KFK.",
  "...KK......KK.",
];

const CAT_WALK_2 = [
  ".........K..K.",
  "........KFKFK.",
  "..K....KFFFFFK",
  ".KFK...KFEFEFK",
  "..KFK.KFFFNFFK",
  "..KFFFFSFFSFFK",
  "..KFFFFFFFFFK.",
  "..KFFBBBBFFFK.",
  "....KFFKKFFK..",
  "....KFK..KFK..",
  "....KK....KK..",
];

const CAT_JUMP = [
  ".........K..K.",
  "........KFKFK.",
  "K......KFFFFFK",
  "KFK....KFEFEFK",
  ".KFFFFKFFFNFFK",
  "..KFFFFSFFFFK.",
  "..KFFBBBBFFFK.",
  ".KFK......KFK.",
  ".KK........KK.",
  "..............",
  "..............",
];

const CAT_SLEEP = [
  "..............",
  "..............",
  "..............",
  "..............",
  "....K..K......",
  "...KFKFK......",
  "..KFFFFFFKK...",
  ".KFFKFFKFFFK..",
  ".KFFNFFFSFFFK.",
  ".KFFBBBBFFFFK.",
  "..KKKKKKKKKK..",
];

export function drawCat(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    scale: number;
    palette: CatPalette;
    pose: "walk1" | "walk2" | "jump" | "sleep";
    flipX?: boolean;
  },
) {
  const grid =
    opts.pose === "sleep"
      ? CAT_SLEEP
      : opts.pose === "jump"
        ? CAT_JUMP
        : opts.pose === "walk1"
          ? CAT_WALK_1
          : CAT_WALK_2;
  drawGrid(
    ctx,
    grid,
    {
      K: "#13162b",
      F: opts.palette.fur,
      S: opts.palette.stripe,
      B: opts.palette.belly,
      N: opts.palette.nose,
      E: opts.palette.eye,
    },
    opts.x,
    opts.y,
    opts.scale,
    opts.flipX,
  );
}

// ---------------------------------------------------------------------------
// Panda Bo (16x16) — cute pixel panda with bamboo stalk!
// ---------------------------------------------------------------------------

const BO_WALK_1 = [
  "..KKK......KKK..",
  ".KDDDK....KDDDK.",
  ".KDDKKKKKKKKDDK.",
  "..KWWWWWWWWWWK..",
  ".KWWDDWWWWDDWWK.",
  ".KWWDWKWWDWWKWK.",
  ".KWWRWWKKWWRWWK.",
  "..KWWWWWWWWWWK.G",
  "..KKDDDDDDDDKK.G",
  ".KDDKWWWWWWKDDKG",
  ".KDDKWWWWWWKDDKG",
  "..KKKWWWWWWKKK.G",
  "...KWWWWWWWWK..G",
  "...KDDK..KDDK...",
  "...KDDK..KDDK...",
  "...KKK....KKK...",
];

const BO_WAVE = [
  "..KKK......KKK..",
  ".KDDDK....KDDDK.",
  ".KDDKKKKKKKKDDK.",
  "..KWWWWWWWWWWK..",
  ".KWWDDWWWWDDWWK.",
  ".KWWDWKWWDWWKWK.",
  ".KWWRWWKKWWRWWK.",
  "..KWWWWWWWWWWK..",
  ".KKKDDDDDDDDKK.G",
  "KDDDKWWWWWWKDDKG",
  ".KK.KWWWWWWKDDKG",
  "....KWWWWWWKKK.G",
  "...KWWWWWWWWK..G",
  "...KDDK..KDDK...",
  "...KDDK..KDDK...",
  "...KKK....KKK...",
];

export function drawPandaBo(
  ctx: CanvasRenderingContext2D,
  opts: { x: number; y: number; scale: number; wave?: boolean; flipX?: boolean },
) {
  drawGrid(
    ctx,
    opts.wave ? BO_WAVE : BO_WALK_1,
    {
      K: "#13162b",
      D: "#1e293b",
      W: "#f8fafc",
      R: "#fda4af",
      G: "#22c55e",
    },
    opts.x,
    opts.y,
    opts.scale,
    opts.flipX,
  );
}

// ---------------------------------------------------------------------------
// Shy Ghost "Boo" (12x12) — peeks when ignored, hides face when looked at!
// ---------------------------------------------------------------------------

const GHOST_PEEK = [
  "...KKKKKK...",
  "..KWWWWWWK..",
  ".KWWWWWWWWK.",
  "KWWWWWWWWWWK",
  "KWWKKWWKKWWK",
  "KWWKKWWKKWWK",
  "KWWWWWWWWWWK",
  "KWWWRKKRWWWK",
  "KWWWWWWWWWWK",
  "KWWWWWWWWWWK",
  "KWKWWKKWWKWK",
  ".K..K..K..K.",
];

const GHOST_SHY = [
  "...KKKKKK...",
  "..KWWWWWWK..",
  ".KWWWWWWWWK.",
  "KWWWWWWWWWWK",
  "KWWKKKKKKWWK",
  "KWWKWWWWKWWK",
  "KWWKRRRRKWWK",
  "KWWKKKKKKWWK",
  "KWWWWWWWWWWK",
  "KWWWWWWWWWWK",
  "KWKWWKKWWKWK",
  ".K..K..K..K.",
];

export function drawShyGhost(
  ctx: CanvasRenderingContext2D,
  opts: { x: number; y: number; scale: number; shy: boolean; flipX?: boolean; alpha?: number },
) {
  ctx.save();
  ctx.globalAlpha = (opts.alpha ?? 0.9) * 0.22;
  ctx.fillStyle = "#bfdbfe";
  ctx.fillRect(Math.round(opts.x - opts.scale), Math.round(opts.y - opts.scale), 14 * opts.scale, 14 * opts.scale);
  ctx.globalAlpha = opts.alpha ?? 0.9;
  drawGrid(
    ctx,
    opts.shy ? GHOST_SHY : GHOST_PEEK,
    {
      K: "#13162b",
      W: "#eef2ff",
      R: "#fda4af",
    },
    opts.x,
    opts.y,
    opts.scale,
    opts.flipX,
  );
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Pixel Bugs (9x7) — WA (red), TLE (amber), Golden Bug (rare!)
// ---------------------------------------------------------------------------

const BUG_1 = [
  ".K.....K.",
  "..K.K.K..",
  ".KBBBBBK.",
  "KBBKBBKBB",
  ".KBBBBBK.",
  "K.K...K.K",
  ".........",
];

const BUG_2 = [
  "..K...K..",
  "..K.K.K..",
  ".KBBBBBK.",
  "KBBKBBKBB",
  ".KBBBBBK.",
  ".K.K.K.K.",
  ".........",
];

export function drawBug(
  ctx: CanvasRenderingContext2D,
  opts: { x: number; y: number; scale: number; kind: "wa" | "tle" | "golden"; step: boolean },
) {
  const bodyColor = opts.kind === "golden" ? "#fde047" : opts.kind === "tle" ? "#f59e0b" : "#ef4444";
  ctx.save();
  if (opts.kind === "golden") {
    ctx.fillStyle = "#fde047";
    ctx.globalAlpha = 0.28;
    ctx.fillRect(Math.round(opts.x - opts.scale), Math.round(opts.y - opts.scale), 11 * opts.scale, 9 * opts.scale);
    ctx.globalAlpha = 1;
  }
  drawGrid(
    ctx,
    opts.step ? BUG_1 : BUG_2,
    { K: "#13162b", B: bodyColor },
    opts.x,
    opts.y,
    opts.scale,
  );
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Props: Yarn Ball, ICPC Balloon, Floppy Disk, AC Trophy, Heart
// ---------------------------------------------------------------------------

const YARN_BALL = [
  "..KKKK..",
  ".KRRRRK.",
  "KRLRRRLK",
  "KRRLLRRK",
  "KLRRRLRK",
  "KRRLLRRK",
  ".KRRRRK.",
  "..KKKK..",
];

export function drawYarnBall(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, color = "#ec4899") {
  drawGrid(ctx, YARN_BALL, { K: "#13162b", R: color, L: "#fbcfe8" }, x, y, scale);
}

const BALLOON = [
  "..KKKK..",
  ".KBBBBK.",
  "KBHBBBBK",
  "KBBBBBBK",
  "KBBBBBBK",
  ".KBBBBK.",
  "..KBBK..",
  "...KK...",
  "...S....",
  "....S...",
  "...S....",
];

export function drawBalloon(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, color: string) {
  drawGrid(ctx, BALLOON, { K: "#13162b", B: color, H: "#ffffff", S: "#cbd5e1" }, x, y, scale);
}

const FLOPPY = [
  ".KKKKKKKK.",
  "KBBWWWWBBK",
  "KBBWKKWBBK",
  "KBBWWWWBBK",
  "KBBBBBBBBK",
  "KBPPPPPPBK",
  "KBPPPPPPBK",
  "KBPPPPPPBK",
  ".KKKKKKKK.",
];

export function drawFloppy(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  drawGrid(ctx, FLOPPY, { K: "#13162b", B: "#0085ca", W: "#e2e8f0", P: "#f5f0e3" }, x, y, scale);
}

const TROPHY = [
  ".KKKKKKKK.",
  "KGGGGGGGGK",
  "KGKGGGGKGK",
  ".KGGGGGGK.",
  "..KGGGGK..",
  "...KGGK...",
  "...KGGK..",
  "..KGGGGK..",
  ".KKKKKKKK.",
];

export function drawTrophy(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  ctx.save();
  ctx.fillStyle = "#facc15";
  ctx.globalAlpha = 0.24;
  ctx.fillRect(Math.round(x - scale), Math.round(y - scale), 12 * scale, 11 * scale);
  ctx.globalAlpha = 1;
  drawGrid(ctx, TROPHY, { K: "#13162b", G: "#facc15" }, x, y, scale);
  ctx.restore();
}

const HEART = [
  ".KK.KK.",
  "KRRKRRK",
  "KRRRRRK",
  ".KRRRK.",
  "..KRK..",
  "...K...",
];

export function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, color = "#fb7185") {
  drawGrid(ctx, HEART, { K: "#13162b", R: color }, x, y, scale);
}
