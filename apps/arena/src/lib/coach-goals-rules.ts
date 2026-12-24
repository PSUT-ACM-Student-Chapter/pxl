/**
 * Pure validation, title formatting, and evaluation rules for the Unified Coaching Goal Engine (#386).
 * Zero DB or Next.js imports so unit tests run directly via `node --test`.
 */
import {
  formatGoalDuration,
  GOAL_KINDS,
  TEAM_GOAL_RULES,
  type ContestGoalMode,
  type EvaluatedGoalProgress,
  type GitgudGoalMetric,
  type GoalConfig,
  type GoalKind,
  type GoalMemberBreakdown,
  type HiitGoalMetric,
  type StreakGoalMode,
  type TeamGoalRule,
  type TrackGoalMetric,
} from "./coach-goals-types";
import { bestDayStreak, isHiitOnTime } from "./hiit-rules";
import { addDaysKey, dayKey } from "./scoring";
import { isSheetRating, tleGoalTitle, tleRangeTotal } from "./tle-sheet";

export const MAX_GOAL_TITLE_LEN = 200;

export function isGoalKind(v: string | null | undefined): v is GoalKind {
  return Boolean(v && (GOAL_KINDS as readonly string[]).includes(v));
}

export function isTeamGoalRule(v: string | null | undefined): v is TeamGoalRule {
  return Boolean(v && (TEAM_GOAL_RULES as readonly string[]).includes(v));
}

export type GoalInputRaw = {
  kind?: string | null;
  title?: string | null;
  target?: number | string | null;
  tleFrom?: number | string | null;
  tleTo?: number | string | null;
  minRating?: number | string | null;
  maxRating?: number | string | null;
  tag?: string | null;
  soloOnly?: boolean | string | null;
  hiitEditionId?: string | null;
  hiitEditionSlug?: string | null;
  hiitEditionName?: string | null;
  hiitMetric?: string | null;
  contestMode?: string | null;
  streakMode?: string | null;
  windowDays?: number | string | null;
  gitgudMetric?: string | null;
  trackId?: string | null;
  trackName?: string | null;
  trackMetric?: string | null;
  teamRule?: string | null;
};

export type ValidatedGoalInput = {
  kind: GoalKind;
  title: string;
  target: number | null;
  tleFrom: number | null;
  tleTo: number | null;
  config: GoalConfig | null;
  teamRule: TeamGoalRule;
};

function parseOptInt(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n)) return null;
  return n;
}

function cleanStr(raw: string | null | undefined, max: number): string {
  return (raw ?? "").trim().slice(0, max);
}

const HIIT_METRICS: readonly HiitGoalMetric[] = ["solved_days", "on_time_days", "streak"];
const CONTEST_MODES: readonly ContestGoalMode[] = ["rated", "virtual", "minidiv", "any"];
const STREAK_MODES: readonly StreakGoalMode[] = ["consecutive_days", "active_days"];
const GITGUD_METRICS: readonly GitgudGoalMetric[] = ["gp", "quests", "daily_gud"];
const TRACK_METRICS: readonly TrackGoalMetric[] = ["problems", "lectures"];

