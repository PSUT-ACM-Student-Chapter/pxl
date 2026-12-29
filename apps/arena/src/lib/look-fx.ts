// Seasonal and holiday looks for every PSUT ACM site (Arena, Reviews and
// psutacm.com). THIS FILE IS COPIED AS-IS INTO ALL THREE REPOS: change it in
// pxl-arena (where it's tested) and copy it to the others.
//
// It holds the calendar (seasons follow Amman's months; Islamic holidays use
// the Umm al-Qura Hijri calendar, so they move on their own every year), PXL's
// outfits, and the browser effects: things drifting behind the page, a ghost
// for Halloween, and soft synthesized music and button sounds (off until a
// visitor turns them on). Nothing is fetched from anywhere: the sites stay
// separate.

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

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

type Calendar = "gregory" | "islamic-umalqura";
const FORMATS: Record<Calendar, Intl.DateTimeFormat> = {
  gregory: new Intl.DateTimeFormat("en-u-ca-gregory", { timeZone: "Asia/Amman", month: "numeric", day: "numeric" }),
  "islamic-umalqura": new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { timeZone: "Asia/Amman", month: "numeric", day: "numeric" }),
};

/** Day and month in Amman, on the Gregorian or Hijri calendar. */
function ammanDate(now: number, calendar: Calendar) {
  const parts = FORMATS[calendar].formatToParts(new Date(now));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { month: get("month"), day: get("day") };
}

/** The season in Amman at `now` (meteorological: Dec–Feb is winter). */
export function seasonOf(now: number): Season {
  return SEASONS[Math.floor((ammanDate(now, "gregory").month % 12) / 3)];
}

// [holiday, calendar, month, first day, last day]. The first match wins: the
// Eids first, Ramadan last (so one-day holidays still show during it).
const DATES: [Holiday, Calendar, number, number, number][] = [
  ["eid-al-fitr", "islamic-umalqura", 10, 1, 3],
  // From the Day of Arafah to the last day of Eid.
  ["eid-al-adha", "islamic-umalqura", 12, 9, 13],
  ["new-year", "gregory", 1, 1, 1],
  ["new-year", "gregory", 12, 31, 31],
  ["mothers-day", "gregory", 3, 21, 21],
  ["april-fools", "gregory", 4, 1, 1],
  ["labour-day", "gregory", 5, 1, 1],
  ["independence-day", "gregory", 5, 25, 25],
  ["army-day", "gregory", 6, 10, 10],
  ["hijri-new-year", "islamic-umalqura", 1, 1, 1],
  ["mawlid", "islamic-umalqura", 3, 12, 12],
  ["isra-miraj", "islamic-umalqura", 7, 27, 27],
  ["christmas", "gregory", 12, 20, 30],
  ["halloween", "gregory", 10, 24, 31],
  ["ramadan", "islamic-umalqura", 9, 1, 30],
];

/** Every holiday on this day in Amman, most important first. */
export function holidaysOn(now: number): Holiday[] {
  const dates = { gregory: ammanDate(now, "gregory"), "islamic-umalqura": ammanDate(now, "islamic-umalqura") };
  const hits = DATES.filter(([, cal, month, from, to]) => dates[cal].month === month && dates[cal].day >= from && dates[cal].day <= to);
  return [...new Set(hits.map((h) => h[0]))];
}

/** Today's holiday in Amman, if any. */
export function holidayOf(now: number): Holiday | null {
  return holidaysOn(now)[0] ?? null;
}

/** Today's look: the holiday, else the season. */
export function lookOf(now: number): Look {
  return holidayOf(now) ?? seasonOf(now);
}

