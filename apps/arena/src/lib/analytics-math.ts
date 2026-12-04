import { addDaysKey, ammanMidnight, dayKey, weekStart } from "./scoring";

export const ANALYTICS_RANGES = ["7d", "30d", "90d", "6m", "all"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export function parseAnalyticsRange(v: string | undefined): AnalyticsRange {
  return (ANALYTICS_RANGES as readonly string[]).includes(v ?? "") ? (v as AnalyticsRange) : "30d";
}

/** Rounded integer percentage (0..100), returning 0 when denominator is 0. */
export function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

/** Period-over-period percentage change, or null when previous period was 0. */
export function deltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

export type FunnelStep = {
  id: string;
  label: string;
  count: number;
  pctOfTotal: number;
  conversionFromPrev: number | null;
};

/** Build an ordered activation funnel with share-of-total and step-to-step conversion %. */
export function buildFunnel(steps: { id: string; label: string; count: number }[]): FunnelStep[] {
  const total = steps[0]?.count ?? 0;
  return steps.map((s, i) => ({
    ...s,
    pctOfTotal: pct(s.count, total),
    conversionFromPrev: i === 0 ? null : pct(s.count, steps[i - 1].count),
  }));
}

export type TimeBucket = {
  key: string;
  label: string;
  shortLabel: string;
  startMs: number;
  endMs: number;
};

export type GrowthPoint = {
  key: string;
  label: string;
  shortLabel: string;
  signups: number;
  cumulative: number;
};

export type PulsePoint = {
  key: string;
  label: string;
  shortLabel: string;
  active: number;
  solves: number;
  contestants: number;
  contestEntries: number;
  medianDifficulty: number | null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Build Amman-time buckets matching the chosen duration:
 * - 7d  → 7 daily buckets
 * - 30d → 15 two-day buckets
 * - 90d → 13 weekly buckets
 * - 6m  → 26 weekly buckets
 * - all → 12 monthly buckets
 */
export function buildTimeBuckets(range: AnalyticsRange, nowMs: number): { buckets: TimeBucket[]; granularity: string } {
  const dayMs = 86400_000;
  const todayKey = dayKey(new Date(nowMs));

  if (range === "7d") {
    const buckets: TimeBucket[] = Array.from({ length: 7 }, (_, i) => {
      const k = addDaysKey(todayKey, -(6 - i));
      const startMs = ammanMidnight(k).getTime();
      return { key: k, label: k, shortLabel: k.slice(5), startMs, endMs: startMs + dayMs };
    });
    return { buckets, granularity: "daily · 7 days" };
  }

  if (range === "30d") {
    const buckets: TimeBucket[] = Array.from({ length: 15 }, (_, i) => {
      const k = addDaysKey(todayKey, -2 * (14 - i) - 1);
      const startMs = ammanMidnight(k).getTime();
      return { key: k, label: `${k} (2d)`, shortLabel: k.slice(5), startMs, endMs: startMs + 2 * dayMs };
    });
    return { buckets, granularity: "2-day · 30 days" };
  }

  if (range === "90d" || range === "6m") {
    const weeks = range === "90d" ? 13 : 26;
    const thisWkKey = dayKey(weekStart(new Date(nowMs)));
    const buckets: TimeBucket[] = Array.from({ length: weeks }, (_, i) => {
      const k = addDaysKey(thisWkKey, -7 * (weeks - 1 - i));
      const startMs = ammanMidnight(k).getTime();
      return { key: k, label: `Week of ${k}`, shortLabel: k.slice(5), startMs, endMs: startMs + 7 * dayMs };
    });
    return { buckets, granularity: `weekly · ${weeks} weeks` };
  }

  // "all" → last 12 calendar months (Amman time)
  const [y0, m0] = todayKey.split("-").map(Number);
  const buckets: TimeBucket[] = Array.from({ length: 12 }, (_, i) => {
    const offset = 11 - i;
    const totalMonths = y0 * 12 + (m0 - 1) - offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    const nextTotal = totalMonths + 1;
    const ny = Math.floor(nextTotal / 12);
    const nm = (nextTotal % 12) + 1;
    const k = `${y}-${String(m).padStart(2, "0")}-01`;
    const nk = `${ny}-${String(nm).padStart(2, "0")}-01`;
    const startMs = ammanMidnight(k).getTime();
    const endMs = ammanMidnight(nk).getTime();
    return { key: k.slice(0, 7), label: `${MONTHS[m - 1]} ${y}`, shortLabel: MONTHS[m - 1], startMs, endMs };
  });
  return { buckets, granularity: "monthly · 12 months" };
}
