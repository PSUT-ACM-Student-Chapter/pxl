// Pure HIIT analytics math, cohort breakdowns, user-impact lift calculations,
// and per-day diagnostic aggregations. Zero DB or React dependencies so every
// calculation is unit-testable and reusable across Arena surfaces.

export const HIIT_RATING_TIERS = ["unrated", "under_1200", "1200_1399", "1400_plus"] as const;
export type HiitRatingTier = (typeof HIIT_RATING_TIERS)[number];

export const HIIT_RATING_TIER_LABELS: Record<HiitRatingTier, string> = {
  unrated: "Unrated",
  under_1200: "< 1200",
  "1200_1399": "1200–1399",
  "1400_plus": "1400+",
};

export function hiitRatingTierFor(rating: number | null | undefined): HiitRatingTier {
  if (rating == null || !Number.isFinite(rating) || rating <= 0) return "unrated";
  if (rating < 1200) return "under_1200";
  if (rating < 1400) return "1200_1399";
  return "1400_plus";
}

export function medianNumber(values: readonly number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export function roundPct(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / total) * 100)));
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export type HiitImpactInputRow = {
  userId: string;
  daysSolved: number;
  beforeSolves28d: number;
  duringSolves: number;
  afterSolves28d: number;
  /** Net CF rating delta across rated contests in [startsAt, endsAt + 28d], or null if no rated contest. */
  ratingDelta: number | null;
};

export type HiitImpactSummary = {
  cohortMinDays: number;
  cohortSize: number;
  duringReady: boolean;
  afterReady: boolean;
  beforeWeeklyAvg: number | null;
  duringWeeklyAvg: number | null;
  afterWeeklyAvg: number | null;
  liftDuringPct: number | null;
  liftAfterPct: number | null;
  ratedSampleSize: number;
  avgRatingDelta: number | null;
  medianRatingDelta: number | null;
  improvedRatingCount: number;
};

/**
 * Evaluate before (28d pre-campaign) vs during vs after (28d post-campaign) weekly CF solve pace
 * and CF rating changes for active HIIT participants (`>= min(3, unlockedCount)` days solved).
 * Guards against noisy early-campaign division (requires >= 3 campaign days for "during" weekly rate
 * and >= 7 post-campaign days for "after" weekly rate).
 */
