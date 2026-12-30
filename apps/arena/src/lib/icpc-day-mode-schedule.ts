export const CONTEST_DAY_MODE_SCHEDULE_PREFIX = "icpc:day-mode-schedule:";
export const POLYGON_SOURCE_KV_PREFIX = "icpc:polygon-source:";

export type ContestDayModeSchedule = {
  enabled: boolean;
  /** Minutes before contest start to auto-enable Contest Day Mode (default 15). */
  leadMinutes: number;
  /** Minutes after contest end to auto-disable Contest Day Mode (default 15). */
  trailMinutes: number;
  /** One-shot marker: `startsAtMs` for which auto-enable already fired (prevents fighting manual OFF). */
  lastAutoEnabledForStartMs: number | null;
  /** One-shot marker: `endsAtMs` for which auto-disable already fired (prevents fighting manual ON). */
  lastAutoDisabledForEndMs: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export const DEFAULT_CONTEST_DAY_MODE_SCHEDULE: ContestDayModeSchedule = {
  enabled: false,
  leadMinutes: 15,
  trailMinutes: 15,
  lastAutoEnabledForStartMs: null,
  lastAutoDisabledForEndMs: null,
  updatedAt: null,
  updatedBy: null,
};

export function contestDayModeScheduleKvKey(contestId: string): string {
  return `${CONTEST_DAY_MODE_SCHEDULE_PREFIX}${contestId}`;
}

export function polygonSourceKvKey(contestId: string): string {
  return `${POLYGON_SOURCE_KV_PREFIX}${contestId}`;
}

function clampMinutes(raw: unknown, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(5, Math.min(120, Math.round(n)));
}

function parseOptionalEpochMs(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw);
}

export function parseContestDayModeSchedule(raw: string | null | undefined): ContestDayModeSchedule {
  if (!raw) return { ...DEFAULT_CONTEST_DAY_MODE_SCHEDULE };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_CONTEST_DAY_MODE_SCHEDULE };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      enabled: obj.enabled === true,
      leadMinutes: clampMinutes(obj.leadMinutes, 15),
      trailMinutes: clampMinutes(obj.trailMinutes, 15),
      lastAutoEnabledForStartMs: parseOptionalEpochMs(obj.lastAutoEnabledForStartMs),
      lastAutoDisabledForEndMs: parseOptionalEpochMs(obj.lastAutoDisabledForEndMs),
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : null,
      updatedBy: typeof obj.updatedBy === "string" ? obj.updatedBy : null,
    };
  } catch {
    return { ...DEFAULT_CONTEST_DAY_MODE_SCHEDULE };
  }
}

export type PolygonSourceLink = {
  polygonContestId: number;
  updatedAt: string;
};

export function parsePolygonSourceLink(raw: string | null | undefined): PolygonSourceLink | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const id = Number(obj.polygonContestId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return {
      polygonContestId: id,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
    };
  } catch {
    return null;
  }
}

export type ScheduledContestWindow = {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "scheduled" | "running" | "ended" | "archived";
  startsAtMs: number;
  endsAtMs: number;
};

export type AutoDisableGuardResult = {
  allowed: boolean;
  blockingContests: Array<{
    id: string;
    slug: string;
    title: string;
    reason: "running" | "starting_soon" | "trailing";
  }>;
};

/**
 * Multi-contest safety guard for global Contest Day Mode auto-disable (and Post-Contest Wrap-Up):
 * NEVER allows disabling global Contest Day Mode while any other contest is:
 *  - `running` (even slightly past `endsAtMs` before its transition / judging drain completes),
 *  - `scheduled` to start within `max(guardWindowMin, that contest's opted-in leadMinutes)`, or
 *  - recently `ended` while still inside its own opted-in `trailMinutes` grace window.
 */
export function canAutoDisableContestDayMode(
  contests: readonly ScheduledContestWindow[],
  nowMs: number,
  options?: {
    excludeContestId?: string;
    guardWindowMin?: number;
    schedulesByContestId?: ReadonlyMap<string, ContestDayModeSchedule>;
  },
): AutoDisableGuardResult {
  const baseGuardMs = Math.max(5, options?.guardWindowMin ?? 30) * 60_000;
  const excludeId = options?.excludeContestId;
  const schedules = options?.schedulesByContestId;
  const blockingContests: AutoDisableGuardResult["blockingContests"] = [];

  for (const c of contests) {
    if (excludeId && c.id === excludeId) continue;
    if (c.status === "running") {
      blockingContests.push({ id: c.id, slug: c.slug, title: c.title, reason: "running" });
      continue;
    }
    const sched = schedules?.get(c.id);
    if (c.status === "scheduled" && c.endsAtMs > nowMs) {
      const contestGuardMs = Math.max(
        baseGuardMs,
        sched?.enabled ? sched.leadMinutes * 60_000 : 0,
      );
      if (c.startsAtMs <= nowMs + contestGuardMs) {
        blockingContests.push({ id: c.id, slug: c.slug, title: c.title, reason: "starting_soon" });
      }
      continue;
    }
    if (c.status === "ended" && sched?.enabled) {
      const trailEndMs = c.endsAtMs + sched.trailMinutes * 60_000;
      if (nowMs < trailEndMs) {
        blockingContests.push({ id: c.id, slug: c.slug, title: c.title, reason: "trailing" });
      }
    }
  }

  return {
    allowed: blockingContests.length === 0,
    blockingContests,
  };
}