/** Validate and normalize any unified goal input (works for solo, self-coach, and team goals). */
export function validateUnifiedGoalInput(
  raw: GoalInputRaw,
  opts?: { defaultHiitDays?: number },
): { ok: true; data: ValidatedGoalInput } | { ok: false; error: string } {
  const kind: GoalKind = isGoalKind(raw.kind) ? raw.kind : "custom";
  const teamRule: TeamGoalRule = isTeamGoalRule(raw.teamRule) ? raw.teamRule : "team_total";
  const rawTitle = cleanStr(raw.title, MAX_GOAL_TITLE_LEN);
  const rawTarget = parseOptInt(raw.target);

  if (kind === "custom") {
    if (rawTitle.length < 2) return { ok: false, error: "Describe what the goal is (at least 2 characters)." };
    return {
      ok: true,
      data: { kind, title: rawTitle, target: null, tleFrom: null, tleTo: null, config: null, teamRule },
    };
  }

  if (kind === "rating") {
    if (!rawTarget || rawTarget < 400 || rawTarget > 4000) {
      return { ok: false, error: "Pick a target rating between 400 and 4000." };
    }
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || `Reach ${rawTarget} rating`,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config: null,
        teamRule,
      },
    };
  }

  if (kind === "tle") {
    const from = parseOptInt(raw.tleFrom);
    const to = parseOptInt(raw.tleTo);
    if (from === null || to === null || !isSheetRating(from) || !isSheetRating(to) || from > to) {
      return { ok: false, error: "Pick a valid TLE CP-31 rating range (800–1900)." };
    }
    const maxProblems = tleRangeTotal(from, to);
    const target = rawTarget ?? maxProblems;
    if (target < 1 || target > maxProblems) {
      return { ok: false, error: `Pick between 1 and ${maxProblems} problems for that TLE range.` };
    }
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || tleGoalTitle(from, to, target),
        target,
        tleFrom: from,
        tleTo: to,
        config: { tleFrom: from, tleTo: to },
        teamRule,
      },
    };
  }

  if (kind === "solves") {
    if (!rawTarget || rawTarget < 1 || rawTarget > 5000) {
      return { ok: false, error: "Pick a solve count between 1 and 5000." };
    }
    const minRating = parseOptInt(raw.minRating);
    const maxRating = parseOptInt(raw.maxRating);
    if (minRating !== null && (minRating < 800 || minRating > 3500)) {
      return { ok: false, error: "Minimum problem rating must be between 800 and 3500." };
    }
    if (maxRating !== null && (maxRating < 800 || maxRating > 3500)) {
      return { ok: false, error: "Maximum problem rating must be between 800 and 3500." };
    }
    if (minRating !== null && maxRating !== null && minRating > maxRating) {
      return { ok: false, error: "Minimum rating cannot exceed maximum rating." };
    }
    const tag = cleanStr(raw.tag, 60).toLowerCase() || null;
    const soloOnly = raw.soloOnly === true || raw.soloOnly === "on" || raw.soloOnly === "true" || raw.soloOnly === "1";
    const config: GoalConfig | null =
      minRating !== null || maxRating !== null || tag !== null || soloOnly
        ? { minRating, maxRating, tag, soloOnly: soloOnly || undefined }
        : null;

    const parts: string[] = [];
    if (tag) parts.push(tag);
    if (minRating && maxRating) parts.push(`${minRating}–${maxRating}`);
    else if (minRating) parts.push(`${minRating}+`);
    else if (maxRating) parts.push(`≤${maxRating}`);
    if (soloOnly) parts.push("solo");
    const defaultTitle = parts.length
      ? `Solve ${rawTarget} ${parts.join(" ")} problem${rawTarget === 1 ? "" : "s"}`
      : `Solve ${rawTarget} problem${rawTarget === 1 ? "" : "s"}`;

    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config,
        teamRule,
      },
    };
  }

  if (kind === "hiit") {
    const metric: HiitGoalMetric = HIIT_METRICS.includes(raw.hiitMetric as HiitGoalMetric)
      ? (raw.hiitMetric as HiitGoalMetric)
      : "solved_days";
    const target = rawTarget ?? opts?.defaultHiitDays ?? 15;
    if (target < 1 || target > 365) return { ok: false, error: "Pick a HIIT target between 1 and 365 days." };
    const hiitEditionId = cleanStr(raw.hiitEditionId, 64) || null;
    const hiitEditionSlug = cleanStr(raw.hiitEditionSlug, 80) || null;
    const hiitEditionName = cleanStr(raw.hiitEditionName, 120) || null;
    const editionLabel = hiitEditionName || "Active HIIT";
    const metricWord =
      metric === "on_time_days"
        ? `on-time day${target === 1 ? "" : "s"}`
        : metric === "streak"
          ? `day streak`
          : `day${target === 1 ? "" : "s"}`;
    const defaultTitle =
      metric === "streak"
        ? `${editionLabel}: ${target}-day streak`
        : `${editionLabel}: ${target} ${metricWord}`;
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target,
        tleFrom: null,
        tleTo: null,
        config: { hiitEditionId, hiitEditionSlug, hiitEditionName, hiitMetric: metric },
        teamRule,
      },
    };
  }

  if (kind === "contests") {
    const mode: ContestGoalMode = CONTEST_MODES.includes(raw.contestMode as ContestGoalMode)
      ? (raw.contestMode as ContestGoalMode)
      : "any";
    if (!rawTarget || rawTarget < 1 || rawTarget > 200) {
      return { ok: false, error: "Pick between 1 and 200 contests." };
    }
    const labelMap: Record<ContestGoalMode, string> = {
      rated: "rated CF contest",
      virtual: "virtual / gym contest",
      minidiv: "Mini Div",
      any: "contest",
    };
    const word = labelMap[mode];
    const defaultTitle = `Complete ${rawTarget} ${word}${rawTarget === 1 ? "" : "s"}`;
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config: { contestMode: mode },
        teamRule,
      },
    };
  }

  if (kind === "streak") {
    const mode: StreakGoalMode = STREAK_MODES.includes(raw.streakMode as StreakGoalMode)
      ? (raw.streakMode as StreakGoalMode)
      : "consecutive_days";
    if (!rawTarget || rawTarget < 1 || rawTarget > 365) {
      return { ok: false, error: "Pick a streak target between 1 and 365 days." };
    }
    const windowDays = mode === "active_days" ? (parseOptInt(raw.windowDays) ?? Math.max(14, rawTarget)) : null;
    if (windowDays !== null && (windowDays < rawTarget || windowDays > 365)) {
      return { ok: false, error: `Window must be between ${rawTarget} and 365 days.` };
    }
    const defaultTitle =
      mode === "active_days"
        ? `Solve on ${rawTarget} of the last ${windowDays} days`
        : `Reach a ${rawTarget}-day solve streak`;
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config: { streakMode: mode, windowDays },
        teamRule,
      },
    };
  }

  if (kind === "gitgud") {
    const metric: GitgudGoalMetric = GITGUD_METRICS.includes(raw.gitgudMetric as GitgudGoalMetric)
      ? (raw.gitgudMetric as GitgudGoalMetric)
      : "quests";
    const max = metric === "gp" ? 50000 : 1000;
    if (!rawTarget || rawTarget < 1 || rawTarget > max) {
      return { ok: false, error: `Pick a target between 1 and ${max}.` };
    }
    const defaultTitle =
      metric === "gp"
        ? `Earn ${rawTarget} GitGud GP`
        : metric === "daily_gud"
          ? `Solve ${rawTarget} Daily Gud problem${rawTarget === 1 ? "" : "s"}`
          : `Finish ${rawTarget} GitGud quest${rawTarget === 1 ? "" : "s"}`;
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config: { gitgudMetric: metric },
        teamRule,
      },
    };
  }

  if (kind === "track") {
    const trackId = cleanStr(raw.trackId, 64) || null;
    if (!trackId) return { ok: false, error: "Select a training track." };
    const trackName = cleanStr(raw.trackName, 120) || null;
    const metric: TrackGoalMetric = TRACK_METRICS.includes(raw.trackMetric as TrackGoalMetric)
      ? (raw.trackMetric as TrackGoalMetric)
      : "problems";
    if (!rawTarget || rawTarget < 1 || rawTarget > 500) {
      return { ok: false, error: "Pick a target between 1 and 500." };
    }
    const label = trackName || "Training track";
    const defaultTitle = `${label}: ${rawTarget} ${metric === "lectures" ? "lecture" : "problem"}${rawTarget === 1 ? "" : "s"}`;
    return {
      ok: true,
      data: {
        kind,
        title: rawTitle || defaultTitle,
        target: rawTarget,
        tleFrom: null,
        tleTo: null,
        config: { trackId, trackName, trackMetric: metric },
        teamRule,
      },
    };
  }

  // study_time (target stored in minutes)
  if (!rawTarget || rawTarget < 15 || rawTarget > 10000) {
    return { ok: false, error: "Pick a study time target between 15 and 10,000 minutes." };
  }
  const hrs = Math.round((rawTarget / 60) * 10) / 10;
  const defaultTitle = rawTarget >= 60 ? `Study ${hrs}h in timed sessions` : `Study ${rawTarget} min in timed sessions`;
  return {
    ok: true,
    data: {
      kind: "study_time",
      title: rawTitle || defaultTitle,
      target: rawTarget,
      tleFrom: null,
      tleTo: null,
      config: null,
      teamRule,
    },
  };
}

