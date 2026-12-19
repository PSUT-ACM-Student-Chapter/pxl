import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  icpcContests,
  icpcTeamMembers,
  icpcTeams,
  problemTries,
  ratingChanges,
  solves,
  teamCoachAssignments,
  teamCoachGoals,
  teamCoaches,
  teamExternalMembers,
  teamIdeRooms,
  teamMembers,
  teams,
  users,
} from "@/db/schema";
import { extractStudentIdFromEmail } from "@/lib/form-schema";
import { addDaysKey, currentStreak, dayKey, longestStreak } from "@/lib/scoring";
import { escapeLike, sortTeamMembers } from "@/lib/team-rules";

// ---------------------------------------------------------------------------
// Constants & Shared Types
// ---------------------------------------------------------------------------

export const CORE_ICPC_TOPICS = [
  "dp",
  "graphs",
  "greedy",
  "math",
  "data structures",
  "binary search",
  "trees",
  "number theory",
  "combinatorics",
  "strings",
  "dfs and similar",
  "two pointers",
  "bitmasks",
  "shortest paths",
] as const;

export type TeamIssueKey =
  | "incomplete"
  | "missing_cf"
  | "has_external"
  | "no_coach"
  | "overdue_coaching"
  | "inactive_14d"
  | "multi_team";

export type DifficultyBucket = {
  label: string;
  min: number | null;
  max: number | null;
  count: number;
};

export type TopicStat = {
  tag: string;
  uniqueSolves: number;
  specialistName: string | null;
  specialistHandle: string | null;
  specialistCount: number;
};

export type MemberAnalysisRow = {
  userId: string | null;
  name: string;
  cfHandle: string | null;
  role: "captain" | "member";
  isExternal: boolean;
  cfRating: number | null;
  cfMaxRating: number | null;
  batch: number | null;
  solvesInWindow: number;
  avgProblemRating: number | null;
  hardestRating: number | null;
  activeDays: number;
  lastSolveAt: Date | null;
  ratingDelta30d: number | null;
  topTags: string[];
};

export type TeamCoachingSnapshot = {
  coaches: { id: string; name: string; cfHandle: string | null }[];
  openTasks: number;
  overdueTasks: number;
  doneTasks: number;
  totalTasks: number;
  completionPct: number | null;
  doneGoals: number;
  totalGoals: number;
  activeIdeRooms: number;
};

export type WeeklyVelocityPoint = {
  weekKey: string;
  label: string;
  uniqueSolves: number;
  totalSolves: number;
};

export type TeamMomentum = "Rising" | "Steady" | "Cooling" | "Inactive";

export type TeamVelocityStats = {
  weeks: WeeklyVelocityPoint[];
  momentum: TeamMomentum;
  recent4w: number;
  prev4w: number;
};

export type TeamQualityStats = {
  stretchSolves: number;
  stretchRatedTotal: number;
  stretchRatePct: number | null;
  soloSolves: number;
  hintSolves: number;
  soloRatePct: number | null;
  avgWrongBeforeAc: number | null;
  struggledSolves: number;
};

export type SharedCfRound = {
  contestId: number;
  contestName: string;
  at: Date;
  participants: { userId: string; name: string; cfHandle: string | null; rank: number; delta: number }[];
  bestRank: number;
  netDelta: number;
};

export type IcpcTeamRegistration = {
  contestSlug: string;
  contestTitle: string;
  status: string;
  startsAt: Date;
  icpcTeamName: string;
  matchedMembers: number;
};

export type HeatmapDay = {
  dayKey: string;
  count: number;
  level: 0 | 1 | 2 | 3;
};

export type TeamHeatmapStats = {
  days: HeatmapDay[];
  activeDays90d: number;
  avgActiveDaysPerWeek: number;
  currentStreakDays: number;
  longestStreak90d: number;
};

export type SingleTeamAnalysis = {
  windowDays: 30 | 90 | 0;
  strength: {
    avgRating: number | null;
    maxRating: number | null;
    minRating: number | null;
    combinedRating: number | null;
    ratingSpread: number | null;
    balanceLabel: "Balanced" | "Moderate gap" | "Wide gap" | "Unrated";
    ratedCount: number;
    totalMembers: number;
    externalCount: number;
    unlinkedCfCount: number;
    ratingDelta30d: number | null;
    ratingDelta90d: number | null;
  };
  solves: {
    totalSolves: number;
    uniqueProblems: number;
    overlapProblems: number;
    overlapRatePct: number;
    hardestSolveRating: number | null;
    avgProblemRating: number | null;
    activeDays: number;
    lastSolveAt: Date | null;
    difficultyBuckets: DifficultyBucket[];
  };
  topics: {
    topTags: TopicStat[];
    weakCoreTopics: { tag: string; uniqueSolves: number }[];
  };
  velocity: TeamVelocityStats;
  quality: TeamQualityStats;
  contests: {
    sharedCfRounds: SharedCfRound[];
    icpcRegistrations: IcpcTeamRegistration[];
  };
  heatmap: TeamHeatmapStats;
  members: MemberAnalysisRow[];
  coaching: TeamCoachingSnapshot | null;
};

export type ManagerTeamMember = {
  userId: string | null;
  role: "captain" | "member";
  name: string;
  email: string;
  cfHandle: string | null;
  cfRating: number | null;
  cfMaxRating: number | null;
  batch: number | null;
  studentId: string | null;
  discordLinked: boolean;
  isExternal?: boolean;
};

export type ManagerTeamRow = {
  id: string;
  name: string;
  slug: string;
  contestLabel: string | null;
  cfTeamName: string | null;
  visibility: "public" | "private";
  archivedAt: Date | null;
  maxSize: number;
  createdAt: Date;
  members: ManagerTeamMember[];
  coaches: { id: string; name: string; cfHandle: string | null }[];
  avgRating: number | null;
  maxRating: number | null;
  minRating: number | null;
  combinedRating: number | null;
  ratingSpread: number | null;
  ratingDelta30d: number | null;
  solves14d: number;
  solves30d: number;
  uniqueSolves30d: number;
  hardest30d: number | null;
  lastSolveAt: Date | null;
  openTasks: number;
  overdueTasks: number;
  doneTasks: number;
  topTags: string[];
  icpcContestTitles: string[];
  issues: TeamIssueKey[];
  readinessScore: number;
};

export type MultiTeamConflict = {
  userId: string;
  name: string;
  cfHandle: string | null;
  studentId: string | null;
  sameContestConflict: boolean;
  conflictingLabels: string[];
  teams: { id: string; slug: string; name: string; contestLabel: string | null }[];
};

export type CountSlice = {
  label: string;
  count: number;
};

export type ManagerAnalyticsSummary = {
  totalTeams: number;
  activeTeams: number;
  archivedTeams: number;
  fullTeams: number;
  incompleteTeams: number;
  totalSlotsFilled: number;
  uniqueArenaMembers: number;
  externalMembers: number;
  unlinkedCfMembers: number;
  unlinkedDiscordMembers: number;
  avgTeamRating: number | null;
  totalUniqueSolves30d: number;
  icpcSyncedTeams: number;
  weeklyVelocity: WeeklyVelocityPoint[];
  issueCounts: Record<TeamIssueKey, number>;
  conflicts: MultiTeamConflict[];
  byContestLabel: CountSlice[];
  byRatingTier: CountSlice[];
  bySize: CountSlice[];
  byVisibility: { public: number; private: number };
  byCoaching: { coached: number; uncoached: number; overdue: number };
  byBatch: CountSlice[];
  crossBatchTeams: number;
  sameBatchTeams: number;
};

// ---------------------------------------------------------------------------
// Pure Helpers (Unit-Testable)
// ---------------------------------------------------------------------------

