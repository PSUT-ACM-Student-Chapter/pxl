// Pure: the numbers behind the extra /graph charts (the PSUT TLE bot's ;plot
// perf, extreme, speed, curve, scatter, howgud and distrib). No database or
// network here, so they're tested in chart-data.test.ts.

export type RatingPoint = { at: number; oldRating: number; newRating: number };

/**
 * Performance per rated round, the TLE bot's way: undo Codeforces' new-account
 * boosts (the first six rounds when the first one ended ≤ 1200, else the
 * first round's 1500 start), then perf = old + 4 × delta.
 */
export function performances(history: RatingPoint[]) {
  const boostOld = [1400, 900, 550, 300, 150, 50];
  const boostNew = [900, 550, 300, 150, 50, 0];
  const lowStart = history.length > 0 && history[0].newRating <= 1200;
  return history.map((h, i) => {
    let { oldRating, newRating } = h;
    if (lowStart && i < 6) {
      oldRating += boostOld[i];
      newRating += boostNew[i];
    } else if (!lowStart && i === 0 && oldRating === 0) {
      oldRating += 1500;
    }
    return { at: h.at, perf: oldRating + 4 * (newRating - oldRating) };
  });
}

export type ContestSub = {
  contestId: number;
  index: string;
  rating: number | null;
  ok: boolean;
  /** Seconds after the round started (official participation only). */
  relative: number;
};

/**
 * Per rated round: the hardest problem solved during the round and the easiest
 * one left unsolved (ratings only; problems without a rating are skipped).
 */
export function extremes(rounds: { contestId: number; at: number }[], problemRatings: Map<number, Map<string, number>>, subs: ContestSub[]) {
  return rounds.flatMap(({ contestId, at }) => {
    const ratings = problemRatings.get(contestId);
    if (!ratings?.size) return [];
    const solved = new Set(subs.filter((s) => s.contestId === contestId && s.ok).map((s) => s.index));
    const solvedRatings = [...solved].map((i) => ratings.get(i)).filter((r): r is number => r != null);
    const unsolved = [...ratings].filter(([i]) => !solved.has(i)).map(([, r]) => r);
    const maxSolved = solvedRatings.length ? Math.max(...solvedRatings) : null;
    const minUnsolved = unsolved.length ? Math.min(...unsolved) : null;
    return maxSolved == null && minUnsolved == null ? [] : [{ at, maxSolved, minUnsolved }];
  });
}

/**
 * Average minutes spent per problem rating during rounds: the time since the
 * previous accepted problem in the same round (subproblems like E1/E2 carry
 * the earlier part's time over, as the TLE bot does).
 */
export function solveSpeeds(subs: ContestSub[]) {
  const byContest = new Map<number, ContestSub[]>();
  const firstOk = new Set<string>();
  for (const s of [...subs].sort((a, b) => a.relative - b.relative)) {
    const key = `${s.contestId}-${s.index}`;
    if (!s.ok || s.rating == null || firstOk.has(key)) continue;
    firstOk.add(key);
    byContest.set(s.contestId, [...(byContest.get(s.contestId) ?? []), s]);
  }
  const minutes = new Map<number, number[]>();
  for (const events of byContest.values()) {
    let last = 0;
    const parts = new Map<string, number>();
    for (const e of events) {
      let spent = e.relative - last;
      last = e.relative;
      if (/^[A-Z]\d$/.test(e.index)) {
        spent += parts.get(e.index[0]) ?? 0;
        parts.set(e.index[0], spent);
      }
      minutes.set(e.rating!, [...(minutes.get(e.rating!) ?? []), spent / 60]);
    }
  }
  return [...minutes]
    .map(([rating, list]) => ({ rating, minutes: Math.round(list.reduce((a, b) => a + b, 0) / list.length), n: list.length }))
    .sort((a, b) => a.rating - b.rating);
}

/** Total solved over time: one point per day with a solve (`times` in ms, any order). */
export function solveCurve(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b);
  const out: { at: number; total: number }[] = [];
  sorted.forEach((t, i) => {
    const day = Math.floor(t / 86400_000) * 86400_000;
    if (out.at(-1)?.at === day) out[out.length - 1].total = i + 1;
    else out.push({ at: day, total: i + 1 });
  });
  return out;
}

/** Solved gitguds by how far above (or below) the member's rating the problem was, in steps of 100. */
export function gitgudDeltas(quests: { problemRating: number; ratingAtRoll: number | null }[]) {
  const counts = new Map<number, number>();
  for (const q of quests) {
    const delta = Math.round((q.problemRating - (q.ratingAtRoll ?? 800)) / 100) * 100;
    const step = Math.max(-300, Math.min(500, delta));
    counts.set(step, (counts.get(step) ?? 0) + 1);
  }
  return Array.from({ length: 9 }, (_, i) => -300 + i * 100).map((delta) => ({ delta, n: counts.get(delta) ?? 0 }));
}

/** How many members sit in each 100-rating band (unrated members left out), from the lowest band to the highest. */
export function ratingBands(ratings: (number | null)[]) {
  const rated = ratings.filter((r): r is number => r != null);
  if (!rated.length) return [];
  const lo = Math.floor(Math.min(...rated) / 100) * 100;
  const hi = Math.floor(Math.max(...rated) / 100) * 100;
  const out: { band: number; n: number }[] = [];
  for (let b = lo; b <= hi; b += 100) out.push({ band: b, n: rated.filter((r) => r >= b && r < b + 100).length });
  return out;
}

/** At most `max` evenly spaced items, always keeping the first and last. */
export function thin<T>(items: T[], max: number) {
  if (items.length <= max) return items;
  const step = (items.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => items[Math.round(i * step)]);
}
