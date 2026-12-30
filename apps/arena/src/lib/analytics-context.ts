// Coarse, privacy-safe user-state & problem-difficulty bucketing helpers for Arena analytics.
// Pure functions with zero DB or runtime side effects.

const DAY_MS = 86_400_000;
const SEVEN_DAYS_MS = 7 * DAY_MS;

export type DaysSinceSignupBucket = "<1d" | "1-7d" | "8-30d" | "31-90d" | "90d+";
export type RatingBand = "unrated" | "<1200" | "1200-1599" | "1600-1999" | "2000+";
export type QueryLenBucket = "1-2" | "3-5" | "6-12" | "13+";

export function daysSinceSignupBucket(
  createdAt: Date | null | undefined,
  nowMs: number = Date.now(),
): DaysSinceSignupBucket | undefined {
  if (!createdAt || !Number.isFinite(createdAt.getTime())) return undefined;
  const days = Math.max(0, (nowMs - createdAt.getTime()) / DAY_MS);
  if (days < 1) return "<1d";
  if (days <= 7) return "1-7d";
  if (days <= 30) return "8-30d";
  if (days <= 90) return "31-90d";
  return "90d+";
}

export function ratingBand(rating: number | null | undefined): RatingBand {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) return "unrated";
  if (rating < 1200) return "<1200";
  if (rating < 1600) return "1200-1599";
  if (rating < 2000) return "1600-1999";
  return "2000+";
}

/** Signed difficulty delta (`problemRating - userRating`) rounded to nearest 100, or undefined if either is unrated. */
export function computeRatingDelta(
  problemRating: number | null | undefined,
  userRating: number | null | undefined,
): number | undefined {
  if (
    typeof problemRating !== "number" ||
    !Number.isFinite(problemRating) ||
    problemRating <= 0 ||
    typeof userRating !== "number" ||
    !Number.isFinite(userRating) ||
    userRating <= 0
  ) {
    return undefined;
  }
  return Math.round((problemRating - userRating) / 100) * 100;
}

export function queryLenBucket(len: number): QueryLenBucket {
  if (len <= 2) return "1-2";
  if (len <= 5) return "3-5";
  if (len <= 12) return "6-12";
  return "13+";
}

/**
 * Only emit `cf_problem_solved` for solves after `max(cfVerifiedAt, now - 7d)` so initial
 * Codeforces handle verification never floods PostHog with historical backfills.
 */
export function shouldEmitCfSolveEvent(
  solvedAt: Date,
  cfVerifiedAt: Date | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const solvedMs = solvedAt.getTime();
  if (!Number.isFinite(solvedMs)) return false;
  const sevenDaysAgo = nowMs - SEVEN_DAYS_MS;
  const verifiedMs = cfVerifiedAt && Number.isFinite(cfVerifiedAt.getTime()) ? cfVerifiedAt.getTime() : 0;
  const cutoff = Math.max(sevenDaysAgo, verifiedMs);
  return solvedMs >= cutoff && solvedMs <= nowMs + 60_000;
}