export function ratingBalanceLabel(
  spread: number | null,
  ratedCount: number,
): "Balanced" | "Moderate gap" | "Wide gap" | "Unrated" {
  if (spread === null || ratedCount < 2) return "Unrated";
  if (spread <= 200) return "Balanced";
  if (spread <= 450) return "Moderate gap";
  return "Wide gap";
}

export function ratingTierLabel(avgRating: number | null): string {
  if (avgRating === null) return "Unrated";
  if (avgRating < 1200) return "< 1200";
  if (avgRating < 1600) return "1200–1599";
  if (avgRating < 1900) return "1600–1899";
  return "1900+";
}

export function computeReadinessScore(input: {
  isFull: boolean;
  missingCf: boolean;
  hasExternal: boolean;
  hasCoach: boolean;
  overdueCoaching: boolean;
  inactive14d: boolean;
  multiTeamConflict: boolean;
}): number {
  let score = 100;
  if (!input.isFull) score -= 25;
  if (input.missingCf) score -= 20;
  if (input.hasExternal) score -= 10;
  if (!input.hasCoach) score -= 10;
  if (input.overdueCoaching) score -= 10;
  if (input.inactive14d) score -= 15;
  if (input.multiTeamConflict) score -= 10;
  return Math.max(0, score);
}

export type PureSolveRow = {
  userId: string;
  problemKey: string;
  problemRating: number | null;
  tags: string[];
  solvedAt: Date;
  help?: boolean | null;
  wrong?: number | null;
};

export type PureTryRow = {
  userId: string;
  problemKey: string;
  wrong: number;
};

export type PureRatingChangeRow = {
  userId: string;
  oldRating: number;
  newRating: number;
  ratingUpdateTime: Date;
  contestId?: number;
  contestName?: string;
  rank?: number;
};

export type PureTeamMemberInput = {
  userId: string | null;
  name: string;
  cfHandle: string | null;
  role: "captain" | "member";
  isExternal: boolean;
  cfRating: number | null;
  cfMaxRating: number | null;
  batch: number | null;
};

export function classifyMomentum(recent4w: number, prev4w: number): TeamMomentum {
  if (recent4w === 0 && prev4w === 0) return "Inactive";
  if (recent4w === 0) return "Cooling";
  if (prev4w === 0) return "Rising";
  const ratio = recent4w / prev4w;
  if (ratio >= 1.2) return "Rising";
  if (ratio <= 0.75) return "Cooling";
  return "Steady";
}

function shortWeekLabel(weekStartKey: string): string {
  // weekStartKey is YYYY-MM-DD (Amman); format compactly as MM/DD
  return weekStartKey.slice(5).replace("-", "/");
}

/** Maps SQL-grouped weekly buckets (0..numWeeks-1) into an ordered WeeklyVelocityPoint array. */
export function mapWeeklyVelocityBuckets(
  rows: { bucket: number; uniqueSolves: number; totalSolves: number }[],
  startKey: string,
  numWeeks = 8,
): WeeklyVelocityPoint[] {
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  const points: WeeklyVelocityPoint[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const wkStart = addDaysKey(startKey, w * 7);
    const row = byBucket.get(w);
    points.push({
      weekKey: wkStart,
      label: shortWeekLabel(wkStart),
      uniqueSolves: row?.uniqueSolves ?? 0,
      totalSolves: row?.totalSolves ?? 0,
    });
  }
  return points;
}

/** Builds `numWeeks` trailing 7-day Amman buckets ending today (oldest -> newest). */
export function buildWeeklyVelocity(
  solveRows: { problemKey: string; solvedAt: Date }[],
  now: Date,
  numWeeks = 8,
): TeamVelocityStats {
  const today = dayKey(now);
  // Bucket i (0 = oldest, numWeeks - 1 = current trailing 7 days)
  const totalDays = numWeeks * 7;
  const startKey = addDaysKey(today, -(totalDays - 1));

  const dayToBucket = new Map<string, number>();
  const weekStartKeys: string[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const wkStart = addDaysKey(startKey, w * 7);
    weekStartKeys.push(wkStart);
    for (let d = 0; d < 7; d++) {
      dayToBucket.set(addDaysKey(wkStart, d), w);
    }
  }

  const uniqueSets = Array.from({ length: numWeeks }, () => new Set<string>());
  const totals = Array.from({ length: numWeeks }, () => 0);

  for (const s of solveRows) {
    const idx = dayToBucket.get(dayKey(s.solvedAt));
    if (idx === undefined) continue;
    uniqueSets[idx].add(s.problemKey);
    totals[idx] += 1;
  }

  const weeks: WeeklyVelocityPoint[] = weekStartKeys.map((wk, i) => ({
    weekKey: wk,
    label: shortWeekLabel(wk),
    uniqueSolves: uniqueSets[i].size,
    totalSolves: totals[i],
  }));

  const half = Math.floor(numWeeks / 2);
  const prev4w = weeks.slice(0, half).reduce((sum, w) => sum + w.uniqueSolves, 0);
  const recent4w = weeks.slice(half).reduce((sum, w) => sum + w.uniqueSolves, 0);

  return {
    weeks,
    momentum: classifyMomentum(recent4w, prev4w),
    recent4w,
    prev4w,
  };
}

/** Builds a 91-day (13w x 7d) trailing Amman activity heatmap + consistency streak metrics. */
export function buildActivityHeatmap(
  solveRows: { problemKey: string; solvedAt: Date }[],
  now: Date,
  numDays = 91,
): TeamHeatmapStats {
  const today = dayKey(now);
  const startKey = addDaysKey(today, -(numDays - 1));
  const dayProblems = new Map<string, Set<string>>();

  for (const s of solveRows) {
    const dk = dayKey(s.solvedAt);
    if (dk < startKey || dk > today) continue;
    const set = dayProblems.get(dk) ?? new Set<string>();
    set.add(s.problemKey);
    dayProblems.set(dk, set);
  }

  const days: HeatmapDay[] = [];
  const activeDayKeys: string[] = [];
  for (let i = 0; i < numDays; i++) {
    const dk = addDaysKey(startKey, i);
    const count = dayProblems.get(dk)?.size ?? 0;
    if (count > 0) activeDayKeys.push(dk);
    const level: 0 | 1 | 2 | 3 = count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : 3;
    days.push({ dayKey: dk, count, level });
  }

  const activeDays90d = activeDayKeys.length;
  const weeksCount = numDays / 7;
  const avgActiveDaysPerWeek = Math.round((activeDays90d / weeksCount) * 10) / 10;

  return {
    days,
    activeDays90d,
    avgActiveDaysPerWeek,
    currentStreakDays: currentStreak(activeDayKeys, now),
    longestStreak90d: longestStreak(activeDayKeys),
  };
}

/** Finds Codeforces rounds where 2+ teammates participated together. */
export function buildSharedCfRounds(
  changes: PureRatingChangeRow[],
  memberById: Map<string, PureTeamMemberInput>,
  limit = 8,
): SharedCfRound[] {
  const byContest = new Map<
    number,
    {
      contestName: string;
      at: Date;
      byUser: Map<string, { userId: string; name: string; cfHandle: string | null; rank: number; delta: number }>;
    }
  >();

  for (const rc of changes) {
    if (rc.contestId === undefined || rc.rank === undefined) continue;
    const member = memberById.get(rc.userId);
    if (!member) continue;
    const existing = byContest.get(rc.contestId) ?? {
      contestName: rc.contestName || `CF Round #${rc.contestId}`,
      at: rc.ratingUpdateTime,
      byUser: new Map(),
    };
    if (rc.ratingUpdateTime.getTime() > existing.at.getTime()) {
      existing.at = rc.ratingUpdateTime;
    }
    existing.byUser.set(rc.userId, {
      userId: rc.userId,
      name: member.name,
      cfHandle: member.cfHandle,
      rank: rc.rank,
      delta: rc.newRating - rc.oldRating,
    });
    byContest.set(rc.contestId, existing);
  }

  const rounds: SharedCfRound[] = [];
  for (const [contestId, data] of byContest.entries()) {
    if (data.byUser.size < 2) continue;
    const participants = [...data.byUser.values()].sort((a, b) => a.rank - b.rank);
    const bestRank = participants[0].rank;
    const netDelta = participants.reduce((sum, p) => sum + p.delta, 0);
    rounds.push({
      contestId,
      contestName: data.contestName,
      at: data.at,
      participants,
      bestRank,
      netDelta,
    });
  }

  return rounds.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}

