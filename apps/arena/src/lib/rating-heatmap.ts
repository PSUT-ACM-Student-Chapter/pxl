import { addDaysKey, dayKey } from "@/lib/scoring";

/** Per-day solve count and highest rated solve (Amman calendar day). */
export type DayRatingSummary = {
  count: number;
  maxRating: number | null;
};

export type RatingHeatTierId =
  | "empty"
  | "unrated"
  | "newbie"
  | "pupil"
  | "specialist"
  | "expert"
  | "cm"
  | "master"
  | "gm"
  | "igm"
  | "lgm";

export type RatingHeatTier = {
  id: RatingHeatTierId;
  cls: string;
  label: string;
  rank: string;
};

/** Codeforces rating tiers for the heatmap legend (lowest to highest). */
export const RATING_HEAT_TIERS: readonly RatingHeatTier[] = [
  { id: "newbie", cls: "bg-(--rheat-newbie)", label: "<1200", rank: "Newbie" },
  { id: "pupil", cls: "bg-(--rheat-pupil)", label: "1200", rank: "Pupil" },
  { id: "specialist", cls: "bg-(--rheat-specialist)", label: "1400", rank: "Specialist" },
  { id: "expert", cls: "bg-(--rheat-expert)", label: "1600", rank: "Expert" },
  { id: "cm", cls: "bg-(--rheat-cm)", label: "1900", rank: "Candidate Master" },
  { id: "master", cls: "bg-(--rheat-master)", label: "2100", rank: "Master" },
  { id: "gm", cls: "bg-(--rheat-gm)", label: "2400", rank: "Grandmaster" },
  { id: "igm", cls: "bg-(--rheat-igm)", label: "2600", rank: "International Grandmaster" },
  { id: "lgm", cls: "bg-(--rheat-lgm)", label: "3000+", rank: "Legendary Grandmaster" },
] as const;

export const EMPTY_HEAT_TIER: RatingHeatTier = {
  id: "empty",
  cls: "bg-(--heat-0)",
  label: "0",
  rank: "No solves",
};

export const UNRATED_HEAT_TIER: RatingHeatTier = {
  id: "unrated",
  cls: "bg-(--rheat-unrated)",
  label: "unrated",
  rank: "Unrated",
};

/** Map a day's solve summary to its Codeforces rating-based heatmap tier. */
export function ratingHeatTier(day: DayRatingSummary | undefined): RatingHeatTier {
  if (!day || day.count <= 0) return EMPTY_HEAT_TIER;
  const r = day.maxRating;
  if (r == null) return UNRATED_HEAT_TIER;
  if (r < 1200) return RATING_HEAT_TIERS[0];
  if (r < 1400) return RATING_HEAT_TIERS[1];
  if (r < 1600) return RATING_HEAT_TIERS[2];
  if (r < 1900) return RATING_HEAT_TIERS[3];
  if (r < 2100) return RATING_HEAT_TIERS[4];
  if (r < 2400) return RATING_HEAT_TIERS[5];
  if (r < 2600) return RATING_HEAT_TIERS[6];
  if (r < 3000) return RATING_HEAT_TIERS[7];
  return RATING_HEAT_TIERS[8];
}

/** Aggregate solves into per-day counts and maximum problem rating (Amman time). */
export function buildRatingPerDay(
  items: Iterable<{ solvedAt: Date; problemRating: number | null }>,
): Map<string, DayRatingSummary> {
  const map = new Map<string, DayRatingSummary>();
  for (const s of items) {
    const key = dayKey(s.solvedAt);
    const prev = map.get(key);
    const rating = s.problemRating && s.problemRating > 0 ? s.problemRating : null;
    if (!prev) {
      map.set(key, { count: 1, maxRating: rating });
    } else {
      prev.count += 1;
      if (rating != null && (prev.maxRating == null || rating > prev.maxRating)) {
        prev.maxRating = rating;
      }
    }
  }
  return map;
}

/** Distinct calendar years present in `dayKeys`, sorted newest first. */
export function availableYears(dayKeys: Iterable<string>): number[] {
  const years = new Set<number>();
  for (const key of dayKeys) {
    const y = Number(key.slice(0, 4));
    if (Number.isInteger(y) && y > 1970) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}

export const ROLLING_WEEKS = 53;

export type HeatmapCell = {
  key: string;
  count: number;
  maxRating: number | null;
  /** Out-of-range padding cell (before Jan 1, after Dec 31, or future in rolling mode). */
  hidden: boolean;
};

/**
 * Build Sunday-first week columns for either the rolling last 53 weeks ("last")
 * or a full calendar year (e.g. 2024).
 */
export function buildHeatmapColumns(
  perDay: Map<string, DayRatingSummary>,
  todayKey: string,
  year: number | "last",
): HeatmapCell[][] {
  if (year === "last") {
    const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
    const firstKey = addDaysKey(todayKey, -weekday - (ROLLING_WEEKS - 1) * 7);
    return Array.from({ length: ROLLING_WEEKS }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => {
        const key = addDaysKey(firstKey, w * 7 + d);
        const info = perDay.get(key);
        return {
          key,
          count: info?.count ?? 0,
          maxRating: info?.maxRating ?? null,
          hidden: key > todayKey,
        };
      }),
    );
  }

  const jan1 = `${year}-01-01`;
  const dec31 = `${year}-12-31`;
  const startDow = new Date(`${jan1}T00:00:00Z`).getUTCDay();
  const endDow = new Date(`${dec31}T00:00:00Z`).getUTCDay();
  const firstKey = addDaysKey(jan1, -startDow);
  const lastKey = addDaysKey(dec31, 6 - endDow);
  const totalDays =
    Math.round((new Date(`${lastKey}T00:00:00Z`).getTime() - new Date(`${firstKey}T00:00:00Z`).getTime()) / 86_400_000) +
    1;
  const weeks = Math.round(totalDays / 7);
  const prefix = `${year}-`;

  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const key = addDaysKey(firstKey, w * 7 + d);
      const inYear = key.startsWith(prefix);
      const info = inYear ? perDay.get(key) : undefined;
      return {
        key,
        count: info?.count ?? 0,
        maxRating: info?.maxRating ?? null,
        hidden: !inYear,
      };
    }),
  );
}