export function computeHiitImpactMetrics(opts: {
  rows: readonly HiitImpactInputRow[];
  unlockedCount: number;
  campaignElapsedDays: number;
  afterElapsedDays: number;
}): HiitImpactSummary {
  const cohortMinDays = opts.unlockedCount <= 0 ? 1 : Math.min(3, opts.unlockedCount);
  const cohort = opts.rows.filter((r) => r.daysSolved >= cohortMinDays);
  const cohortSize = cohort.length;
  const duringReady = opts.campaignElapsedDays >= 3;
  const afterReady = opts.afterElapsedDays >= 7;

  if (cohortSize === 0) {
    return {
      cohortMinDays,
      cohortSize: 0,
      duringReady,
      afterReady,
      beforeWeeklyAvg: null,
      duringWeeklyAvg: null,
      afterWeeklyAvg: null,
      liftDuringPct: null,
      liftAfterPct: null,
      ratedSampleSize: 0,
      avgRatingDelta: null,
      medianRatingDelta: null,
      improvedRatingCount: 0,
    };
  }

  const beforeWeeks = 4; // 28 days
  const duringWeeks = Math.max(3, opts.campaignElapsedDays) / 7;
  const afterWeeks = Math.min(28, Math.max(7, opts.afterElapsedDays)) / 7;

  const beforeWeeklyRaw = cohort.reduce((acc, r) => acc + r.beforeSolves28d / beforeWeeks, 0) / cohortSize;
  const duringWeeklyRaw = duringReady
    ? cohort.reduce((acc, r) => acc + r.duringSolves / duringWeeks, 0) / cohortSize
    : null;
  const afterWeeklyRaw = afterReady
    ? cohort.reduce((acc, r) => acc + r.afterSolves28d / afterWeeks, 0) / cohortSize
    : null;

  const liftDuringPct =
    duringWeeklyRaw != null && beforeWeeklyRaw > 0
      ? Math.round(((duringWeeklyRaw - beforeWeeklyRaw) / beforeWeeklyRaw) * 100)
      : null;
  const liftAfterPct =
    afterWeeklyRaw != null && beforeWeeklyRaw > 0
      ? Math.round(((afterWeeklyRaw - beforeWeeklyRaw) / beforeWeeklyRaw) * 100)
      : null;

  const ratingDeltas = cohort.map((r) => r.ratingDelta).filter((d): d is number => d != null && Number.isFinite(d));
  const ratedSampleSize = ratingDeltas.length;
  const avgRatingDelta =
    ratedSampleSize > 0 ? Math.round(ratingDeltas.reduce((a, b) => a + b, 0) / ratedSampleSize) : null;
  const medDelta = medianNumber(ratingDeltas);
  const medianRatingDelta = medDelta != null ? Math.round(medDelta) : null;
  const improvedRatingCount = ratingDeltas.filter((d) => d > 0).length;

  return {
    cohortMinDays,
    cohortSize,
    duringReady,
    afterReady,
    beforeWeeklyAvg: round1(beforeWeeklyRaw),
    duringWeeklyAvg: duringWeeklyRaw != null ? round1(duringWeeklyRaw) : null,
    afterWeeklyAvg: afterWeeklyRaw != null ? round1(afterWeeklyRaw) : null,
    liftDuringPct,
    liftAfterPct,
    ratedSampleSize,
    avgRatingDelta,
    medianRatingDelta,
    improvedRatingCount,
  };
}

export type HiitCohortParticipant = {
  userId: string;
  batch: number | null;
  rating: number | null;
  solvedDays: number;
  onTimeDays: number;
  usedIde: boolean;
};

export type HiitCohortRow = {
  key: string;
  label: string;
  participants: number;
  solvers: number;
  avgDaysSolved: number;
  onTimePct: number;
  highCompletionPct: number;
  ideAdoptionPct: number;
};

function summarizeCohortGroup(
  key: string,
  label: string,
  members: readonly HiitCohortParticipant[],
  unlockedCount: number,
): HiitCohortRow {
  const participants = members.length;
  const solvers = members.filter((m) => m.solvedDays > 0);
  const totalSolved = members.reduce((acc, m) => acc + m.solvedDays, 0);
  const totalOnTime = members.reduce((acc, m) => acc + m.onTimeDays, 0);
  const highThreshold = unlockedCount > 0 ? Math.max(1, Math.ceil(unlockedCount * 0.7)) : Number.POSITIVE_INFINITY;
  const highCompletionCount = solvers.filter((m) => m.solvedDays >= highThreshold).length;
  const ideSolvers = solvers.filter((m) => m.usedIde).length;

  return {
    key,
    label,
    participants,
    solvers: solvers.length,
    avgDaysSolved: solvers.length > 0 ? round1(totalSolved / solvers.length) : 0,
    onTimePct: roundPct(totalOnTime, totalSolved),
    highCompletionPct: roundPct(highCompletionCount, solvers.length),
    ideAdoptionPct: roundPct(ideSolvers, solvers.length),
  };
}