export function computeSingleTeamAnalysis(input: {
  members: PureTeamMemberInput[];
  solves: PureSolveRow[];
  ratingChanges: PureRatingChangeRow[];
  tries?: PureTryRow[];
  icpcRegistrations?: IcpcTeamRegistration[];
  windowDays: 30 | 90 | 0;
  now: Date;
  coaching: TeamCoachingSnapshot | null;
}): SingleTeamAnalysis {
  const {
    members,
    solves: allSolves,
    ratingChanges: changes,
    tries = [],
    icpcRegistrations = [],
    windowDays,
    now,
    coaching,
  } = input;

  const cutoffMs = windowDays > 0 ? now.getTime() - windowDays * 86_400_000 : 0;
  const cutoff30Ms = now.getTime() - 30 * 86_400_000;
  const cutoff90Ms = now.getTime() - 90 * 86_400_000;

  const windowSolves =
    windowDays > 0 ? allSolves.filter((s) => s.solvedAt.getTime() >= cutoffMs) : allSolves;

  // Strength metrics
  const ratings = members
    .filter((m) => !m.isExternal && m.cfRating !== null)
    .map((m) => m.cfRating as number);
  const ratedCount = ratings.length;
  const avgRating = ratedCount > 0 ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratedCount) : null;
  const maxRating = ratedCount > 0 ? Math.max(...ratings) : null;
  const minRating = ratedCount > 0 ? Math.min(...ratings) : null;
  const combinedRating = ratedCount > 0 ? ratings.reduce((a, b) => a + b, 0) : null;
  const ratingSpread = ratedCount >= 2 && maxRating !== null && minRating !== null ? maxRating - minRating : null;
  const externalCount = members.filter((m) => m.isExternal).length;
  const unlinkedCfCount = members.filter((m) => !m.isExternal && !m.cfHandle).length;

  // Rating deltas per member and team
  const delta30ByUser = new Map<string, number>();
  const delta90ByUser = new Map<string, number>();
  for (const rc of changes) {
    const t = rc.ratingUpdateTime.getTime();
    const diff = rc.newRating - rc.oldRating;
    if (t >= cutoff90Ms) {
      delta90ByUser.set(rc.userId, (delta90ByUser.get(rc.userId) ?? 0) + diff);
    }
    if (t >= cutoff30Ms) {
      delta30ByUser.set(rc.userId, (delta30ByUser.get(rc.userId) ?? 0) + diff);
    }
  }
  const ratingDelta30d =
    delta30ByUser.size > 0
      ? [...delta30ByUser.values()].reduce((a, b) => a + b, 0)
      : null;
  const ratingDelta90d =
    delta90ByUser.size > 0
      ? [...delta90ByUser.values()].reduce((a, b) => a + b, 0)
      : null;

  // Problem & overlap aggregation
  const problemSolvers = new Map<string, Set<string>>();
  const problemRatings = new Map<string, number | null>();
  const tagProblems = new Map<string, Set<string>>();
  const tagByUser = new Map<string, Map<string, number>>();
  const teamDays = new Set<string>();
  let lastSolveAt: Date | null = null;

  const solvesByUser = new Map<string, PureSolveRow[]>();

  for (const s of windowSolves) {
    const arr = solvesByUser.get(s.userId) ?? [];
    arr.push(s);
    solvesByUser.set(s.userId, arr);

    const solvers = problemSolvers.get(s.problemKey) ?? new Set<string>();
    solvers.add(s.userId);
    problemSolvers.set(s.problemKey, solvers);
    if (!problemRatings.has(s.problemKey) || (problemRatings.get(s.problemKey) === null && s.problemRating !== null)) {
      problemRatings.set(s.problemKey, s.problemRating);
    }

    teamDays.add(dayKey(s.solvedAt));
    if (!lastSolveAt || s.solvedAt.getTime() > lastSolveAt.getTime()) {
      lastSolveAt = s.solvedAt;
    }

    for (const rawTag of s.tags) {
      const tag = rawTag.trim().toLowerCase();
      if (!tag) continue;
      const pSet = tagProblems.get(tag) ?? new Set<string>();
      pSet.add(s.problemKey);
      tagProblems.set(tag, pSet);

      const uMap = tagByUser.get(tag) ?? new Map<string, number>();
      uMap.set(s.userId, (uMap.get(s.userId) ?? 0) + 1);
      tagByUser.set(tag, uMap);
    }
  }

  const uniqueProblems = problemSolvers.size;
  let overlapProblems = 0;
  for (const set of problemSolvers.values()) {
    if (set.size >= 2) overlapProblems += 1;
  }
  const overlapRatePct = uniqueProblems > 0 ? Math.round((overlapProblems / uniqueProblems) * 100) : 0;

  // Difficulty buckets (based on unique problems solved by the team)
  const buckets: DifficultyBucket[] = [
    { label: "< 1200", min: null, max: 1199, count: 0 },
    { label: "1200–1599", min: 1200, max: 1599, count: 0 },
    { label: "1600–1899", min: 1600, max: 1899, count: 0 },
    { label: "1900+", min: 1900, max: null, count: 0 },
    { label: "Unrated", min: null, max: null, count: 0 },
  ];
  let ratedProblemSum = 0;
  let ratedProblemCount = 0;
  let hardestSolveRating: number | null = null;

  for (const pr of problemRatings.values()) {
    if (pr === null) {
      buckets[4].count += 1;
      continue;
    }
    ratedProblemSum += pr;
    ratedProblemCount += 1;
    if (hardestSolveRating === null || pr > hardestSolveRating) {
      hardestSolveRating = pr;
    }
    if (pr < 1200) buckets[0].count += 1;
    else if (pr < 1600) buckets[1].count += 1;
    else if (pr < 1900) buckets[2].count += 1;
    else buckets[3].count += 1;
  }

  const avgProblemRating = ratedProblemCount > 0 ? Math.round(ratedProblemSum / ratedProblemCount) : null;

  // Topic coverage & specialists
  const memberById = new Map<string, PureTeamMemberInput>();
  for (const m of members) {
    if (m.userId) memberById.set(m.userId, m);
  }

  const topTags: TopicStat[] = [...tagProblems.entries()]
    .map(([tag, set]) => {
      const uMap = tagByUser.get(tag);
      let specialistId: string | null = null;
      let specialistCount = 0;
      if (uMap) {
        for (const [uid, cnt] of uMap.entries()) {
          if (cnt > specialistCount) {
            specialistId = uid;
            specialistCount = cnt;
          }
        }
      }
      const spec = specialistId ? memberById.get(specialistId) : undefined;
      return {
        tag,
        uniqueSolves: set.size,
        specialistName: spec?.name ?? null,
        specialistHandle: spec?.cfHandle ?? null,
        specialistCount,
      };
    })
    .sort((a, b) => b.uniqueSolves - a.uniqueSolves || a.tag.localeCompare(b.tag))
    .slice(0, 8);

  const weakCoreTopics = CORE_ICPC_TOPICS.map((tag) => ({
    tag,
    uniqueSolves: tagProblems.get(tag)?.size ?? 0,
  }))
    .sort((a, b) => a.uniqueSolves - b.uniqueSolves || a.tag.localeCompare(b.tag))
    .slice(0, 6);

  // Per-member breakdown
  const memberRows: MemberAnalysisRow[] = members.map((m) => {
    if (!m.userId || m.isExternal) {
      return {
        userId: null,
        name: m.name,
        cfHandle: m.cfHandle,
        role: m.role,
        isExternal: m.isExternal,
        cfRating: null,
        cfMaxRating: null,
        batch: m.batch,
        solvesInWindow: 0,
        avgProblemRating: null,
        hardestRating: null,
        activeDays: 0,
        lastSolveAt: null,
        ratingDelta30d: null,
        topTags: [],
      };
    }
    const uSolves = solvesByUser.get(m.userId) ?? [];
    const uDays = new Set<string>();
    const uTags = new Map<string, number>();
    let uRatedSum = 0;
    let uRatedCount = 0;
    let uHardest: number | null = null;
    let uLast: Date | null = null;

    for (const s of uSolves) {
      uDays.add(dayKey(s.solvedAt));
      if (!uLast || s.solvedAt.getTime() > uLast.getTime()) uLast = s.solvedAt;
      if (s.problemRating !== null) {
        uRatedSum += s.problemRating;
        uRatedCount += 1;
        if (uHardest === null || s.problemRating > uHardest) uHardest = s.problemRating;
      }
      for (const rawTag of s.tags) {
        const tag = rawTag.trim().toLowerCase();
        if (!tag) continue;
        uTags.set(tag, (uTags.get(tag) ?? 0) + 1);
      }
    }

    const mTopTags = [...uTags.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 2)
      .map(([t]) => t);

    return {
      userId: m.userId,
      name: m.name,
      cfHandle: m.cfHandle,
      role: m.role,
      isExternal: false,
      cfRating: m.cfRating,
      cfMaxRating: m.cfMaxRating,
      batch: m.batch,
      solvesInWindow: uSolves.length,
      avgProblemRating: uRatedCount > 0 ? Math.round(uRatedSum / uRatedCount) : null,
      hardestRating: uHardest,
      activeDays: uDays.size,
      lastSolveAt: uLast,
      ratingDelta30d: delta30ByUser.get(m.userId) ?? null,
      topTags: mTopTags,
    };
  });

  // Stretch solves, solo vs hint ratio, and wrong-tries struggle metrics
  const tryMap = new Map<string, number>();
  for (const t of tries) {
    tryMap.set(`${t.userId}:${t.problemKey}`, t.wrong);
  }

  let stretchSolves = 0;
  let stretchRatedTotal = 0;
  let soloSolves = 0;
  let hintSolves = 0;
  let wrongSum = 0;
  let wrongMeasuredCount = 0;
  let struggledSolves = 0;

  for (const s of windowSolves) {
    if (s.help === true) hintSolves += 1;
    else soloSolves += 1;

    const member = memberById.get(s.userId);
    const targetRating = member?.cfRating ?? avgRating;
    if (s.problemRating !== null && targetRating !== null) {
      stretchRatedTotal += 1;
      if (s.problemRating >= targetRating) stretchSolves += 1;
    }

    const wrong = s.wrong ?? tryMap.get(`${s.userId}:${s.problemKey}`);
    if (wrong !== undefined && wrong !== null) {
      wrongSum += wrong;
      wrongMeasuredCount += 1;
      if (wrong >= 3) struggledSolves += 1;
    }
  }

  const totalQualitySolves = soloSolves + hintSolves;
  const quality: TeamQualityStats = {
    stretchSolves,
    stretchRatedTotal,
    stretchRatePct: stretchRatedTotal > 0 ? Math.round((stretchSolves / stretchRatedTotal) * 100) : null,
    soloSolves,
    hintSolves,
    soloRatePct: totalQualitySolves > 0 ? Math.round((soloSolves / totalQualitySolves) * 100) : null,
    avgWrongBeforeAc:
      wrongMeasuredCount > 0 ? Math.round((wrongSum / wrongMeasuredCount) * 10) / 10 : null,
    struggledSolves,
  };

  const velocity = buildWeeklyVelocity(allSolves, now, 8);
  const heatmap = buildActivityHeatmap(allSolves, now, 91);
  const sharedCfRounds = buildSharedCfRounds(changes, memberById, 8);

  return {
    windowDays,
    strength: {
      avgRating,
      maxRating,
      minRating,
      combinedRating,
      ratingSpread,
      balanceLabel: ratingBalanceLabel(ratingSpread, ratedCount),
      ratedCount,
      totalMembers: members.length,
      externalCount,
      unlinkedCfCount,
      ratingDelta30d,
      ratingDelta90d,
    },
    solves: {
      totalSolves: windowSolves.length,
      uniqueProblems,
      overlapProblems,
      overlapRatePct,
      hardestSolveRating,
      avgProblemRating,
      activeDays: teamDays.size,
      lastSolveAt,
      difficultyBuckets: buckets,
    },
    topics: {
      topTags,
      weakCoreTopics,
    },
    velocity,
    quality,
    contests: {
      sharedCfRounds,
      icpcRegistrations,
    },
    heatmap,
    members: memberRows,
    coaching,
  };
}