// ---------------------------------------------------------------------------
// Pure Evaluation Engine (Solo, Self & Team)
// ---------------------------------------------------------------------------

export type MemberGoalSnapshot = {
  userId: string;
  name: string;
  handle: string | null;
  ratingNow: number | null;
  ratingHistory: { at: Date; newRating: number }[];
  solves: {
    problemKey: string;
    solvedAt: Date;
    rating: number | null;
    tags: string[];
    help: boolean;
  }[];
  /** Virtual / contest submissions (for virtual contest counting). */
  virtualContests: { contestId: number; at: Date }[];
  /** Finished or joined Mini Divs since goal start. */
  minidivs: { minidivId: string; at: Date }[];
  /** Solved GitGud quests. */
  quests: { solvedAt: Date; gp: number }[];
  /** Daily Gud solves. */
  dailySolves: { solvedAt: Date }[];
  /** HIIT manual checks by editionId -> dayId -> checkedAt. */
  hiitChecks: { editionId: string; dayId: string; checkedAt: Date }[];
  /** Track lecture done & problem checks / solves. */
  trackDoneLectures: { trackId: string; itemId: string }[];
  trackSolvedProblems: { trackId: string; problemId: string }[];
  /** Study session minutes since goal start. */
  sessions: { startedAt: Date; endedAt: Date | null }[];
  /** Precomputed TLE solved count per level rating. */
  tleSolvedByRating?: Map<number, number>;
};