export type DayModeTickDecision =
  | { action: "enable"; contestId: string; contestSlug: string; contestTitle: string; startsAtMs: number }
  | { action: "disable"; contestId: string; contestSlug: string; contestTitle: string; endsAtMs: number }
  | { action: "noop"; blockedBy?: AutoDisableGuardResult["blockingContests"] };

// Window after (endsAt + trailMinutes) during which a scheduled contest may trigger auto-disable.
const AUTO_DISABLE_STALE_WINDOW_MS = 3 * 60 * 60_000;

/**
 * Decide whether the 5-minute scheduler should auto-enable or auto-disable global Contest Day Mode.
 * Uses one-shot markers per contest schedule so manual overrides are never fought by subsequent ticks.
 */
export function evaluateScheduledContestDayMode(input: {
  contests: readonly ScheduledContestWindow[];
  schedulesByContestId: ReadonlyMap<string, ContestDayModeSchedule>;
  dayModeCurrentlyEnabled: boolean;
  dayModeUpdatedBy?: string | null;
  dayModeUpdatedAtMs?: number | null;
  nowMs: number;
}): DayModeTickDecision {
  const {
    contests,
    schedulesByContestId,
    dayModeCurrentlyEnabled,
    dayModeUpdatedBy = null,
    dayModeUpdatedAtMs = null,
    nowMs,
  } = input;

  // 1. Check if any opted-in scheduled/running contest is inside its [startsAt - lead, endsAt) window
  for (const c of contests) {
    if (c.status !== "scheduled" && c.status !== "running") continue;
    const sched = schedulesByContestId.get(c.id);
    if (!sched?.enabled) continue;
    const enableAtMs = c.startsAtMs - sched.leadMinutes * 60_000;
    if (nowMs >= enableAtMs && nowMs < c.endsAtMs) {
      if (dayModeCurrentlyEnabled) {
        return { action: "noop" };
      }
      if (sched.lastAutoEnabledForStartMs !== c.startsAtMs) {
        return {
          action: "enable",
          contestId: c.id,
          contestSlug: c.slug,
          contestTitle: c.title,
          startsAtMs: c.startsAtMs,
        };
      }
    }
  }

  if (!dayModeCurrentlyEnabled) {
    return { action: "noop" };
  }

  // 2. Check if an opted-in contest recently passed (endsAt + trailMinutes) and hasn't auto-disabled yet
  let recentEndedCandidate: ScheduledContestWindow | null = null;
  for (const c of contests) {
    if (c.status !== "ended") continue;
    const sched = schedulesByContestId.get(c.id);
    if (!sched?.enabled) continue;
    if (sched.lastAutoDisabledForEndMs === c.endsAtMs) continue;
    const disableAtMs = c.endsAtMs + sched.trailMinutes * 60_000;
    if (nowMs >= disableAtMs && nowMs <= disableAtMs + AUTO_DISABLE_STALE_WINDOW_MS) {
      // Respect manual Day Mode enablement performed after this contest ended
      if (
        dayModeUpdatedBy &&
        dayModeUpdatedBy !== "Auto-Schedule" &&
        dayModeUpdatedAtMs !== null &&
        dayModeUpdatedAtMs > c.endsAtMs
      ) {
        continue;
      }
      recentEndedCandidate = c;
      break;
    }
  }

  if (!recentEndedCandidate) {
    return { action: "noop" };
  }

  // 3. Enforce multi-contest safety guard before auto-disabling global Contest Day Mode
  const guard = canAutoDisableContestDayMode(contests, nowMs, {
    excludeContestId: recentEndedCandidate.id,
    guardWindowMin: 30,
    schedulesByContestId,
  });
  if (!guard.allowed) {
    return { action: "noop", blockedBy: guard.blockingContests };
  }

  return {
    action: "disable",
    contestId: recentEndedCandidate.id,
    contestSlug: recentEndedCandidate.slug,
    contestTitle: recentEndedCandidate.title,
    endsAtMs: recentEndedCandidate.endsAtMs,
  };
}
