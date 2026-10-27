// The Arena dresses up: a look for each season, and for Jordan's holidays (plus
// a few fun ones). A look picks what drifts behind the page, what PXL wears,
// the checker strip's colors and PXL's greeting. Everything follows Amman's
// calendar; Islamic holidays use the Umm al-Qura Hijri calendar, so they move
// on their own every year (official dates can still shift by a day).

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

export type Sprite = "leaf" | "snow" | "petal" | "light" | "star" | "crescent" | "confetti" | "bat" | "pumpkin" | "heart" | "question";

export type LookInfo = {
  label: string;
  icon: string;
  /** What PXL says on the home page (seasons keep "ready player 1?"). */
  greeting?: string;
  /** What drifts behind the page, and in which colors (summer's light rises instead). */
  sprites: Sprite[];
  colors: string[];
  /** The checker strip under the top bar: [light mode, dark mode]. */
  check: [string, string];
  /** How many pixel rows PXL's outfit sticks up above his head (he needs room up there). */
  headroom: number;
};

const GOLD = ["#f2b134", "#f2d046"];
const CONFETTI = ["#e0457b", "#3ddc5f", "#0085ca", "#f2b134", "#9a8ae6"];
const JORDAN = ["#ce1126", "#007a3d", "#13162b", "#ffffff"];

export const LOOKS: Record<Look, LookInfo> = {
  fall: { label: "fall", icon: "🍂", sprites: ["leaf"], colors: ["#e07b24", "#c4452b", "#e2a43a"], check: ["#d9772b", "#8a4a1c"], headroom: 3 },
  winter: { label: "winter", icon: "❄", sprites: ["snow"], colors: ["#ffffff"], check: ["#7fb8e0", "#3d6488"], headroom: 4 },
  spring: { label: "spring", icon: "🌸", sprites: ["petal"], colors: ["#f4a6c0", "#f7c6d6", "#ffffff"], check: ["#e889a9", "#8a4a63"], headroom: 4 },
  summer: { label: "summer", icon: "☀", sprites: ["light"], colors: GOLD, check: ["#f2b134", "#8a6620"], headroom: 0 },
  ramadan: { label: "Ramadan", icon: "🌙", greeting: "Ramadan Kareem!", sprites: ["star", "crescent", "star"], colors: GOLD, check: ["#5b4b9a", "#3a2f66"], headroom: 6 },
  "eid-al-fitr": { label: "Eid al-Fitr", icon: "🎉", greeting: "Eid Mubarak!", sprites: ["confetti", "star", "confetti"], colors: CONFETTI, check: ["#3ddc5f", "#1f6b33"], headroom: 2 },
  "eid-al-adha": { label: "Eid al-Adha", icon: "🐑", greeting: "Eid al-Adha Mubarak!", sprites: ["confetti", "star", "confetti"], colors: CONFETTI, check: ["#3ddc5f", "#1f6b33"], headroom: 2 },
  "hijri-new-year": { label: "Hijri New Year", icon: "🌙", greeting: "Happy Hijri New Year!", sprites: ["crescent", "star"], colors: GOLD, check: ["#007a3d", "#0f4a2a"], headroom: 6 },
  mawlid: { label: "Mawlid", icon: "🌙", greeting: "Blessed Mawlid an-Nabi!", sprites: ["star", "crescent"], colors: GOLD, check: ["#007a3d", "#0f4a2a"], headroom: 6 },
  "isra-miraj": { label: "Isra and Mi'raj", icon: "✨", greeting: "Blessed Isra and Mi'raj!", sprites: ["star"], colors: GOLD, check: ["#0b1f4b", "#22306a"], headroom: 6 },
  "independence-day": { label: "Independence Day", icon: "🇯🇴", greeting: "Happy Independence Day, Jordan!", sprites: ["confetti", "star"], colors: JORDAN, check: ["#ce1126", "#7a1220"], headroom: 3 },
  "army-day": { label: "Army Day", icon: "🇯🇴", greeting: "Happy Army Day and Great Arab Revolt Day!", sprites: ["confetti", "star"], colors: JORDAN, check: ["#007a3d", "#0f4a2a"], headroom: 3 },
  "labour-day": { label: "Labour Day", icon: "🛠", greeting: "Happy Labour Day! (keep grinding)", sprites: ["confetti"], colors: ["#f2b134", "#e07b24"], check: ["#f2b134", "#8a6620"], headroom: 3 },
  "mothers-day": { label: "Mother's Day", icon: "💐", greeting: "Happy Mother's Day! Call your mom.", sprites: ["heart", "petal"], colors: ["#e0457b", "#f4a6c0"], check: ["#e889a9", "#8a4a63"], headroom: 5 },
  "new-year": { label: "New Year", icon: "🎆", greeting: "Happy New Year! New year, new rating.", sprites: ["confetti", "star"], colors: CONFETTI, check: ["#f2b134", "#8a6620"], headroom: 7 },
  christmas: { label: "Christmas", icon: "🎄", greeting: "Merry Christmas!", sprites: ["snow", "star"], colors: ["#ffffff", "#f2d046"], check: ["#c4302b", "#7a1a1a"], headroom: 6 },
  halloween: { label: "Halloween", icon: "🎃", greeting: "Happy Halloween! Boo.", sprites: ["bat", "pumpkin", "bat"], colors: ["#7b5cc4", "#e07b24"], check: ["#e07b24", "#8a4a1c"], headroom: 7 },
  "april-fools": { label: "April Fools", icon: "🃏", greeting: "Your rating dropped 500 points. (April Fools!)", sprites: ["question"], colors: CONFETTI, check: ["#9a8ae6", "#4f4580"], headroom: 6 },
};

const FORMATS = {
  gregory: new Intl.DateTimeFormat("en-u-ca-gregory", { timeZone: "Asia/Amman", month: "numeric", day: "numeric" }),
  "islamic-umalqura": new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { timeZone: "Asia/Amman", month: "numeric", day: "numeric" }),
};

/** Day and month in Amman, on the Gregorian and Hijri calendars. */
function ammanDate(now: number, calendar: keyof typeof FORMATS) {
  const parts = FORMATS[calendar].formatToParts(new Date(now));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { month: get("month"), day: get("day") };
}

/** The season in Amman at `now` (meteorological: Dec–Feb is winter). */
export function seasonOf(now: number): Season {
  return SEASONS[Math.floor((ammanDate(now, "gregory").month % 12) / 3)];
}

// [holiday, calendar, month, first day, last day]. The first match wins: the
// Eids first, Ramadan last (so one-day holidays still show during it).
const DATES: [Holiday, "gregory" | "islamic-umalqura", number, number, number][] = [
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

/**
 * What to show: the holiday or season, unless the member switched the effects
 * off. The `pxl-season` cookie can also name a look (handy for previewing).
 */
export function pickLook(cookie: string | undefined, now: number): { on: boolean; look: Look } {
  if (cookie && cookie in LOOKS) return { on: true, look: cookie as Look };
  return { on: cookie !== "off", look: holidayOf(now) ?? seasonOf(now) };
}