export type HiitEditionData = {
  id: string;
  slug: string;
  name: string;
  days: { id: string; dayNumber: number; day: string; problemKey: string | null }[];
};

export type GoalRecordForEval = {
  kind: GoalKind;
  title: string;
  target: number | null;
  tleFrom?: number | null;
  tleTo?: number | null;
  config?: GoalConfig | null;
  teamRule?: TeamGoalRule | null;
  createdAt: Date;
  doneAt: Date | null;
};

function computeHiitForMember(
  m: MemberGoalSnapshot,
  edition: HiitEditionData | null,
  metric: HiitGoalMetric,
): number {
  if (!edition || edition.days.length === 0) return 0;
  const solveByKey = new Map<string, Date>();
  for (const s of m.solves) {
    const prev = solveByKey.get(s.problemKey);
    if (!prev || s.solvedAt < prev) solveByKey.set(s.problemKey, s.solvedAt);
  }
  const checkByDay = new Map<string, Date>();
  for (const c of m.hiitChecks) {
    if (c.editionId !== edition.id) continue;
    const prev = checkByDay.get(c.dayId);
    if (!prev || c.checkedAt < prev) checkByDay.set(c.dayId, c.checkedAt);
  }

  const solvedDayNums: number[] = [];
  let onTimeCount = 0;

  for (const d of edition.days) {
    const cfAt = d.problemKey ? solveByKey.get(d.problemKey) : undefined;
    const chkAt = checkByDay.get(d.id);
    if (!cfAt && !chkAt) continue;
    solvedDayNums.push(d.dayNumber);
    const onTime = (cfAt ? isHiitOnTime(cfAt, d.day) : false) || (chkAt ? isHiitOnTime(chkAt, d.day) : false);
    if (onTime) onTimeCount++;
  }

  if (metric === "on_time_days") return onTimeCount;
  if (metric === "streak") return bestDayStreak(solvedDayNums);
  return solvedDayNums.length;
}