export function isLook(v: unknown): v is Look {
  return typeof v === "string" && (LOOK_NAMES as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// What each look shows and plays
// ---------------------------------------------------------------------------

type Sprite = "leaf" | "snow" | "petal" | "light" | "star" | "crescent" | "confetti" | "bat" | "pumpkin" | "heart" | "question";
type Song = "jingle" | "spooky" | "hijaz" | "eid" | "march" | "musicbox" | "fall" | "spring" | "summer" | "silly" | "chip";
type Sfx = "tick" | "spooky" | "jingle" | "chime" | "drum" | "pop" | "boing";

export type LookFxInfo = {
  label: string;
  icon: string;
  sprites: Sprite[];
  colors: string[];
  song: Song;
  sfx: Sfx;
  /** A ghost floats across each page as it opens. */
  ghost?: boolean;
};

const GOLD = ["#f2b134", "#f2d046"];
const CONFETTI = ["#e0457b", "#3ddc5f", "#0085ca", "#f2b134", "#9a8ae6"];
const JORDAN = ["#ce1126", "#007a3d", "#13162b", "#ffffff"];

export const LOOK_FX: Record<Look, LookFxInfo> = {
  fall: { label: "fall", icon: "🍂", sprites: ["leaf"], colors: ["#e07b24", "#c4452b", "#e2a43a"], song: "fall", sfx: "tick" },
  winter: { label: "winter", icon: "❄", sprites: ["snow"], colors: ["#ffffff"], song: "musicbox", sfx: "tick" },
  spring: { label: "spring", icon: "🌸", sprites: ["petal"], colors: ["#f4a6c0", "#f7c6d6", "#ffffff"], song: "spring", sfx: "tick" },
  summer: { label: "summer", icon: "☀", sprites: ["light"], colors: GOLD, song: "summer", sfx: "tick" },
  ramadan: { label: "Ramadan", icon: "🌙", sprites: ["star", "crescent", "star"], colors: GOLD, song: "hijaz", sfx: "chime" },
  "eid-al-fitr": { label: "Eid al-Fitr", icon: "🎉", sprites: ["confetti", "star", "confetti"], colors: CONFETTI, song: "eid", sfx: "chime" },
  "eid-al-adha": { label: "Eid al-Adha", icon: "🐑", sprites: ["confetti", "star", "confetti"], colors: CONFETTI, song: "eid", sfx: "chime" },
  "hijri-new-year": { label: "Hijri New Year", icon: "🌙", sprites: ["crescent", "star"], colors: GOLD, song: "hijaz", sfx: "chime" },
  mawlid: { label: "Mawlid", icon: "🌙", sprites: ["star", "crescent"], colors: GOLD, song: "hijaz", sfx: "chime" },
  "isra-miraj": { label: "Isra and Mi'raj", icon: "✨", sprites: ["star"], colors: GOLD, song: "hijaz", sfx: "chime" },
  "independence-day": { label: "Independence Day", icon: "🇯🇴", sprites: ["confetti", "star"], colors: JORDAN, song: "march", sfx: "drum" },
  "army-day": { label: "Army Day", icon: "🇯🇴", sprites: ["confetti", "star"], colors: JORDAN, song: "march", sfx: "drum" },
  "labour-day": { label: "Labour Day", icon: "🛠", sprites: ["confetti"], colors: ["#f2b134", "#e07b24"], song: "chip", sfx: "tick" },
  "mothers-day": { label: "Mother's Day", icon: "💐", sprites: ["heart", "petal"], colors: ["#e0457b", "#f4a6c0"], song: "musicbox", sfx: "chime" },
  "new-year": { label: "New Year", icon: "🎆", sprites: ["confetti", "star"], colors: CONFETTI, song: "musicbox", sfx: "pop" },
  christmas: { label: "Christmas", icon: "🎄", sprites: ["snow", "star"], colors: ["#ffffff", "#f2d046"], song: "jingle", sfx: "jingle" },
  halloween: { label: "Halloween", icon: "🎃", sprites: ["bat", "pumpkin", "bat"], colors: ["#7b5cc4", "#e07b24"], song: "spooky", sfx: "spooky", ghost: true },
  "april-fools": { label: "April Fools", icon: "🃏", sprites: ["question"], colors: CONFETTI, song: "silly", sfx: "boing" },
};

// ---------------------------------------------------------------------------
// PXL's outfits: pixel rows placed at [x, y] on his 16×18 grid, some above
// his head (negative y). Each site's Pxl component draws every outfit, and
// CSS shows today's (see outfitCss).
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Browser effects
// ---------------------------------------------------------------------------

const SPRITES: Record<Sprite, string[]> = {
  leaf: ["...XX", "..XXX", ".XXX.", "XXX..", "Y...."],
  snow: ["..X..", "X.X.X", ".XXX.", "X.X.X", "..X.."],
  petal: [".X.", "XXX", ".X."],
  light: [".X.", "XXX", ".X."],
  star: ["..X..", "..X..", "XXXXX", ".XXX.", ".X.X."],
  crescent: [".XX", "X..", "X..", "X..", ".XX"],
  confetti: ["XX", "XX"],
  bat: ["X.....X", "XX.X.XX", "XXXXXXX", "...X..."],
  pumpkin: ["..Y..", ".XXX.", "XXXXX", ".XXX."],
  heart: [".X.X.", "XXXXX", ".XXX.", "..X.."],
  question: ["XXX", "..X", ".X.", "...", ".X."],
};

const GHOST = ["...XXXX...", ".XXXXXXXX.", "XXXXXXXXXX", "XXKKXXKKXX", "XXKKXXKKXX", "XXXXXXXXXX", "XXXXKKXXXX", "XXXXXXXXXX", "XXXXXXXXXX", "XX.XXX.XXX", "X...X...XX"];

function svg(rows: string[], color: string, extra: Record<string, string> = {}) {
  const rects = rows
    .flatMap((row, y) =>
      [...row].map((c, x) => {
        if (c === ".") return "";
        const fill = extra[c] ?? (c === "Y" ? (rows === SPRITES.leaf ? "#7a4a21" : "#3a8a3a") : color);
        return `<rect x="${x}" y="${y}" width="1" height="1" fill="${fill}"/>`;
      }),
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" width="100%" height="100%">${rects}</svg>`;
}

// Fixed positions and timings, so it looks the same on every visit.
const FLAKES = [
  { left: 4, delay: 0, duration: 19, size: 22, sway: 34 },
  { left: 13, delay: -11, duration: 23, size: 16, sway: -26 },
  { left: 24, delay: -5, duration: 17, size: 20, sway: 40 },
  { left: 37, delay: -15, duration: 25, size: 15, sway: -32 },
  { left: 49, delay: -8, duration: 21, size: 22, sway: 28 },
  { left: 61, delay: -2, duration: 18, size: 17, sway: -36 },
  { left: 72, delay: -13, duration: 24, size: 24, sway: 30 },
  { left: 83, delay: -7, duration: 20, size: 18, sway: -28 },
  { left: 93, delay: -17, duration: 22, size: 20, sway: 34 },
  { left: 56, delay: -20, duration: 26, size: 14, sway: -22 },
  { left: 18, delay: -18, duration: 20, size: 18, sway: 24 },
  { left: 42, delay: -3, duration: 22, size: 21, sway: -30 },
  { left: 78, delay: -21, duration: 19, size: 16, sway: 36 },
  { left: 98, delay: -9, duration: 24, size: 17, sway: -24 },
];

const CSS = `
.lookfx-sky{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.lookfx-flake{position:absolute;top:-40px;opacity:.85;animation:lookfx-fall linear infinite}
.lookfx-sway{display:block;width:100%;height:100%;animation:lookfx-sway 4s ease-in-out infinite alternate}
.lookfx-outline .lookfx-flake{filter:drop-shadow(1px 1px 0 rgb(11 31 75 / .4))}
.lookfx-rise .lookfx-flake{top:auto;bottom:-40px;opacity:.65;animation-name:lookfx-rise}
@media (max-width:640px){.lookfx-flake:nth-child(even){display:none}}
@keyframes lookfx-fall{to{transform:translateY(calc(100vh + 80px))}}
@keyframes lookfx-rise{0%{transform:translateY(0);opacity:0}15%,70%{opacity:.65}100%{transform:translateY(calc(-100vh - 80px));opacity:0}}
@keyframes lookfx-sway{from{transform:translateX(calc(var(--sway) * -.5)) rotate(-25deg)}to{transform:translateX(calc(var(--sway) * .5)) rotate(25deg)}}
.lookfx-ghost{position:fixed;left:0;z-index:45;width:56px;height:62px;pointer-events:none;opacity:0;filter:drop-shadow(0 0 8px rgb(200 210 255 / .7));animation:lookfx-ghost 9s linear forwards}
.lookfx-ghost>span{display:block;width:100%;height:100%;animation:lookfx-bob 1.4s ease-in-out infinite alternate}
@keyframes lookfx-ghost{0%{transform:translateX(var(--from));opacity:0}10%,85%{opacity:.85}100%{transform:translateX(var(--to));opacity:0}}
@keyframes lookfx-bob{from{transform:translateY(-14px)}to{transform:translateY(14px)}}
.lookfx-dock{position:fixed;left:12px;bottom:var(--lookfx-bottom,12px);z-index:40;display:flex;gap:6px}
.lookfx-dock button{display:grid;place-items:center;width:38px;height:38px;font-size:18px;line-height:1;cursor:pointer;color:var(--color-ink,#13162b);background:var(--color-panel,#f5f0e3);border:2px solid var(--color-control,#13162b);box-shadow:2px 2px 0 0 var(--color-shadow,#13162b)}
.lookfx-dock button[aria-pressed="false"]{opacity:.6}
.lookfx-dock button:focus-visible{outline:3px solid #f2b134;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.lookfx-sky,.lookfx-ghost{display:none}}
`;

// ---- Sound: a tiny synthesizer, so no audio files are needed --------------

const NOTE: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
const midi = (n: string) => {
  const m = /^([A-G][#b]?)(\d)$/.exec(n)!;
  return 12 * (Number(m[2]) + 1) + NOTE[m[1]];
};
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** "E5:2 G5:2 -:4" → one entry per eighth note (a note where it starts, null while it holds or rests). */
function seq(s: string) {
  return s
    .trim()
    .split(/\s+/)
    .flatMap((tok) => {
      const [n, len = "1"] = tok.split(":");
      return [n === "-" ? null : midi(n), ...Array<null>(Number(len) - 1).fill(null)];
    });
}

type Instrument = "bell" | "musicbox" | "pluck" | "oud" | "theremin" | "flute" | "chip" | "marimba" | "pad";
type Perc = "sleigh" | "doum" | "tek" | "snare";
type Track = { inst: Instrument; notes: (number | null)[]; len?: number; vol?: number };
type SongDef = { bpm: number; tracks: Track[]; perc?: { pattern: string; kind: Record<string, Perc> } };

const SONGS: Record<Song, SongDef> = {
  // Jingle Bells (James Lord Pierpont, 1857; public domain), on bells and sleigh bells.
  jingle: {
    bpm: 112,
    tracks: [
      { inst: "bell", notes: seq("E5:2 E5:2 E5:4 E5:2 E5:2 E5:4 E5:2 G5:2 C5:3 D5:1 E5:8 F5:2 F5:2 F5:3 F5:1 F5:2 E5:2 E5:2 E5:1 E5:1 E5:2 D5:2 D5:2 E5:2 D5:4 G5:4"), vol: 0.9 },
      { inst: "pluck", notes: seq("C3:4 G3:4 C3:4 G3:4 C3:4 G3:4 C3:4 G3:4 F3:4 C3:4 C3:4 G3:4 G3:4 D3:4 G3:4 G3:4"), vol: 0.5 },
    ],
    perc: { pattern: "s.s.s.s.", kind: { s: "sleigh" } },
  },
  // A slow minor theremin line over a low pad.
  spooky: {
    bpm: 72,
    tracks: [
      { inst: "theremin", notes: seq("A4:4 C5:4 B4:4 G#4:4 A4:2 E5:2 D5:2 C5:2 B4:8 F4:4 A4:4 G#4:4 E4:4 A4:2 C5:2 B4:2 G#4:2 A4:8"), len: 3, vol: 0.55 },
      { inst: "pad", notes: seq("A2:16 F2:8 E2:8 A2:16 F2:8 E2:8"), len: 7, vol: 0.4 },
    ],
  },
  // Maqam Hijaz on an oud-like pluck, with a soft darbuka.
  hijaz: {
    bpm: 84,
    tracks: [
      { inst: "oud", notes: seq("D4:2 Eb4:1 F#4:1 G4:2 A4:2 Bb4:1 A4:1 G4:1 F#4:1 G4:2 -:2 A4:2 Bb4:1 C5:1 D5:2 C5:1 Bb4:1 A4:2 G4:1 F#4:1 Eb4:2 D4:2 -:4"), vol: 0.8 },
      { inst: "pad", notes: seq("D3:16 D3:16"), len: 15, vol: 0.25 },
    ],
    perc: { pattern: "d..t..t.", kind: { d: "doum", t: "tek" } },
  },
  // Brighter and quicker for Eid.
  eid: {
    bpm: 120,
    tracks: [
      { inst: "oud", notes: seq("D4:1 F#4:1 A4:1 D5:1 C5:1 Bb4:1 A4:2 G4:1 A4:1 Bb4:1 A4:1 G4:1 F#4:1 G4:2 A4:1 D5:1 C5:1 Bb4:1 A4:1 G4:1 F#4:1 Eb4:1 D4:4 -:4"), vol: 0.75 },
      { inst: "bell", notes: seq("-:8 D6:1 -:7 A5:1 -:7 -:8"), vol: 0.3 },
    ],
    perc: { pattern: "d.ttd.t.", kind: { d: "doum", t: "tek" } },
  },
  // A proud little march.
  march: {
    bpm: 108,
    tracks: [
      { inst: "chip", notes: seq("C5:2 C5:1 D5:1 E5:2 C5:2 G5:4 E5:4 F5:2 E5:2 D5:2 C5:2 D5:4 G4:4"), vol: 0.45 },
      { inst: "pluck", notes: seq("C3:2 G3:2 C3:2 G3:2 C3:2 G3:2 C3:2 G3:2 F3:2 C4:2 F3:2 C4:2 G3:2 D4:2 G3:2 B3:2"), vol: 0.5 },
    ],
    perc: { pattern: "x.x.xxx.", kind: { x: "snare" } },
  },
  musicbox: {
    bpm: 92,
    tracks: [
      { inst: "musicbox", notes: seq("C6:1 E6:1 G6:1 E6:1 D6:1 G6:1 B6:1 G6:1 A5:1 C6:1 E6:1 C6:1 G5:1 B5:1 D6:1 -:1 F5:1 A5:1 C6:1 A5:1 E5:1 G5:1 C6:1 -:1 D5:1 F5:1 A5:1 G5:2 -:2"), vol: 0.7 },
    ],
  },
  fall: {
    bpm: 80,
    tracks: [
      { inst: "pluck", notes: seq("A4:2 C5:2 E5:2 D5:2 C5:2 A4:2 G4:4 A4:2 C5:2 D5:2 E5:2 G5:2 E5:2 D5:4"), vol: 0.75 },
      { inst: "pad", notes: seq("A2:16 F2:8 G2:8"), len: 7, vol: 0.25 },
    ],
  },
  spring: {
    bpm: 96,
    tracks: [
      { inst: "flute", notes: seq("D5:2 F#5:1 A5:1 B5:2 A5:2 F#5:2 E5:2 D5:4 E5:2 F#5:2 A5:2 B5:1 A5:1 F#5:4 -:4"), len: 2, vol: 0.55 },
      { inst: "pluck", notes: seq("D3:4 A3:4 G3:4 A3:4 D3:4 A3:4 G3:4 A3:4"), vol: 0.4 },
    ],
  },
  summer: {
    bpm: 104,
    tracks: [
      { inst: "marimba", notes: seq("F5:1 A5:1 C6:1 A5:1 G5:2 C5:2 F5:1 A5:1 C6:1 D6:1 C6:2 A5:2 Bb5:1 A5:1 G5:1 F5:1 G5:2 C5:2 F5:4 -:4"), vol: 0.7 },
      { inst: "pad", notes: seq("F3:8 C3:8 Bb2:8 F3:8"), len: 7, vol: 0.2 },
    ],
  },
  silly: {
    bpm: 132,
    tracks: [
      { inst: "chip", notes: seq("C5:1 C5:1 G5:2 F#5:1 F5:1 E5:2 -:2 C5:1 D5:1 E5:1 C5:1 G4:4 -:4"), vol: 0.4 },
      { inst: "pluck", notes: seq("C3:2 -:2 G2:2 -:2 C3:2 -:2 G2:2 -:2"), vol: 0.5 },
    ],
  },
  chip: {
    bpm: 128,
    tracks: [
      { inst: "chip", notes: seq("E5:1 G5:1 A5:2 G5:1 E5:1 D5:2 C5:1 D5:1 E5:2 G5:2 -:2 A5:1 G5:1 E5:2 D5:2 C5:4"), vol: 0.35 },
      { inst: "pluck", notes: seq("C3:2 C3:2 A2:2 A2:2 F2:2 F2:2 G2:2 G2:2 C3:2 C3:2 A2:2 A2:2 F2:2 G2:2 C3:4"), vol: 0.5 },
    ],
  },
};

class Synth {
  ctx: AudioContext;
  master: GainNode;
  music: GainNode;
  timer: ReturnType<typeof setInterval> | null = null;
  noise: AudioBuffer;

  constructor() {
    this.ctx = new AudioContext();
    const comp = this.ctx.createDynamicsCompressor();
    comp.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.18;
    this.master.connect(comp);
    this.music = this.ctx.createGain();
    this.music.gain.value = 0.55;
    this.music.connect(this.master);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /** One note: an oscillator through an envelope (and sometimes a filter or vibrato). */
  tone(out: AudioNode, freq: number, at: number, opts: { type?: OscillatorType; attack?: number; decay: number; vol?: number; to?: number; vibrato?: number; filter?: number }) {
    const { ctx } = this;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? "sine";
    osc.frequency.setValueAtTime(freq, at);
    if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, at + opts.decay);
    if (opts.vibrato) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 5.5;
      depth.gain.value = freq * opts.vibrato;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(at);
      lfo.stop(at + opts.decay + 0.1);
    }
    const env = ctx.createGain();
    const attack = opts.attack ?? 0.005;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(opts.vol ?? 0.5, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + attack + opts.decay);
    let node: AudioNode = osc;
    if (opts.filter) {
      const lp = ctx.createBiquadFilter();
      lp.frequency.value = opts.filter;
      node = osc.connect(lp);
    }
    node.connect(env).connect(out);
    osc.start(at);
    osc.stop(at + attack + opts.decay + 0.05);
  }

  hiss(out: AudioNode, at: number, opts: { decay: number; freq: number; q?: number; vol?: number }) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = opts.freq;
    bp.Q.value = opts.q ?? 1;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(opts.vol ?? 0.3, at);
    env.gain.exponentialRampToValueAtTime(0.0001, at + opts.decay);
    src.connect(bp).connect(env).connect(out);
    src.start(at, Math.random() * 0.5);
    src.stop(at + opts.decay + 0.02);
  }

  play(out: AudioNode, inst: Instrument, m: number, at: number, beats: number, vol: number) {
    const f = hz(m);
    const v = vol * 0.5;
    switch (inst) {
      case "bell":
        this.tone(out, f, at, { decay: 1.4, vol: v });
        this.tone(out, f * 2.76, at, { decay: 0.5, vol: v * 0.3 });
        this.tone(out, f * 5.4, at, { decay: 0.2, vol: v * 0.12 });
        break;
      case "musicbox":
        this.tone(out, f, at, { decay: 1.1, vol: v });
        this.tone(out, f * 4, at, { decay: 0.15, vol: v * 0.15 });
        break;
      case "pluck":
        this.tone(out, f, at, { type: "triangle", decay: 0.45, vol: v });
        break;
      case "oud":
        this.tone(out, f * 1.01, at, { type: "sawtooth", decay: 0.55, vol: v * 0.6, filter: 1400, to: f });
        this.tone(out, f, at, { type: "triangle", decay: 0.6, vol: v * 0.5 });
        break;
      case "theremin":
        this.tone(out, f, at, { attack: 0.25, decay: beats, vol: v * 0.8, vibrato: 0.012 });
        break;
      case "flute":
        this.tone(out, f, at, { attack: 0.08, decay: beats, vol: v * 0.7, vibrato: 0.004 });
        this.hiss(out, at, { decay: 0.12, freq: f * 2, q: 3, vol: 0.04 });
        break;
      case "chip":
        this.tone(out, f, at, { type: "square", decay: 0.18, vol: v * 0.35 });
        break;
      case "marimba":
        this.tone(out, f, at, { decay: 0.4, vol: v });
        this.tone(out, f * 4, at, { decay: 0.05, vol: v * 0.25 });
        break;
      case "pad":
        this.tone(out, f, at, { type: "sawtooth", attack: 0.8, decay: beats, vol: v * 0.35, filter: 500 });
        this.tone(out, f * 1.005, at, { type: "sawtooth", attack: 0.8, decay: beats, vol: v * 0.35, filter: 500 });
        break;
    }
  }

  perc(out: AudioNode, kind: Perc, at: number) {
    if (kind === "sleigh") this.hiss(out, at, { decay: 0.12, freq: 9000, q: 2, vol: 0.18 });
    if (kind === "snare") this.hiss(out, at, { decay: 0.1, freq: 1800, vol: 0.15 });
    if (kind === "doum") this.tone(out, 140, at, { decay: 0.3, vol: 0.35, to: 70 });
    if (kind === "tek") this.hiss(out, at, { decay: 0.05, freq: 3500, q: 2, vol: 0.2 });
  }

  /** Loop a song until stop(). */
  start(song: SongDef) {
    this.stop();
    this.music.gain.cancelScheduledValues(this.ctx.currentTime);
    this.music.gain.setValueAtTime(0.55, this.ctx.currentTime);
    const eighth = 30 / song.bpm;
    const steps = Math.max(...song.tracks.map((t) => t.notes.length));
    let step = 0;
    let next = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => {
      while (next < this.ctx.currentTime + 0.25) {
        for (const t of song.tracks) {
          const m = t.notes[step % t.notes.length];
          if (m !== null) this.play(this.music, t.inst, m, next, (t.len ?? 1) * eighth * 2, t.vol ?? 0.6);
        }
        if (song.perc) {
          const c = song.perc.pattern[step % song.perc.pattern.length];
          if (song.perc.kind[c]) this.perc(this.music, song.perc.kind[c], next);
        }
        step = (step + 1) % steps;
        next += eighth;
      }
    }, 60);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const now = this.ctx.currentTime;
    this.music.gain.cancelScheduledValues(now);
    this.music.gain.setTargetAtTime(0, now, 0.15);
  }

  sfx(kind: Sfx) {
    const at = this.ctx.currentTime + 0.01;
    const out = this.master;
    switch (kind) {
      case "tick":
        this.tone(out, 880, at, { decay: 0.06, vol: 0.25, to: 660 });
        break;
      case "spooky":
        this.tone(out, 520, at, { attack: 0.05, decay: 0.6, vol: 0.3, to: 260, vibrato: 0.03 });
        this.hiss(out, at, { decay: 0.4, freq: 600, q: 0.7, vol: 0.08 });
        break;
      case "jingle":
        for (let i = 0; i < 3; i++) this.tone(out, hz(88 + i * 4), at + i * 0.05, { decay: 0.35, vol: 0.18 });
        this.hiss(out, at, { decay: 0.2, freq: 9000, q: 2, vol: 0.15 });
        break;
      case "chime":
        this.tone(out, hz(74), at, { decay: 0.6, vol: 0.2 });
        this.tone(out, hz(81), at + 0.08, { decay: 0.7, vol: 0.18 });
        break;
      case "drum":
        this.tone(out, 150, at, { decay: 0.25, vol: 0.4, to: 70 });
        this.hiss(out, at, { decay: 0.08, freq: 2000, vol: 0.12 });
        break;
      case "pop":
        this.tone(out, 300, at, { decay: 0.12, vol: 0.3, to: 1200 });
        this.hiss(out, at + 0.02, { decay: 0.15, freq: 5000, vol: 0.1 });
        break;
      case "boing":
        this.tone(out, 180, at, { decay: 0.35, vol: 0.3, to: 700, vibrato: 0.08 });
        break;
    }
  }
}

export type LookFxOptions = {
  /** Today's look, or undefined to work it out here (with ?look=… to preview). */
  look?: Look;
  /** Whether effects start on (undefined: the visitor's saved choice, default on). */
  on?: boolean;
  /** Called when the visitor switches effects on or off (default: remembered in this browser). */
  onToggle?: (on: boolean) => void;
};

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
};

/**
 * Start the effects on this page: <html data-look>, PXL's outfit, the drifting
 * sprites, the ghost and the sound dock. Returns { ghost, stop }; call ghost()
 * when a new page opens (client-side navigation).
 */
export function startLookFx(opts: LookFxOptions = {}) {
  const root = document.documentElement;
  const preview = new URLSearchParams(location.search).get("look");
  const look: Look = isLook(preview) ? preview : (opts.look ?? lookOf(Date.now()));
  const info = LOOK_FX[look];
  let on = opts.on ?? read("pxl-look-fx") !== "off";
  let sound = read("pxl-sound") === "on";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const style = document.createElement("style");
  style.textContent = CSS + outfitCss(look);
  document.head.append(style);

  // What drifts behind the page.
  const sky = document.createElement("div");
  sky.className = `lookfx-sky${["snow", "petal"].includes(info.sprites[0]) || look === "independence-day" || look === "army-day" ? " lookfx-outline" : ""}${look === "summer" ? " lookfx-rise" : ""}`;
  sky.setAttribute("aria-hidden", "true");
  sky.innerHTML = FLAKES.map((f, i) => {
    const sprite = SPRITES[info.sprites[i % info.sprites.length]];
    return `<span class="lookfx-flake" style="left:${f.left}%;width:${f.size}px;height:${f.size}px;animation-delay:${f.delay}s;animation-duration:${f.duration}s"><span class="lookfx-sway" style="--sway:${f.sway}px;animation-delay:${f.delay / 3}s">${svg(sprite, info.colors[i % info.colors.length])}</span></span>`;
  }).join("");

  // Sound: off until the visitor turns it on (and browsers need a click first).
  let synth: Synth | null = null;
  const audio = () => (synth ??= new Synth());
  const startMusic = () => {
    if (!sound || !on) return;
    const s = audio();
    void s.ctx.resume();
    s.start(SONGS[info.song]);
  };
  const onClick = (e: MouseEvent) => {
    if (!sound || !on || !(e.target instanceof Element)) return;
    if (e.target.closest(".lookfx-dock")) return;
    if (e.target.closest("button, a, summary, [role=button], input[type=submit], select")) audio().sfx(info.sfx);
  };
  document.addEventListener("click", onClick, true);
  // A saved "sound on" waits for the first click or key press (browsers block autoplay).
  const unlock = () => {
    startMusic();
    removeEventListener("pointerdown", unlock);
    removeEventListener("keydown", unlock);
  };
  if (sound) {
    addEventListener("pointerdown", unlock);
    addEventListener("keydown", unlock);
  }

  // The dock: effects on/off and sound on/off.
  const dock = document.createElement("div");
  dock.className = "lookfx-dock";
  const fxBtn = document.createElement("button");
  const soundBtn = document.createElement("button");
  fxBtn.type = soundBtn.type = "button";
  dock.append(fxBtn, soundBtn);

  const render = () => {
    if (on) {
      root.dataset.look = look;
      if (!reduced && !sky.isConnected) document.body.prepend(sky);
    } else {
      delete root.dataset.look;
      sky.remove();
    }
    fxBtn.textContent = info.icon;
    fxBtn.setAttribute("aria-pressed", String(on));
    fxBtn.setAttribute("aria-label", `${info.label} effects`);
    fxBtn.title = `${info.label} effects: ${on ? "on" : "off"}`;
    soundBtn.textContent = sound && on ? "♪" : "🔇";
    soundBtn.setAttribute("aria-pressed", String(sound && on));
    soundBtn.setAttribute("aria-label", `${info.label} music and sounds`);
    soundBtn.title = `${info.label} music and sounds: ${sound && on ? "on" : "off"}`;
    soundBtn.hidden = !on;
  };
  fxBtn.addEventListener("click", () => {
    on = !on;
    if (opts.onToggle) opts.onToggle(on);
    else write("pxl-look-fx", on ? "on" : "off");
    if (!on) synth?.stop();
    else startMusic();
    render();
  });
  soundBtn.addEventListener("click", () => {
    sound = !sound;
    write("pxl-sound", sound ? "on" : "off");
    if (sound) startMusic();
    else synth?.stop();
    render();
  });
  document.body.append(dock);
  render();

  // Halloween: a ghost floats across each page as it opens.
  const ghosts = new Set<HTMLElement>();
  const ghost = () => {
    if (!on || reduced || !info.ghost) return;
    const g = document.createElement("div");
    const rtl = Math.random() < 0.5;
    g.className = "lookfx-ghost";
    g.style.top = `${15 + Math.random() * 55}vh`;
    g.style.setProperty("--from", rtl ? "calc(100vw + 20px)" : "-80px");
    g.style.setProperty("--to", rtl ? "-80px" : "calc(100vw + 20px)");
    g.setAttribute("aria-hidden", "true");
    g.innerHTML = `<span style="${rtl ? "" : "transform:scaleX(-1)"}">${svg(GHOST, "#f0f2ff", { K: "#13162b" })}</span>`;
    document.body.append(g);
    ghosts.add(g);
    g.addEventListener("animationend", (e) => {
      if (e.target !== g) return;
      g.remove();
      ghosts.delete(g);
    });
    if (sound && synth) synth.sfx("spooky");
  };

  const setOn = (next: boolean) => {
    if (next === on) return;
    on = next;
    if (!on) synth?.stop();
    else startMusic();
    render();
  };

  return {
    ghost,
    setOn,
    stop() {
      synth?.stop();
      void synth?.ctx.close();
      document.removeEventListener("click", onClick, true);
      removeEventListener("pointerdown", unlock);
      removeEventListener("keydown", unlock);
      sky.remove();
      dock.remove();
      style.remove();
      for (const g of ghosts) g.remove();
    },
  };
}
