// Pure seasonal/holiday look identifiers and PXL outfit pixel data.
// Kept separate from `look-fx.ts` so `<Pxl />` never pulls the WebAudio synth
// or DOM sprite engine into initial client bundles.

export const SEASONS = ["winter", "spring", "summer", "fall"] as const;
export type Season = (typeof SEASONS)[number];

export const HOLIDAYS = [
  "ramadan",
  "eid-al-fitr",
  "eid-al-adha",
  "hijri-new-year",
  "mawlid",
  "isra-miraj",
  "independence-day",
  "army-day",
  "labour-day",
  "mothers-day",
  "new-year",
  "christmas",
  "halloween",
  "april-fools",
] as const;
export type Holiday = (typeof HOLIDAYS)[number];
export type Look = Season | Holiday;
export const LOOK_NAMES: readonly Look[] = [...SEASONS, ...HOLIDAYS];

const SHMAGH = [
  { at: [1, -3], rows: ["...MWMWMWMW...", "..KKKKKKKKKK..", ".MWMWMWMWMWMW."] },
  { at: [0, 0], rows: ["MW", "WM", "MW", "WM", ".M"] },
  { at: [14, 0], rows: ["WM", "MW", "WM", "MW", "M."] },
] as const;
const CRESCENT_STAR = [{ at: [8, -6], rows: [".GG...", "G....Y", "G.....", "G.....", ".GG..."] }] as const;
const EID_CAP = [{ at: [3, -2], rows: [".WWWWWWWW.", "WGWWGWWGWW"] }] as const;

const OUTFIT_ROWS: Record<Look, readonly { at: readonly [number, number]; rows: readonly string[] }[]> = {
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
  "eid-al-fitr": EID_CAP,
  "eid-al-adha": EID_CAP,
  "hijri-new-year": CRESCENT_STAR,
  mawlid: CRESCENT_STAR,
  "isra-miraj": CRESCENT_STAR,
  // A red-and-white shmagh with a black agal.
  "independence-day": SHMAGH,
  "army-day": SHMAGH,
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
  christmas: [{ at: [2, -6], rows: ["........RRWW", ".......RRR..", ".....RRRRR..", "...RRRRRRRR.", "..RRRRRRRRRR", "WWWWWWWWWWWW"] }],
  // A witch's hat.
  halloween: [{ at: [3, -7], rows: ["........U.", ".......UU.", "......UUU.", "....UUUU..", "...UUUUUU.", "...OOOOOO.", "UUUUUUUUUU"] }],
  // A jester's hat.
  "april-fools": [{ at: [2, -6], rows: ["G..........G", ".R........B.", ".RR......BB.", "..RRR..BBB..", "..RRRRBBBB..", "RRRRRRBBBBBB"] }],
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

/** Every look's outfit as [x, y, color] pixels. */
export const OUTFITS = LOOK_NAMES.map((look) => ({
  look,
  pixels: OUTFIT_ROWS[look].flatMap(({ at: [ox, oy], rows }) =>
    rows.flatMap((row, y) => [...row].flatMap((c, x) => (OUTFIT_COLORS[c] ? [[ox + x, oy + y, OUTFIT_COLORS[c]] as const] : []))),
  ),
}));

/** How many pixel rows the look's outfit sticks up above PXL's head. */
export function headroom(look: Look) {
  return Math.max(0, ...OUTFIT_ROWS[look].map((p) => -p.at[1]));
}

/** CSS that shows today's outfit (under <html data-look>) and makes room above PXL for it. */
export function outfitCss(look: Look) {
  return `.pxl-outfit{display:none}:root[data-look] .pxl-outfit-${look}{display:inline}:root[data-look] .pxl{margin-top:calc(var(--pxl-size) * ${headroom(look) / 16}px)}`;
}