function computeStreakForMember(
  m: MemberGoalSnapshot,
  mode: StreakGoalMode,
  windowDays: number | null,
  now: Date,
): number {
  const days = new Set<string>();
  for (const s of m.solves) days.add(dayKey(s.solvedAt));
  const today = dayKey(now);

  if (mode === "active_days") {
    const w = Math.max(1, windowDays ?? 14);
    const startKey = addDaysKey(today, -(w - 1));
    let count = 0;
    for (const d of days) {
      if (d >= startKey && d <= today) count++;
    }
    return count;
  }

  // consecutive_days: current streak (counting today or starting from yesterday if not yet solved today)
  let cur = days.has(today) ? today : addDaysKey(today, -1);
  let streak = 0;
  while (days.has(cur)) {
    streak++;
    cur = addDaysKey(cur, -1);
  }
  return streak;
}

function evaluateSingleMember(
  goal: GoalRecordForEval,
  m: MemberGoalSnapshot,
  ctx: {
    now: Date;
    hiitEditions: Map<string, HiitEditionData>;
    activeHiit: HiitEditionData | null;
  },
): { from: number; now: number; target: number; done: boolean; detail: string | null; actionHref: string | null; actionLabel: string | null; unit: string } {
  const cfg = goal.config ?? {};
  const target = goal.target ?? 0;

  if (goal.kind === "custom") {
    const done = Boolean(goal.doneAt);
    return { from: 0, now: done ? 1 : 0, target: 1, done, detail: null, actionHref: null, actionLabel: null, unit: "" };
  }

  if (goal.kind === "rating") {
    const before = m.ratingHistory
      .filter((h) => h.at <= goal.createdAt)
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0]?.newRating ?? null;
    const from = before ?? m.ratingNow ?? 0;
    const current = m.ratingNow ?? from;
    return {
      from,
      now: current,
      target,
      done: current >= target,
      detail: null,
      actionHref: null,
      actionLabel: null,
      unit: "rating",
    };
  }

  if (goal.kind === "tle") {
    const fromR = goal.tleFrom ?? cfg.tleFrom ?? 800;
    const toR = goal.tleTo ?? cfg.tleTo ?? 1000;
    let solved = 0;
    if (m.tleSolvedByRating) {
      for (const [r, cnt] of m.tleSolvedByRating.entries()) {
        if (r >= fromR && r <= toR) solved += cnt;
      }
    }
    return {
      from: 0,
      now: solved,
      target,
      done: solved >= target,
      detail: `TLE CP-31 ${fromR === toR ? fromR : `${fromR}–${toR}`}`,
      actionHref: `/gitgud?tab=sheet&r=${fromR}&from=${fromR}&to=${toR}`,
      actionLabel: "Practice TLE ▶",
      unit: "solved",
    };
  }

  if (goal.kind === "solves") {
    const minR = cfg.minRating ?? null;
    const maxR = cfg.maxRating ?? null;
    const tag = cfg.tag?.trim().toLowerCase() || null;
    const soloOnly = Boolean(cfg.soloOnly);

    const matched = m.solves.filter((s) => {
      if (s.solvedAt < goal.createdAt) return false;
      if (minR !== null && (s.rating === null || s.rating < minR)) return false;
      if (maxR !== null && (s.rating === null || s.rating > maxR)) return false;
      if (tag && !s.tags.some((t) => t.toLowerCase() === tag)) return false;
      if (soloOnly && s.help) return false;
      return true;
    }).length;

    const parts: string[] = [];
    if (tag) parts.push(tag);
    if (minR && maxR) parts.push(`${minR}–${maxR}`);
    else if (minR) parts.push(`≥${minR}`);
    else if (maxR) parts.push(`≤${maxR}`);
    if (soloOnly) parts.push("solo only");

    return {
      from: 0,
      now: matched,
      target,
      done: matched >= target,
      detail: parts.length ? parts.join(" · ") : null,
      actionHref: null,
      actionLabel: null,
      unit: "solves",
    };
  }

  if (goal.kind === "hiit") {
    const edition = cfg.hiitEditionId
      ? (ctx.hiitEditions.get(cfg.hiitEditionId) ?? null)
      : ctx.activeHiit;
    const metric: HiitGoalMetric = cfg.hiitMetric ?? "solved_days";
    const value = computeHiitForMember(m, edition, metric);
    const slug = edition?.slug ?? cfg.hiitEditionSlug ?? null;
    const metricLabel = metric === "on_time_days" ? "on-time days" : metric === "streak" ? "day streak" : "days";
    return {
      from: 0,
      now: value,
      target,
      done: value >= target,
      detail: edition ? `${edition.name} · ${metricLabel}` : metricLabel,
      actionHref: slug ? `/hiit?edition=${encodeURIComponent(slug)}` : "/hiit",
      actionLabel: "Open HIIT ▶",
      unit: metricLabel,
    };
  }

  if (goal.kind === "contests") {
    const mode: ContestGoalMode = cfg.contestMode ?? "any";
    const ratedCount = m.ratingHistory.filter((h) => h.at >= goal.createdAt).length;
    const virtualIds = new Set(m.virtualContests.filter((v) => v.at >= goal.createdAt).map((v) => v.contestId));
    const minidivIds = new Set(m.minidivs.filter((d) => d.at >= goal.createdAt).map((d) => d.minidivId));
    const count =
      mode === "rated"
        ? ratedCount
        : mode === "virtual"
          ? virtualIds.size
          : mode === "minidiv"
            ? minidivIds.size
            : ratedCount + virtualIds.size + minidivIds.size;
    const modeLabel =
      mode === "rated" ? "Rated CF" : mode === "virtual" ? "Virtual / Gym" : mode === "minidiv" ? "Mini Div" : "All contests";
    return {
      from: 0,
      now: count,
      target,
      done: count >= target,
      detail: modeLabel,
      actionHref: mode === "minidiv" ? "/minidiv" : "/contests",
      actionLabel: mode === "minidiv" ? "Mini Div ▶" : "Contests ▶",
      unit: "contests",
    };
  }

  if (goal.kind === "streak") {
    const mode: StreakGoalMode = cfg.streakMode ?? "consecutive_days";
    const value = computeStreakForMember(m, mode, cfg.windowDays ?? null, ctx.now);
    const detail = mode === "active_days" ? `Active days (last ${cfg.windowDays ?? 14}d)` : "Consecutive solve streak";
    return {
      from: 0,
      now: value,
      target,
      done: value >= target,
      detail,
      actionHref: null,
      actionLabel: null,
      unit: "days",
    };
  }

  if (goal.kind === "gitgud") {
    const metric: GitgudGoalMetric = cfg.gitgudMetric ?? "quests";
    const value =
      metric === "gp"
        ? m.quests.filter((q) => q.solvedAt >= goal.createdAt).reduce((s, q) => s + q.gp, 0)
        : metric === "daily_gud"
          ? m.dailySolves.filter((d) => d.solvedAt >= goal.createdAt).length
          : m.quests.filter((q) => q.solvedAt >= goal.createdAt).length;
    const unit = metric === "gp" ? "GP" : metric === "daily_gud" ? "Daily Guds" : "quests";
    return {
      from: 0,
      now: value,
      target,
      done: value >= target,
      detail: `GitGud · ${unit}`,
      actionHref: metric === "daily_gud" ? "/daily" : "/gitgud",
      actionLabel: metric === "daily_gud" ? "Daily Gud ▶" : "GitGud ▶",
      unit,
    };
  }

  if (goal.kind === "track") {
    const trackId = cfg.trackId ?? "";
    const metric: TrackGoalMetric = cfg.trackMetric ?? "problems";
    const value =
      metric === "lectures"
        ? new Set(m.trackDoneLectures.filter((x) => x.trackId === trackId).map((x) => x.itemId)).size
        : new Set(m.trackSolvedProblems.filter((x) => x.trackId === trackId).map((x) => x.problemId)).size;
    return {
      from: 0,
      now: value,
      target,
      done: value >= target,
      detail: `${cfg.trackName ?? "Track"} · ${metric}`,
      actionHref: "/training",
      actionLabel: "Training ▶",
      unit: metric,
    };
  }

  // study_time (minutes)
  const mins = Math.round(
    m.sessions
      .filter((s) => s.startedAt >= goal.createdAt)
      .reduce((acc, s) => acc + Math.max(0, ((s.endedAt ?? ctx.now).getTime() - s.startedAt.getTime()) / 60_000), 0),
  );
  return {
    from: 0,
    now: mins,
    target,
    done: mins >= target,
    detail: "Timed study sessions",
    actionHref: null,
    actionLabel: null,
    unit: "min",
  };
}

