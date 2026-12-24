/**
 * Shared pure types & constants for the Unified Coaching Goal Engine (#386)
 * and Unified Coaching Modes (#385, #509). Safe to import in schema, server,
 * and client components without pulling in DB or Next.js dependencies.
 */

export const GOAL_KINDS = [
  "rating",
  "solves",
  "tle",
  "hiit",
  "contests",
  "streak",
  "gitgud",
  "track",
  "study_time",
  "custom",
] as const;

export type GoalKind = (typeof GOAL_KINDS)[number];

export const TEAM_GOAL_RULES = ["team_total", "all_members", "any_member"] as const;
export type TeamGoalRule = (typeof TEAM_GOAL_RULES)[number];

export type CoachingMode = "paired" | "self";
export type SoloItemSource = "coach" | "self";
export type TeamItemSource = "coach" | "team";

export type HiitGoalMetric = "solved_days" | "on_time_days" | "streak";
export type ContestGoalMode = "rated" | "virtual" | "minidiv" | "any";
export type StreakGoalMode = "consecutive_days" | "active_days";
export type GitgudGoalMetric = "gp" | "quests" | "daily_gud";
export type TrackGoalMetric = "problems" | "lectures";

export type GoalConfig = {
  // solves optional filters
  minRating?: number | null;
  maxRating?: number | null;
  tag?: string | null;
  soloOnly?: boolean;
  // tle range (mirrors legacy tleFrom/tleTo)
  tleFrom?: number | null;
  tleTo?: number | null;
  // hiit
  hiitEditionId?: string | null; // null = current active edition
  hiitEditionSlug?: string | null;
  hiitEditionName?: string | null;
  hiitMetric?: HiitGoalMetric;
  // contests
  contestMode?: ContestGoalMode;
  // streak
  streakMode?: StreakGoalMode;
  windowDays?: number | null;
  // gitgud
  gitgudMetric?: GitgudGoalMetric;
  // track
  trackId?: string | null;
  trackName?: string | null;
  trackMetric?: TrackGoalMetric;
};

export type GoalMemberBreakdown = {
  userId: string;
  name: string;
  handle: string | null;
  now: number;
  target: number;
  done: boolean;
};

export type EvaluatedGoalProgress = {
  done: boolean;
  from: number;
  now: number;
  target: number;
  fraction: number;
  /** Human-readable compact progress string, e.g. "12/20 days" or "1240 → 1360 / 1400". */
  label: string;
  /** Optional short subtitle describing filters/scope (e.g. "DP · ≥1400 · solo"). */
  detail: string | null;
  /** Optional direct action jump link (e.g. Open HIIT / Practice TLE / Open Track). */
  actionHref: string | null;
  actionLabel: string | null;
  /** Per-member breakdown for team goals (especially `all_members`). */
  members?: GoalMemberBreakdown[];
};

/** Format minutes into compact duration text, e.g. "45m", "2h", "1h 30m". */
export function formatGoalDuration(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  if (safe < 60) return `${safe}m`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

