// PROGRESS (from the club's cftrack.py): for each rating, the last 20 rated
// solves, and how many of them were solo (no hints or editorial). 80% solo
// over 10+ problems means ready for +100; under 60% means step back. The same
// solo rate per topic shows weaknesses. Pure, so the tests can check it.

export const WINDOW = 20;
export const MIN_SAMPLE = 10;
export const MIN_TAG_SAMPLE = 3;
// A solve that took this many rejected tries, or this long since the first
// try, gets a "solo?" question (it may have needed the editorial).
export const STRUGGLE_WRONG = 3;
export const STRUGGLE_MS = 2 * 86400_000;

export type ProgressSolve = { rating: number; tags: string[]; help: boolean | null; solvedAt: Date };
export type RatingStatus = "calibrating" | "ready" | "consolidate" | "review";
export type TagStatus = "more-data" | "strong" | "practice" | "critical";

export function ratingStatus(solo: number, total: number): RatingStatus {
  if (total < MIN_SAMPLE) return "calibrating";
  const rate = solo / total;
  return rate >= 0.8 ? "ready" : rate >= 0.6 ? "consolidate" : "review";
}

export function tagStatus(solo: number, total: number): TagStatus {
  if (total < MIN_TAG_SAMPLE) return "more-data";
  const rate = solo / total;
  return rate >= 0.8 ? "strong" : rate >= 0.6 ? "practice" : "critical";
}

/** Not marked counts as solo. */
const isSolo = (s: Pick<ProgressSolve, "help">) => s.help !== true;

/** The last WINDOW solves at each rating, newest first. */
export function windowed(list: ProgressSolve[]) {
  const by = new Map<number, ProgressSolve[]>();
  for (const s of [...list].sort((a, b) => b.solvedAt.getTime() - a.solvedAt.getTime())) {
    const at = by.get(s.rating) ?? [];
    if (at.length < WINDOW) by.set(s.rating, [...at, s]);
  }
  return by;
}

export function progress(list: ProgressSolve[]) {
  const by = windowed(list);
  const ratings = [...by.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rating, rows]) => {
      const solo = rows.filter(isSolo).length;
      return { rating, total: rows.length, solo, status: ratingStatus(solo, rows.length), marked: rows.filter((r) => r.help !== null).length };
    });
  // Ready for the rating above the highest one that's "ready" (unless that's "ready" too, then it's covered).
  const top = ratings.filter((r) => r.status === "ready").at(-1);
  const readyFor = top && top.rating < 3500 ? top.rating + 100 : null;

  const tags = new Map<string, { total: number; solo: number }>();
  for (const rows of by.values())
    for (const s of rows)
      for (const t of s.tags) {
        if (t.startsWith("*")) continue;
        const x = tags.get(t) ?? { total: 0, solo: 0 };
        x.total++;
        if (isSolo(s)) x.solo++;
        tags.set(t, x);
      }
  const weakness = [...tags.entries()]
    .map(([tag, x]) => ({ tag, ...x, status: tagStatus(x.solo, x.total) }))
    .sort((a, b) => a.solo / a.total - b.solo / b.total || b.total - a.total);

  const sample = ratings.reduce((n, r) => n + r.total, 0);
  const marked = ratings.reduce((n, r) => n + r.marked, 0);
  return { ratings, readyFor, weakness, sample, marked };
}

/** Did this solve look like a struggle (worth asking "solo?")? */
export function struggled(t: { wrong: number; firstAt: Date } | null, solvedAt: Date) {
  if (!t) return false;
  return t.wrong >= STRUGGLE_WRONG || solvedAt.getTime() - t.firstAt.getTime() >= STRUGGLE_MS;
}