const formatDuration = formatGoalDuration;

/** Evaluate a goal for a single student (1:1 or self-coach). */
export function evaluateSoloGoal(
  goal: GoalRecordForEval,
  member: MemberGoalSnapshot,
  ctx: { now: Date; hiitEditions: Map<string, HiitEditionData>; activeHiit: HiitEditionData | null },
): EvaluatedGoalProgress {
  const r = evaluateSingleMember(goal, member, ctx);
  const fraction = r.done ? 1 : r.target > r.from ? Math.max(0, Math.min(1, (r.now - r.from) / (r.target - r.from))) : 0;

  let label: string;
  if (goal.kind === "custom") {
    label = r.done ? "Done" : "To do";
  } else if (goal.kind === "rating") {
    label = `${r.from} → ${r.now} / ${r.target}`;
  } else if (goal.kind === "study_time") {
    label = `${formatDuration(r.now)} / ${formatDuration(r.target)}`;
  } else {
    label = `${r.now}/${r.target}${r.unit ? ` ${r.unit}` : ""}`;
  }

  return {
    done: r.done,
    from: r.from,
    now: r.now,
    target: r.target,
    fraction,
    label,
    detail: r.detail,
    actionHref: r.actionHref,
    actionLabel: r.actionLabel,
  };
}