export type ActiveMembershipRef = {
  userId: string;
  name: string;
  cfHandle: string | null;
  studentId: string | null;
  teamId: string;
  teamSlug: string;
  teamName: string;
  contestLabel: string | null;
};

/** Detects students who belong to 2+ active teams, highlighting same-contest conflicts. */
export function detectMultiTeamConflicts(memberships: ActiveMembershipRef[]): MultiTeamConflict[] {
  const byUser = new Map<
    string,
    {
      name: string;
      cfHandle: string | null;
      studentId: string | null;
      teams: { id: string; slug: string; name: string; contestLabel: string | null }[];
    }
  >();

  for (const m of memberships) {
    const entry = byUser.get(m.userId) ?? {
      name: m.name,
      cfHandle: m.cfHandle,
      studentId: m.studentId,
      teams: [],
    };
    if (!entry.teams.some((t) => t.id === m.teamId)) {
      entry.teams.push({
        id: m.teamId,
        slug: m.teamSlug,
        name: m.teamName,
        contestLabel: m.contestLabel,
      });
    }
    byUser.set(m.userId, entry);
  }

  const conflicts: MultiTeamConflict[] = [];
  for (const [userId, data] of byUser.entries()) {
    if (data.teams.length < 2) continue;
    const labelCounts = new Map<string, number>();
    for (const t of data.teams) {
      const normalized = t.contestLabel?.trim().toLowerCase();
      if (!normalized) continue;
      labelCounts.set(normalized, (labelCounts.get(normalized) ?? 0) + 1);
    }
    const conflictingLabels: string[] = [];
    for (const [norm, cnt] of labelCounts.entries()) {
      if (cnt >= 2) {
        const display =
          data.teams.find((t) => t.contestLabel?.trim().toLowerCase() === norm)?.contestLabel?.trim() ?? norm;
        conflictingLabels.push(display);
      }
    }
    conflicts.push({
      userId,
      name: data.name,
      cfHandle: data.cfHandle,
      studentId: data.studentId,
      sameContestConflict: conflictingLabels.length > 0,
      conflictingLabels,
      teams: data.teams,
    });
  }

  return conflicts.sort((a, b) => {
    if (a.sameContestConflict !== b.sameContestConflict) return a.sameContestConflict ? -1 : 1;
    return b.teams.length - a.teams.length || a.name.localeCompare(b.name);
  });
}

