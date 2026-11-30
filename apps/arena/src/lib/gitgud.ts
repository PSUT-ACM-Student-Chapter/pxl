// Topics offered by the GIT GUD picker (Codeforces tag names).
export const GIT_GUD_TAGS = [
  "greedy",
  "math",
  "implementation",
  "constructive algorithms",
  "dp",
  "brute force",
  "sortings",
  "binary search",
  "number theory",
  "strings",
  "graphs",
  "trees",
  "data structures",
  "dfs and similar",
  "two pointers",
  "bitmasks",
  "combinatorics",
  "geometry",
] as const;

// Divisions, for Gimme's filter and the BY LETTER mode of gitgud and Gimme
// (matched against the contest's name).
export const DIVISIONS = [
  { id: "div1", label: "Div. 1", re: "Div\\. ?1" },
  { id: "div2", label: "Div. 2", re: "Div\\. ?2" },
  { id: "div3", label: "Div. 3", re: "Div\\. ?3" },
  { id: "div4", label: "Div. 4", re: "Div\\. ?4" },
  { id: "edu", label: "Educational", re: "Educational" },
] as const;
export type DivisionId = (typeof DIVISIONS)[number]["id"];

/** Problem letters for BY LETTER ("D" also covers D1 and D2). */
export const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export type Letter = (typeof LETTERS)[number];

export type Position = { div: DivisionId; letter: Letter };

/** How many division + letter picks a BY LETTER gitgud can choose from. */
export const MAX_POSITIONS = 8;

/**
 * A BY LETTER gitgud is stored with its topic set to its picks, like
 * "@div2:C,div3:E" (one random pick per roll; a reroll uses the same list).
 * Older gitguds stored a single "@div2:D", which reads the same way.
 */
export function positionsTag(list: Position[]) {
  const unique = [...new Map(list.map((p) => [`${p.div}:${p.letter}`, p])).keys()];
  return `@${unique.slice(0, MAX_POSITIONS).join(",")}`;
}

export function parsePositions(tag: string | null): Position[] | null {
  if (!tag?.startsWith("@")) return null;
  const parts = tag.slice(1).split(",");
  if (!parts.length || parts.length > MAX_POSITIONS) return null;
  const list: Position[] = [];
  for (const part of parts) {
    const m = /^(div1|div2|div3|div4|edu):([A-H])$/.exec(part);
    if (!m) return null;
    list.push({ div: m[1] as DivisionId, letter: m[2] as Letter });
  }
  return list;
}

/** One BY LETTER pick from a division and a letter (the bot's div/letter options, "div2-D" in button ids): null unless both are valid. */
export function letterPick(div?: string, letter?: string) {
  const picks = div && letter ? parsePositions(`@${div}:${letter}`) : null;
  return picks?.length === 1 ? picks : null;
}

/**
 * A split problem's next harder version after `index` (C1 → C2 → C3) that isn't in `solved`, from its versions
 * sorted easiest first, and the harder ones passed over because they were solved.
 */
export function nextVersionAfter<T extends { key: string; index: string }>(versions: T[], index: string, solved: Set<string>) {
  const harder = versions.filter((v) => v.index > index);
  const next = harder.find((v) => !solved.has(v.key)) ?? null;
  return { next, skipped: harder.filter((v) => !next || v.index < next.index).map((v) => v.index) };
}

/** "Div. 2 D". */
export function positionLabel(p: Position) {
  return `${DIVISIONS.find((d) => d.id === p.div)!.label} ${p.letter}`;
}

/** "Div. 2 C, Div. 3 E or Educational D". */
export function positionsLabel(list: Position[]) {
  const labels = list.map(positionLabel);
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}` : (labels[0] ?? "");
}

/** Which of the picks a problem (by its index, e.g. "D1") came from: those with its letter, or all of them. */
export function matchingPositions(list: Position[], problemIndex: string) {
  const same = list.filter((p) => p.letter === problemIndex[0]);
  return same.length ? same : list;
}

/**
 * BY RATING takes a range ("1400 to 1700"); a single rating is a range whose
 * ends match. Ratings are clamped to 800–3500 in steps of 100, and `to` is
 * never below `from` (like Gimme).
 */
export function ratingRange(from: number, to = from) {
  const clamp = (r: number) => Math.min(3500, Math.max(800, Math.round(r / 100) * 100));
  const lo = clamp(from);
  return { from: lo, to: Math.max(lo, clamp(to)) };
}

/** "1400", or "1400–1700" for a range. */
export function ratingLabel(from: number, to?: number | null) {
  return to && to > from ? `${from}–${to}` : `${from}`;
}

/** BY LETTER and rating ranges keep the rating secret until it's solved (knowing it's a "1900 D" defeats the point). */
export function hidesRating(q: { chosenTag: string | null; chosenRatingTo: number | null }) {
  return !!q.chosenTag?.startsWith("@") || q.chosenRatingTo != null;
}