/** Evaluate a goal for a team with `team_total`, `all_members`, or `any_member` aggregation. */
export function evaluateTeamGoal(
  goal: GoalRecordForEval,
  members: MemberGoalSnapshot[],
  ctx: { now: Date; hiitEditions: Map<string, HiitEditionData>; activeHiit: HiitEditionData | null },
): EvaluatedGoalProgress {
  if (goal.kind === "custom") {
    const done = Boolean(goal.doneAt);
    return {
      done,
      from: 0,
      now: done ? 1 : 0,
      target: 1,
      fraction: done ? 1 : 0,
      label: done ? "Done" : "To do",
      detail: null,
      actionHref: null,
      actionLabel: null,
    };
  }

  const rule: TeamGoalRule = goal.teamRule ?? "team_total";
  const target = goal.target ?? 0;

  if (members.length === 0) {
    return {
      done: false,
      from: 0,
      now: 0,
      target,
      fraction: 0,
      label: `0/${target}`,
      detail: "No team members yet",
      actionHref: null,
      actionLabel: null,
      members: [],
    };
  }

  const perMember = members.map((m) => ({ m, r: evaluateSingleMember(goal, m, ctx) }));
  const first = perMember[0].r;
  const breakdown: GoalMemberBreakdown[] = perMember.map(({ m, r }) => ({
    userId: m.userId,
    name: m.name,
    handle: m.handle,
    now: r.now,
    target: r.target,
    done: r.done,
  }));

  if (rule === "all_members") {
    const doneCount = breakdown.filter((b) => b.done).length;
    const allDone = doneCount === breakdown.length;
    const avgFrac =
      perMember.reduce(
        (acc, { r }) => acc + (r.done ? 1 : r.target > r.from ? Math.max(0, Math.min(1, (r.now - r.from) / (r.target - r.from))) : 0),
        0,
      ) / perMember.length;
    const targetFmt =
      goal.kind === "study_time"
        ? formatDuration(target)
        : `${target}${first.unit ? ` ${first.unit}` : ""}`;
    return {
      done: allDone,
      from: 0,
      now: doneCount,
      target: breakdown.length,
      fraction: allDone ? 1 : avgFrac,
      label: `${doneCount}/${breakdown.length} members done (target: ${targetFmt})`,
      detail: [first.detail, "Every member"].filter(Boolean).join(" · "),
      actionHref: first.actionHref,
      actionLabel: first.actionLabel,
      members: breakdown,
    };
  }

  if (rule === "any_member") {
    const best = perMember.reduce((a, b) => (b.r.now > a.r.now ? b : a));
    const done = best.r.done;
    const fraction = done
      ? 1
      : best.r.target > best.r.from
        ? Math.max(0, Math.min(1, (best.r.now - best.r.from) / (best.r.target - best.r.from)))
        : 0;
    const bestLabel =
      goal.kind === "study_time"
        ? `${formatDuration(best.r.now)} / ${formatDuration(best.r.target)} (best member)`
        : `${best.r.now}/${best.r.target}${first.unit ? ` ${first.unit}` : ""} (best member)`;
    return {
      done,
      from: best.r.from,
      now: best.r.now,
      target: best.r.target,
      fraction,
      label: bestLabel,
      detail: [first.detail, "Any member"].filter(Boolean).join(" · "),
      actionHref: first.actionHref,
      actionLabel: first.actionLabel,
      members: breakdown,
    };
  }

  // team_total (for rating: team average; for count metrics: combined sum)
  if (goal.kind === "rating") {
    const rated = perMember.filter(({ r }) => r.now > 0);
    const avg = rated.length ? Math.round(rated.reduce((s, x) => s + x.r.now, 0) / rated.length) : 0;
    const avgFrom = rated.length ? Math.round(rated.reduce((s, x) => s + x.r.from, 0) / rated.length) : 0;
    const done = avg >= target;
    const fraction = done ? 1 : target > avgFrom ? Math.max(0, Math.min(1, (avg - avgFrom) / (target - avgFrom))) : 0;
    return {
      done,
      from: avgFrom,
      now: avg,
      target,
      fraction,
      label: `Team avg ${avg} / ${target}`,
      detail: "Team average rating",
      actionHref: null,
      actionLabel: null,
      members: breakdown,
    };
  }

  const totalNow = perMember.reduce((s, x) => s + x.r.now, 0);
  const done = totalNow >= target;
  const fraction = done ? 1 : target > 0 ? Math.max(0, Math.min(1, totalNow / target)) : 0;
  return {
    done,
    from: 0,
    now: totalNow,
    target,
    fraction,
    label:
      goal.kind === "study_time"
        ? `${formatDuration(totalNow)} / ${formatDuration(target)} combined`
        : `${totalNow}/${target}${first.unit ? ` ${first.unit}` : ""} combined`,
    detail: [first.detail, "Team total"].filter(Boolean).join(" · "),
    actionHref: first.actionHref,
    actionLabel: first.actionLabel,
    members: breakdown,
  };
}