/** Group HIIT participants into PSUT Batch cohorts and CF Rating Tier cohorts. */
export function buildHiitCohortBreakdowns(
  participants: readonly HiitCohortParticipant[],
  unlockedCount: number,
): { byBatch: HiitCohortRow[]; byRatingTier: HiitCohortRow[] } {
  const batchGroups = new Map<string, { label: string; sortKey: number; rows: HiitCohortParticipant[] }>();
  for (const p of participants) {
    const key = p.batch != null ? String(p.batch) : "other";
    const existing = batchGroups.get(key);
    if (existing) {
      existing.rows.push(p);
    } else {
      batchGroups.set(key, {
        label: p.batch != null ? `Batch ${p.batch}` : "Unset / Alumni",
        sortKey: p.batch != null ? p.batch : -1,
        rows: [p],
      });
    }
  }
  const byBatch = [...batchGroups.entries()]
    .sort(([, a], [, b]) => b.sortKey - a.sortKey)
    .map(([key, g]) => summarizeCohortGroup(key, g.label, g.rows, unlockedCount));

  const tierGroups = new Map<HiitRatingTier, HiitCohortParticipant[]>(
    HIIT_RATING_TIERS.map((tier) => [tier, []]),
  );
  for (const p of participants) {
    tierGroups.get(hiitRatingTierFor(p.rating))?.push(p);
  }
  const byRatingTier = HIIT_RATING_TIERS.map((tier) =>
    summarizeCohortGroup(tier, HIIT_RATING_TIER_LABELS[tier], tierGroups.get(tier) ?? [], unlockedCount),
  ).filter((row) => row.participants > 0);

  return { byBatch, byRatingTier };
}

export type HiitDayDiagnosticInput = {
  dayId: string;
  dayNumber: number;
  day: string;
  title: string;
  rating: number | null;
  topic: string | null;
  hasHints: boolean;
  hasEditorial: boolean;
  hasCfKey: boolean;
  solvers: number;
  onTimeSolvers: number;
  wrongTries: readonly number[];
  hintsOpenedUsers: number;
  editorialOpenedUsers: number;
  ideUsers: number;
};

export type HiitDayDiagnosticRow = {
  dayId: string;
  dayNumber: number;
  day: string;
  title: string;
  rating: number | null;
  topic: string | null;
  hasHints: boolean;
  hasEditorial: boolean;
  hasCfKey: boolean;
  solvers: number;
  onTimeSolvers: number;
  upsolvedSolvers: number;
  solveRatePct: number;
  onTimePct: number;
  medianWrongTries: number | null;
  hintOpenPct: number | null;
  editorialOpenPct: number | null;
  idePct: number | null;
};

/** Compute per-day problem evaluation diagnostics (difficulty calibration, hints/editorial usage, IDE share). */
export function buildHiitDayDiagnostics(
  days: readonly HiitDayDiagnosticInput[],
  audienceBase: number,
): HiitDayDiagnosticRow[] {
  return days.map((d) => {
    const denom = Math.max(audienceBase, d.solvers, 1);
    const medWa = medianNumber(d.wrongTries);
    return {
      dayId: d.dayId,
      dayNumber: d.dayNumber,
      day: d.day,
      title: d.title,
      rating: d.rating,
      topic: d.topic,
      hasHints: d.hasHints,
      hasEditorial: d.hasEditorial,
      hasCfKey: d.hasCfKey,
      solvers: d.solvers,
      onTimeSolvers: d.onTimeSolvers,
      upsolvedSolvers: Math.max(0, d.solvers - d.onTimeSolvers),
      solveRatePct: audienceBase > 0 || d.solvers > 0 ? roundPct(d.solvers, denom) : 0,
      onTimePct: roundPct(d.onTimeSolvers, d.solvers),
      medianWrongTries: medWa != null ? round1(medWa) : null,
      hintOpenPct: d.hasHints ? roundPct(d.hintsOpenedUsers, Math.max(d.solvers, d.hintsOpenedUsers)) : null,
      editorialOpenPct: d.hasEditorial
        ? roundPct(d.editorialOpenedUsers, Math.max(d.solvers, d.editorialOpenedUsers))
        : null,
      idePct: d.hasCfKey ? roundPct(d.ideUsers, Math.max(d.solvers, d.ideUsers)) : null,
    };
  });
}
