// Is a trainer getting better from lecture to lecture? Compares the review-
// weighted average of their first lectures with their latest ones, for one
// question at a time. Pure, so the chart (client) and tests can share it.

export type TrendPoint = { reviews: number; value: number | null };
export type TrendVerdict = "improving" | "steady" | "dipping" | "new";
export type Trend = { verdict: TrendVerdict; first: number | null; latest: number | null; window: number };

/** Lectures needed before we call a direction. */
export const MIN_LECTURES = 4;
/** Change on the 1–5 scale that counts as a real move, not noise. */
export const THRESHOLD = 0.2;

function weighted(points: TrendPoint[]) {
  let sum = 0;
  let n = 0;
  for (const p of points) {
    if (p.value == null || p.reviews === 0) continue;
    sum += p.value * p.reviews;
    n += p.reviews;
  }
  return n ? Math.round((sum / n) * 100) / 100 : null;
}

/** `points` oldest first, lectures without reviews already removed. */
export function lectureTrend(points: TrendPoint[]): Trend {
  const rated = points.filter((p) => p.value != null && p.reviews > 0);
  if (rated.length < MIN_LECTURES) return { verdict: "new", first: null, latest: null, window: 0 };
  // First third vs last third (at most 3 lectures each), so a long history
  // compares where they started with where they are now.
  const window = Math.min(3, Math.floor(rated.length / 2));
  const first = weighted(rated.slice(0, window))!;
  const latest = weighted(rated.slice(-window))!;
  const delta = latest - first;
  const verdict = delta >= THRESHOLD ? "improving" : delta <= -THRESHOLD ? "dipping" : "steady";
  return { verdict, first, latest, window };
}