export function computeManagerSummary(
  rows: ManagerTeamRow[],
  conflicts: MultiTeamConflict[],
  weeklyVelocity: WeeklyVelocityPoint[] = [],
): ManagerAnalyticsSummary {
  const issueCounts: Record<TeamIssueKey, number> = {
    incomplete: 0,
    missing_cf: 0,
    has_external: 0,
    no_coach: 0,
    overdue_coaching: 0,
    inactive_14d: 0,
    multi_team: 0,
  };

  let activeTeams = 0;
  let archivedTeams = 0;
  let fullTeams = 0;
  let incompleteTeams = 0;
  let totalSlotsFilled = 0;
  let externalMembers = 0;
  let totalUniqueSolves30d = 0;
  let icpcSyncedTeams = 0;
  let ratingSum = 0;
  let ratedTeamCount = 0;
  let publicCount = 0;
  let privateCount = 0;
  let coachedCount = 0;
  let uncoachedCount = 0;
  let overdueTeamCount = 0;
  let crossBatchTeams = 0;
  let sameBatchTeams = 0;

  const uniqueUserIds = new Set<string>();
  const unlinkedCfUsers = new Set<string>();
  const unlinkedDiscordUsers = new Set<string>();
  const labelMap = new Map<string, number>();
  const tierMap = new Map<string, number>([
    ["1900+", 0],
    ["1600–1899", 0],
    ["1200–1599", 0],
    ["< 1200", 0],
    ["Unrated", 0],
  ]);
  const sizeMap = new Map<string, number>();
  const batchMap = new Map<string, number>();

  for (const t of rows) {
    if (t.archivedAt) archivedTeams += 1;
    else activeTeams += 1;

    if (t.members.length >= t.maxSize) fullTeams += 1;
    else incompleteTeams += 1;

    totalSlotsFilled += t.members.length;
    totalUniqueSolves30d += t.uniqueSolves30d;
    if (t.icpcContestTitles.length > 0) icpcSyncedTeams += 1;

    if (t.avgRating !== null) {
      ratingSum += t.avgRating;
      ratedTeamCount += 1;
    }

    if (t.visibility === "private") privateCount += 1;
    else publicCount += 1;

    if (t.coaches.length > 0) {
      coachedCount += 1;
      if (t.overdueTasks > 0) overdueTeamCount += 1;
    } else {
      uncoachedCount += 1;
    }

    for (const issue of t.issues) {
      issueCounts[issue] += 1;
    }

    const labelKey = t.contestLabel?.trim() || "No label";
    labelMap.set(labelKey, (labelMap.get(labelKey) ?? 0) + 1);

    const tier = ratingTierLabel(t.avgRating);
    tierMap.set(tier, (tierMap.get(tier) ?? 0) + 1);

    const sizeKey = t.members.length >= 4 ? "4+ members" : `${t.members.length} member${t.members.length === 1 ? "" : "s"}`;
    sizeMap.set(sizeKey, (sizeMap.get(sizeKey) ?? 0) + 1);

    const teamBatches = new Set<number>();
    for (const m of t.members) {
      if (m.isExternal) {
        externalMembers += 1;
      } else if (m.userId) {
        uniqueUserIds.add(m.userId);
        if (!m.cfHandle) unlinkedCfUsers.add(m.userId);
        if (!m.discordLinked) unlinkedDiscordUsers.add(m.userId);
        if (m.batch !== null) {
          teamBatches.add(m.batch);
          batchMap.set(String(m.batch), (batchMap.get(String(m.batch)) ?? 0) + 1);
        }
      }
    }
    if (teamBatches.size >= 2) crossBatchTeams += 1;
    else if (teamBatches.size === 1) sameBatchTeams += 1;
  }

  // Filter conflicts down to those involving at least one team in `rows`
  const visibleTeamIds = new Set(rows.map((r) => r.id));
  const relevantConflicts = conflicts.filter((c) => c.teams.some((t) => visibleTeamIds.has(t.id)));

  return {
    totalTeams: rows.length,
    activeTeams,
    archivedTeams,
    fullTeams,
    incompleteTeams,
    totalSlotsFilled,
    uniqueArenaMembers: uniqueUserIds.size,
    externalMembers,
    unlinkedCfMembers: unlinkedCfUsers.size,
    unlinkedDiscordMembers: unlinkedDiscordUsers.size,
    avgTeamRating: ratedTeamCount > 0 ? Math.round(ratingSum / ratedTeamCount) : null,
    totalUniqueSolves30d,
    icpcSyncedTeams,
    weeklyVelocity,
    issueCounts,
    conflicts: relevantConflicts,
    byContestLabel: [...labelMap.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    byRatingTier: [...tierMap.entries()].map(([label, count]) => ({ label, count })),
    bySize: [...sizeMap.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    byVisibility: { public: publicCount, private: privateCount },
    byCoaching: { coached: coachedCount, uncoached: uncoachedCount, overdue: overdueTeamCount },
    byBatch: [...batchMap.entries()]
      .map(([label, count]) => ({ label: `Batch ${label}`, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 8),
    crossBatchTeams,
    sameBatchTeams,
  };
}

// ---------------------------------------------------------------------------
// Database Loaders
// ---------------------------------------------------------------------------

const MAX_SINGLE_TEAM_SOLVES = 5000;

/** Loads complete Per-Team Analysis for `/teams/[slug]`. */
export async function getSingleTeamAnalysis(
  teamId: string,
  opts: {
    windowDays?: 30 | 90 | 0;
    includeCoaching: boolean;
    now: Date;
    preloadedCoaches?: { id: string; name: string; cfHandle: string | null }[];
    preloadedActiveIdeRooms?: number;
  },
): Promise<SingleTeamAnalysis> {
  const windowDays = opts.windowDays ?? 30;
  const { includeCoaching, now, preloadedCoaches, preloadedActiveIdeRooms } = opts;
  const cutoff180 = new Date(now.getTime() - 180 * 86_400_000);
  // Always fetch at least 91 days of solves so the 8-week velocity chart & 90-day heatmap are populated even on the 30d tab.
  const solveFetchDays = windowDays === 0 ? 0 : Math.max(windowDays, 91);

  const [memberRows, externalRows, coachingSnapshot] = await Promise.all([
    db
      .select({
        userId: teamMembers.userId,
        role: teamMembers.role,
        name: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        cfMaxRating: users.cfMaxRating,
        batch: users.batch,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.teamId, teamId)),
    db
      .select({
        name: teamExternalMembers.name,
        cfHandle: teamExternalMembers.cfHandle,
        role: teamExternalMembers.role,
      })
      .from(teamExternalMembers)
      .where(eq(teamExternalMembers.teamId, teamId)),
    includeCoaching
      ? loadTeamCoachingSnapshot(teamId, now, preloadedCoaches, preloadedActiveIdeRooms)
      : Promise.resolve(null),
  ]);

  const userIds = memberRows.map((m) => m.userId);
  const solveCond =
    solveFetchDays > 0
      ? and(
          inArray(solves.userId, userIds),
          gte(solves.solvedAt, new Date(now.getTime() - solveFetchDays * 86_400_000)),
        )
      : inArray(solves.userId, userIds);

  const [solveRows, ratingRows, icpcRows] = await Promise.all([
    userIds.length > 0
      ? db
          .select({
            userId: solves.userId,
            problemKey: solves.problemKey,
            problemRating: solves.problemRating,
            tags: solves.tags,
            solvedAt: solves.solvedAt,
            help: solves.help,
            wrong: problemTries.wrong,
          })
          .from(solves)
          .leftJoin(
            problemTries,
            and(eq(problemTries.userId, solves.userId), eq(problemTries.problemKey, solves.problemKey)),
          )
          .where(solveCond)
          .orderBy(desc(solves.solvedAt))
          .limit(MAX_SINGLE_TEAM_SOLVES)
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            userId: ratingChanges.userId,
            oldRating: ratingChanges.oldRating,
            newRating: ratingChanges.newRating,
            ratingUpdateTime: ratingChanges.at,
            contestId: ratingChanges.contestId,
            contestName: ratingChanges.contestName,
            rank: ratingChanges.rank,
          })
          .from(ratingChanges)
          .where(and(inArray(ratingChanges.userId, userIds), gte(ratingChanges.at, cutoff180)))
          .orderBy(desc(ratingChanges.at))
          .limit(500)
      : Promise.resolve([]),
    userIds.length > 0
      ? db
          .select({
            contestSlug: icpcContests.slug,
            contestTitle: icpcContests.title,
            status: icpcContests.status,
            startsAt: icpcContests.startsAt,
            icpcTeamId: icpcTeams.id,
            icpcTeamName: icpcTeams.name,
            userId: icpcTeamMembers.userId,
          })
          .from(icpcTeamMembers)
          .innerJoin(icpcTeams, eq(icpcTeams.id, icpcTeamMembers.teamId))
          .innerJoin(icpcContests, eq(icpcContests.id, icpcTeams.contestId))
          .where(
            and(
              inArray(icpcTeamMembers.userId, userIds),
              inArray(icpcContests.status, ["scheduled", "running", "ended"]),
            ),
          )
          .orderBy(desc(icpcContests.startsAt))
          .limit(100)
      : Promise.resolve([]),
  ]);

  // Group ICPC rows by contest+icpcTeamId
  const icpcMap = new Map<string, IcpcTeamRegistration & { memberIds: Set<string> }>();
  for (const r of icpcRows) {
    if (!r.userId) continue;
    const key = `${r.contestSlug}:${r.icpcTeamId}`;
    const entry = icpcMap.get(key) ?? {
      contestSlug: r.contestSlug,
      contestTitle: r.contestTitle,
      status: r.status,
      startsAt: r.startsAt,
      icpcTeamName: r.icpcTeamName,
      matchedMembers: 0,
      memberIds: new Set<string>(),
    };
    entry.memberIds.add(r.userId);
    entry.matchedMembers = entry.memberIds.size;
    icpcMap.set(key, entry);
  }
  const icpcRegistrations: IcpcTeamRegistration[] = [...icpcMap.values()]
    .map(({ memberIds: _ignored, ...rest }) => rest)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
    .slice(0, 6);

  const members: PureTeamMemberInput[] = sortTeamMembers([
    ...memberRows.map((m) => ({
      userId: m.userId,
      name: m.name,
      cfHandle: m.cfHandle,
      role: m.role,
      isExternal: false,
      cfRating: m.cfRating,
      cfMaxRating: m.cfMaxRating,
      batch: m.batch,
    })),
    ...externalRows.map((e) => ({
      userId: null,
      name: e.name,
      cfHandle: e.cfHandle,
      role: e.role,
      isExternal: true,
      cfRating: null,
      cfMaxRating: null,
      batch: null,
    })),
  ]);

  return computeSingleTeamAnalysis({
    members,
    solves: solveRows,
    ratingChanges: ratingRows,
    icpcRegistrations,
    windowDays,
    now,
    coaching: coachingSnapshot,
  });
}

async function loadTeamCoachingSnapshot(
  teamId: string,
  now: Date,
  preloadedCoaches?: { id: string; name: string; cfHandle: string | null }[],
  preloadedActiveIdeRooms?: number,
): Promise<TeamCoachingSnapshot> {
  const [coachRows, assignmentRows, goalRows, activeIdeRooms] = await Promise.all([
    preloadedCoaches !== undefined
      ? Promise.resolve(preloadedCoaches)
      : db
          .select({
            id: users.id,
            name: users.name,
            cfHandle: users.cfHandle,
          })
          .from(teamCoaches)
          .innerJoin(users, eq(users.id, teamCoaches.coachId))
          .where(and(eq(teamCoaches.teamId, teamId), isNull(teamCoaches.endedAt))),
    db
      .select({
        id: teamCoachAssignments.id,
        doneAt: teamCoachAssignments.doneAt,
        dueAt: teamCoachAssignments.dueAt,
      })
      .from(teamCoachAssignments)
      .where(and(eq(teamCoachAssignments.teamId, teamId), isNull(teamCoachAssignments.removedAt))),
    db
      .select({
        id: teamCoachGoals.id,
        doneAt: teamCoachGoals.doneAt,
      })
      .from(teamCoachGoals)
      .where(and(eq(teamCoachGoals.teamId, teamId), isNull(teamCoachGoals.deletedAt))),
    preloadedActiveIdeRooms !== undefined
      ? Promise.resolve(preloadedActiveIdeRooms)
      : db
          .select({ id: teamIdeRooms.id })
          .from(teamIdeRooms)
          .where(and(eq(teamIdeRooms.teamId, teamId), isNull(teamIdeRooms.archivedAt)))
          .then((r) => r.length),
  ]);

  let doneTasks = 0;
  let overdueTasks = 0;
  let openTasks = 0;
  for (const a of assignmentRows) {
    if (a.doneAt) {
      doneTasks += 1;
    } else if (a.dueAt && a.dueAt.getTime() < now.getTime()) {
      overdueTasks += 1;
    } else {
      openTasks += 1;
    }
  }
  const totalTasks = assignmentRows.length;
  const doneGoals = goalRows.filter((g) => g.doneAt !== null).length;

  return {
    coaches: coachRows,
    openTasks,
    overdueTasks,
    doneTasks,
    totalTasks,
    completionPct: totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : null,
    doneGoals,
    totalGoals: goalRows.length,
    activeIdeRooms,
  };
}

/** Loads enriched teams + club-wide analytics + conflict detection for `/teams/manage`. */
export async function getTeamsManagerDataset(opts: {
  status?: "active" | "archived" | "all";
  contestLabel?: string;
  query?: string;
  issue?: TeamIssueKey | "";
  includeAnalysisDetails?: boolean;
  now: Date;
  limit?: number;
}): Promise<{
  teams: ManagerTeamRow[];
  allFilteredTeamsCount: number;
  summary: ManagerAnalyticsSummary;
  contestLabels: string[];
}> {
  const status = opts.status ?? "active";
  const contestLabel = opts.contestLabel?.trim() ?? "";
  const query = opts.query?.trim() ?? "";
  const issue = opts.issue ?? "";
  const includeAnalysisDetails = opts.includeAnalysisDetails ?? false;
  const now = opts.now;
  const limit = Math.min(Math.max(opts.limit ?? 500, 1), 2000);

  const conds = [];
  if (status === "active") conds.push(isNull(teams.archivedAt));
  if (status === "archived") conds.push(isNotNull(teams.archivedAt));
  if (contestLabel === "__none__") {
    conds.push(or(isNull(teams.contestLabel), eq(teams.contestLabel, ""))!);
  } else if (contestLabel) {
    conds.push(eq(teams.contestLabel, contestLabel));
  }
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    conds.push(or(ilike(teams.name, pattern), ilike(teams.contestLabel, pattern), ilike(teams.cfTeamName, pattern))!);
  }

  // Only fetch memberships for users who belong to 2+ active teams (avoids scanning single-team members).
  const multiTeamUserSubq = db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(isNull(teams.archivedAt))
    .groupBy(teamMembers.userId)
    .having(sql`count(distinct ${teamMembers.teamId}) > 1`);

  const [teamRows, labelRows, activeMembershipRows] = await Promise.all([
    db
      .select({
        id: teams.id,
        name: teams.name,
        slug: teams.slug,
        contestLabel: teams.contestLabel,
        cfTeamName: teams.cfTeamName,
        visibility: teams.visibility,
        archivedAt: teams.archivedAt,
        maxSize: teams.maxSize,
        createdAt: teams.createdAt,
      })
      .from(teams)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(sql`${teams.archivedAt} is not null`, desc(teams.createdAt))
      .limit(limit),
    db
      .selectDistinct({ contestLabel: sql<string>`btrim(${teams.contestLabel})` })
      .from(teams)
      .where(and(isNotNull(teams.contestLabel), sql`btrim(${teams.contestLabel}) <> ''`)),
    db
      .select({
        userId: teamMembers.userId,
        name: users.name,
        cfHandle: users.cfHandle,
        studentId: users.studentId,
        teamId: teams.id,
        teamSlug: teams.slug,
        teamName: teams.name,
        contestLabel: teams.contestLabel,
      })
      .from(teamMembers)
      .innerJoin(teams, eq(teams.id, teamMembers.teamId))
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(and(isNull(teams.archivedAt), inArray(teamMembers.userId, multiTeamUserSubq)))
      .limit(2000),
  ]);

  const contestLabels = [...new Set(labelRows.map((r) => r.contestLabel?.trim() ?? "").filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );

  const allConflicts = detectMultiTeamConflicts(activeMembershipRows);
  const conflictUserIds = new Set(allConflicts.map((c) => c.userId));
  const sameContestConflictTeamIds = new Set<string>();
  for (const c of allConflicts) {
    if (!c.sameContestConflict) continue;
    const conflictLabelsLower = new Set(c.conflictingLabels.map((l) => l.toLowerCase()));
    for (const t of c.teams) {
      const norm = t.contestLabel?.trim().toLowerCase();
      if (norm && conflictLabelsLower.has(norm)) {
        sameContestConflictTeamIds.add(t.id);
      }
    }
  }

  if (teamRows.length === 0) {
    return {
      teams: [],
      allFilteredTeamsCount: 0,
      summary: computeManagerSummary([], allConflicts),
      contestLabels,
    };
  }

  const teamIds = teamRows.map((t) => t.id);
  const cutoff14Iso = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const cutoff30Iso = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const nowIso = now.toISOString();

  const [memberRows, externalRows, coachRows, taskRows, uniqueSolveRows] = await Promise.all([
    db
      .select({
        teamId: teamMembers.teamId,
        userId: teamMembers.userId,
        role: teamMembers.role,
        name: users.name,
        email: users.email,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        cfMaxRating: users.cfMaxRating,
        batch: users.batch,
        studentId: users.studentId,
        discordId: users.discordId,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(inArray(teamMembers.teamId, teamIds)),
    db
      .select({
        teamId: teamExternalMembers.teamId,
        role: teamExternalMembers.role,
        name: teamExternalMembers.name,
        email: teamExternalMembers.email,
        studentId: teamExternalMembers.studentId,
        cfHandle: teamExternalMembers.cfHandle,
      })
      .from(teamExternalMembers)
      .where(inArray(teamExternalMembers.teamId, teamIds)),
    db
      .select({
        teamId: teamCoaches.teamId,
        id: users.id,
        name: users.name,
        cfHandle: users.cfHandle,
      })
      .from(teamCoaches)
      .innerJoin(users, eq(users.id, teamCoaches.coachId))
      .where(and(inArray(teamCoaches.teamId, teamIds), isNull(teamCoaches.endedAt))),
    db
      .select({
        teamId: teamCoachAssignments.teamId,
        doneCount: sql<number>`count(*) filter (where ${teamCoachAssignments.doneAt} is not null)::int`,
        overdueCount: sql<number>`count(*) filter (where ${teamCoachAssignments.doneAt} is null and ${teamCoachAssignments.dueAt} is not null and ${teamCoachAssignments.dueAt} < ${nowIso}::timestamptz)::int`,
        openCount: sql<number>`count(*) filter (where ${teamCoachAssignments.doneAt} is null and (${teamCoachAssignments.dueAt} is null or ${teamCoachAssignments.dueAt} >= ${nowIso}::timestamptz))::int`,
      })
      .from(teamCoachAssignments)
      .where(and(inArray(teamCoachAssignments.teamId, teamIds), isNull(teamCoachAssignments.removedAt)))
      .groupBy(teamCoachAssignments.teamId),
    db
      .select({
        teamId: teamMembers.teamId,
        uniqueSolves30d: sql<number>`count(distinct ${solves.problemKey})::int`,
      })
      .from(teamMembers)
      .innerJoin(
        solves,
        and(eq(solves.userId, teamMembers.userId), sql`${solves.solvedAt} >= ${cutoff30Iso}::timestamptz`),
      )
      .where(inArray(teamMembers.teamId, teamIds))
      .groupBy(teamMembers.teamId),
  ]);

  const distinctUserIds = [...new Set(memberRows.map((m) => m.userId))];
  const todayKey = dayKey(now);
  const start56Key = addDaysKey(todayKey, -55);
  const cutoff56Iso = new Date(now.getTime() - 57 * 86_400_000).toISOString();

  const weekBucketExpr = sql<number>`floor(((${solves.solvedAt} AT TIME ZONE 'Asia/Amman')::date - ${start56Key}::date) / 7)::int`;

  const [userSolveAggs, userDeltaAggs, clubVelocityBucketRows, icpcSyncRows, teamTagAggRows] = await Promise.all([
    distinctUserIds.length > 0
      ? db
          .select({
            userId: solves.userId,
            solves30d: sql<number>`count(*)::int`,
            solves14d: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${cutoff14Iso}::timestamptz)::int`,
            hardest30d: sql<number | null>`max(${solves.problemRating})`,
            lastSolveAt: sql<Date | null>`max(${solves.solvedAt})`,
          })
          .from(solves)
          .where(and(inArray(solves.userId, distinctUserIds), sql`${solves.solvedAt} >= ${cutoff30Iso}::timestamptz`))
          .groupBy(solves.userId)
      : Promise.resolve([]),
    distinctUserIds.length > 0
      ? db
          .select({
            userId: ratingChanges.userId,
            delta30d: sql<number>`sum(${ratingChanges.newRating} - ${ratingChanges.oldRating})::int`,
          })
          .from(ratingChanges)
          .where(
            and(
              inArray(ratingChanges.userId, distinctUserIds),
              sql`${ratingChanges.at} >= ${cutoff30Iso}::timestamptz`,
            ),
          )
          .groupBy(ratingChanges.userId)
      : Promise.resolve([]),
    includeAnalysisDetails && distinctUserIds.length > 0
      ? db
          .select({
            bucket: weekBucketExpr,
            uniqueSolves: sql<number>`count(distinct ${solves.problemKey})::int`,
            totalSolves: sql<number>`count(*)::int`,
          })
          .from(solves)
          .where(
            and(
              inArray(solves.userId, distinctUserIds),
              sql`${solves.solvedAt} >= ${cutoff56Iso}::timestamptz`,
              sql`${weekBucketExpr} between 0 and 7`,
            ),
          )
          .groupBy(weekBucketExpr)
      : Promise.resolve([]),
    includeAnalysisDetails && distinctUserIds.length > 0
      ? db
          .selectDistinct({
            userId: icpcTeamMembers.userId,
            contestTitle: icpcContests.title,
          })
          .from(icpcTeamMembers)
          .innerJoin(icpcTeams, eq(icpcTeams.id, icpcTeamMembers.teamId))
          .innerJoin(icpcContests, eq(icpcContests.id, icpcTeams.contestId))
          .where(
            and(
              inArray(icpcTeamMembers.userId, distinctUserIds),
              inArray(icpcContests.status, ["scheduled", "running"]),
            ),
          )
          .limit(2000)
      : Promise.resolve([]),
    includeAnalysisDetails && teamIds.length > 0
      ? db
          .select({
            teamId: teamMembers.teamId,
            tag: sql<string>`lower(btrim(t.tag))`,
            cnt: sql<number>`count(distinct ${solves.problemKey})::int`,
          })
          .from(teamMembers)
          .innerJoin(
            solves,
            and(eq(solves.userId, teamMembers.userId), sql`${solves.solvedAt} >= ${cutoff30Iso}::timestamptz`),
          )
          .innerJoin(sql`unnest(${solves.tags}) as t(tag)`, sql`true`)
          .where(and(inArray(teamMembers.teamId, teamIds), sql`btrim(t.tag) <> ''`))
          .groupBy(teamMembers.teamId, sql`lower(btrim(t.tag))`)
      : Promise.resolve([]),
  ]);

  const clubVelocity: WeeklyVelocityPoint[] = includeAnalysisDetails
    ? mapWeeklyVelocityBuckets(clubVelocityBucketRows, start56Key, 8)
    : [];

  const icpcContestsByUser = new Map<string, Set<string>>();
  for (const r of icpcSyncRows) {
    if (!r.userId) continue;
    const set = icpcContestsByUser.get(r.userId) ?? new Set<string>();
    set.add(r.contestTitle);
    icpcContestsByUser.set(r.userId, set);
  }

  const topTagsByTeam = new Map<string, string[]>();
  if (teamTagAggRows.length > 0) {
    const grouped = new Map<string, { tag: string; cnt: number }[]>();
    for (const r of teamTagAggRows) {
      const arr = grouped.get(r.teamId) ?? [];
      arr.push({ tag: r.tag, cnt: r.cnt });
      grouped.set(r.teamId, arr);
    }
    for (const [tid, list] of grouped.entries()) {
      topTagsByTeam.set(
        tid,
        list
          .sort((a, b) => b.cnt - a.cnt || a.tag.localeCompare(b.tag))
          .slice(0, 3)
          .map((x) => x.tag),
      );
    }
  }

  const membersByTeam = new Map<string, ManagerTeamMember[]>();
  for (const m of memberRows) {
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push({
      userId: m.userId,
      role: m.role,
      name: m.name,
      email: m.email,
      cfHandle: m.cfHandle,
      cfRating: m.cfRating,
      cfMaxRating: m.cfMaxRating,
      batch: m.batch,
      studentId: m.studentId ?? extractStudentIdFromEmail(m.email),
      discordLinked: Boolean(m.discordId),
    });
    membersByTeam.set(m.teamId, list);
  }
  for (const ext of externalRows) {
    const list = membersByTeam.get(ext.teamId) ?? [];
    list.push({
      userId: null,
      role: ext.role,
      name: ext.name,
      email: ext.email ?? "",
      cfHandle: ext.cfHandle,
      cfRating: null,
      cfMaxRating: null,
      batch: null,
      studentId: ext.studentId ?? extractStudentIdFromEmail(ext.email),
      discordLinked: false,
      isExternal: true,
    });
    membersByTeam.set(ext.teamId, list);
  }

  const coachesByTeam = new Map<string, { id: string; name: string; cfHandle: string | null }[]>();
  for (const c of coachRows) {
    const list = coachesByTeam.get(c.teamId) ?? [];
    list.push({ id: c.id, name: c.name, cfHandle: c.cfHandle });
    coachesByTeam.set(c.teamId, list);
  }

  const tasksByTeam = new Map(taskRows.map((r) => [r.teamId, r]));
  const uniqueSolvesByTeam = new Map(uniqueSolveRows.map((r) => [r.teamId, r.uniqueSolves30d]));
  const solveAggByUser = new Map(userSolveAggs.map((r) => [r.userId, r]));
  const deltaByUser = new Map(userDeltaAggs.map((r) => [r.userId, r.delta30d]));

  const enriched: ManagerTeamRow[] = teamRows.map((t) => {
    const members = sortTeamMembers(membersByTeam.get(t.id) ?? []);
    const coaches = coachesByTeam.get(t.id) ?? [];
    const task = tasksByTeam.get(t.id);
    const uniqueSolves30d = uniqueSolvesByTeam.get(t.id) ?? 0;

    const ratings = members
      .filter((m) => !m.isExternal && m.cfRating !== null)
      .map((m) => m.cfRating as number);
    const avgRating = ratings.length > 0 ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null;
    const maxRating = ratings.length > 0 ? Math.max(...ratings) : null;
    const minRating = ratings.length > 0 ? Math.min(...ratings) : null;
    const combinedRating = ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) : null;
    const ratingSpread = ratings.length >= 2 && maxRating !== null && minRating !== null ? maxRating - minRating : null;

    let solves14d = 0;
    let solves30d = 0;
    let hardest30d: number | null = null;
    let lastSolveAt: Date | null = null;
    let deltaSum = 0;
    let hasDelta = false;
    let hasConflictMember = false;
    const teamIcpcSet = new Set<string>();

    for (const m of members) {
      if (!m.userId || m.isExternal) continue;
      if (conflictUserIds.has(m.userId)) hasConflictMember = true;

      const sAgg = solveAggByUser.get(m.userId);
      if (sAgg) {
        solves14d += sAgg.solves14d;
        solves30d += sAgg.solves30d;
        if (sAgg.hardest30d !== null && (hardest30d === null || sAgg.hardest30d > hardest30d)) {
          hardest30d = sAgg.hardest30d;
        }
        if (sAgg.lastSolveAt) {
          const dt = new Date(sAgg.lastSolveAt);
          if (!lastSolveAt || dt.getTime() > lastSolveAt.getTime()) lastSolveAt = dt;
        }
      }
      const d = deltaByUser.get(m.userId);
      if (d !== undefined) {
        deltaSum += d;
        hasDelta = true;
      }
      const uIcpc = icpcContestsByUser.get(m.userId);
      if (uIcpc) {
        for (const title of uIcpc) teamIcpcSet.add(title);
      }
    }

    const topTags = topTagsByTeam.get(t.id) ?? [];
    const icpcContestTitles = [...teamIcpcSet].sort((a, b) => a.localeCompare(b));

    const isFull = members.length >= t.maxSize;
    const missingCf = members.some((m) => !m.isExternal && !m.cfHandle);
    const hasExternal = members.some((m) => Boolean(m.isExternal));
    const noCoach = !t.archivedAt && coaches.length === 0;
    const overdueTasks = task?.overdueCount ?? 0;
    const overdueCoaching = overdueTasks > 0;
    const inactive14d = !t.archivedAt && solves14d === 0;
    const multiTeam = !t.archivedAt && hasConflictMember;

    const issues: TeamIssueKey[] = [];
    if (!isFull) issues.push("incomplete");
    if (missingCf) issues.push("missing_cf");
    if (hasExternal) issues.push("has_external");
    if (noCoach) issues.push("no_coach");
    if (overdueCoaching) issues.push("overdue_coaching");
    if (inactive14d) issues.push("inactive_14d");
    if (multiTeam) issues.push("multi_team");

    const readinessScore = computeReadinessScore({
      isFull,
      missingCf,
      hasExternal,
      hasCoach: coaches.length > 0,
      overdueCoaching,
      inactive14d,
      multiTeamConflict: !t.archivedAt && sameContestConflictTeamIds.has(t.id),
    });

    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      contestLabel: t.contestLabel,
      cfTeamName: t.cfTeamName,
      visibility: t.visibility,
      archivedAt: t.archivedAt,
      maxSize: t.maxSize,
      createdAt: t.createdAt,
      members,
      coaches,
      avgRating,
      maxRating,
      minRating,
      combinedRating,
      ratingSpread,
      ratingDelta30d: hasDelta ? deltaSum : null,
      solves14d,
      solves30d,
      uniqueSolves30d,
      hardest30d,
      lastSolveAt,
      openTasks: task?.openCount ?? 0,
      overdueTasks,
      doneTasks: task?.doneCount ?? 0,
      topTags,
      icpcContestTitles,
      issues,
      readinessScore,
    };
  });

  // Compute summary BEFORE applying the single-issue filter so issue chips always show full counts
  const summary = computeManagerSummary(enriched, allConflicts, clubVelocity);
  const filteredTeams = issue ? enriched.filter((t) => t.issues.includes(issue)) : enriched;

  return {
    teams: filteredTeams,
    allFilteredTeamsCount: enriched.length,
    summary,
    contestLabels,
  };
}
