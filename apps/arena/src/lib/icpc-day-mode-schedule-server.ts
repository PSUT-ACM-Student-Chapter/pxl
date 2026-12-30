import "server-only";
import { and, eq, gte, inArray, like, or } from "drizzle-orm";
import { db, icpcContests, kv } from "@/db";
import {
  getContestDayMode,
  setContestDayMode,
  setContestLockdown,
  setContestProtectionMode,
} from "@/lib/contest-lockdown";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import {
  canAutoDisableContestDayMode,
  CONTEST_DAY_MODE_SCHEDULE_PREFIX,
  contestDayModeScheduleKvKey,
  evaluateScheduledContestDayMode,
  parseContestDayModeSchedule,
  type AutoDisableGuardResult,
  type ContestDayModeSchedule,
  type ScheduledContestWindow,
} from "@/lib/icpc-day-mode-schedule";
import { getKv, setKv } from "@/lib/kv";

function escapeLikePrefix(prefix: string): string {
  return prefix.replace(/[%_\\]/g, "\\$&");
}

export async function getContestDayModeSchedule(contestId: string): Promise<ContestDayModeSchedule> {
  const raw = await getKv(contestDayModeScheduleKvKey(contestId));
  return parseContestDayModeSchedule(raw);
}

export async function saveContestDayModeSchedule(
  contestId: string,
  schedule: { enabled: boolean; leadMinutes: number; trailMinutes: number },
  actorName: string,
): Promise<ContestDayModeSchedule> {
  // Reset one-shot markers whenever an admin explicitly updates the schedule
  const normalized = parseContestDayModeSchedule(
    JSON.stringify({
      enabled: schedule.enabled,
      leadMinutes: schedule.leadMinutes,
      trailMinutes: schedule.trailMinutes,
      lastAutoEnabledForStartMs: null,
      lastAutoDisabledForEndMs: null,
      updatedAt: new Date().toISOString(),
      updatedBy: actorName,
    }),
  );
  await setKv(contestDayModeScheduleKvKey(contestId), JSON.stringify(normalized));
  return normalized;
}

export async function loadActiveContestWindows(nowMs: number = Date.now()): Promise<ScheduledContestWindow[]> {
  // Bound ended contests to the last 6 hours so cron ticks never scan historical contests
  const endedCutoff = new Date(nowMs - 6 * 60 * 60_000);
  const rows = await db
    .select({
      id: icpcContests.id,
      slug: icpcContests.slug,
      title: icpcContests.title,
      status: icpcContests.status,
      startsAt: icpcContests.startsAt,
      endsAt: icpcContests.endsAt,
    })
    .from(icpcContests)
    .where(
      or(
        inArray(icpcContests.status, ["scheduled", "running"]),
        and(eq(icpcContests.status, "ended"), gte(icpcContests.endsAt, endedCutoff)),
      ),
    );

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    status: r.status as ScheduledContestWindow["status"],
    startsAtMs: r.startsAt.getTime(),
    endsAtMs: r.endsAt.getTime(),
  }));
}

async function loadEnabledSchedulesMap(): Promise<Map<string, ContestDayModeSchedule>> {
  const scheduleRows = await db
    .select({ key: kv.key, value: kv.value })
    .from(kv)
    .where(like(kv.key, `${escapeLikePrefix(CONTEST_DAY_MODE_SCHEDULE_PREFIX)}%`));

  const schedulesByContestId = new Map<string, ContestDayModeSchedule>();
  for (const row of scheduleRows) {
    const contestId = row.key.slice(CONTEST_DAY_MODE_SCHEDULE_PREFIX.length);
    if (!contestId) continue;
    const parsed = parseContestDayModeSchedule(row.value);
    if (parsed.enabled) {
      schedulesByContestId.set(contestId, parsed);
    }
  }
  return schedulesByContestId;
}

/** Check whether disabling global Contest Day Mode is safe across all other ICPC contests. */
export async function checkContestDayModeAutoDisableGuard(
  excludeContestId?: string,
  nowMs: number = Date.now(),
): Promise<AutoDisableGuardResult> {
  const [contests, schedulesByContestId] = await Promise.all([
    loadActiveContestWindows(nowMs),
    loadEnabledSchedulesMap(),
  ]);
  return canAutoDisableContestDayMode(contests, nowMs, {
    excludeContestId,
    guardWindowMin: 30,
    schedulesByContestId,
  });
}

/**
 * Evaluate opted-in Contest Day Mode schedules during the 5-minute ICPC lifecycle tick.
 * Fast-exits in 1 KV prefix query when no contest has auto-schedule enabled.
 */
export async function syncScheduledContestDayMode(
  nowMs: number = Date.now(),
): Promise<{ action: "enable" | "disable" | "noop"; contestSlug?: string }> {
  const schedulesByContestId = await loadEnabledSchedulesMap();
  if (schedulesByContestId.size === 0) return { action: "noop" };

  const [contests, currentDayMode] = await Promise.all([
    loadActiveContestWindows(nowMs),
    getContestDayMode(),
  ]);

  const parsedUpdatedAtMs = currentDayMode.updatedAt ? Date.parse(currentDayMode.updatedAt) : Number.NaN;
  const decision = evaluateScheduledContestDayMode({
    contests,
    schedulesByContestId,
    dayModeCurrentlyEnabled: currentDayMode.enabled,
    dayModeUpdatedBy: currentDayMode.updatedBy,
    dayModeUpdatedAtMs: Number.isFinite(parsedUpdatedAtMs) ? parsedUpdatedAtMs : null,
    nowMs,
  });

  if (decision.action === "enable") {
    await setContestDayMode({
      enabled: true,
      pauseNonIcpcRoutes: true,
      pauseCrons: true,
      pausePostHog: true,
      minimalContestChrome: true,
      updatedBy: "Auto-Schedule",
    });
    await setContestLockdown(true).catch((err) =>
      console.error("[icpc] scheduled day mode failed to enable lockdown:", err),
    );
    await setContestProtectionMode(true).catch((err) =>
      console.error("[icpc] scheduled day mode failed to enable protection mode:", err),
    );
    const existing = schedulesByContestId.get(decision.contestId);
    if (existing) {
      await setKv(
        contestDayModeScheduleKvKey(decision.contestId),
        JSON.stringify({ ...existing, lastAutoEnabledForStartMs: decision.startsAtMs }),
      ).catch((err) =>
        console.error("[icpc] scheduled day mode failed to persist enable marker:", err),
      );
    }
    await logIcpcAudit(db, {
      contestId: decision.contestId,
      actorUserId: null,
      actorName: "Auto-Schedule",
      action: "contest_status",
      targetType: "contest",
      targetId: decision.contestId,
      summary: `Auto-enabled Contest Day Mode before "${decision.contestTitle}" start.`,
    }).catch((err) => console.error("[icpc] scheduled day mode failed to write enable audit:", err));
    return { action: "enable", contestSlug: decision.contestSlug };
  }

  if (decision.action === "disable") {
    await setContestDayMode({
      enabled: false,
      updatedBy: "Auto-Schedule",
    });
    await setContestLockdown(false).catch((err) =>
      console.error("[icpc] scheduled day mode failed to disable lockdown:", err),
    );
    await setContestProtectionMode(false).catch((err) =>
      console.error("[icpc] scheduled day mode failed to disable protection mode:", err),
    );
    const existing = schedulesByContestId.get(decision.contestId);
    if (existing) {
      await setKv(
        contestDayModeScheduleKvKey(decision.contestId),
        JSON.stringify({ ...existing, lastAutoDisabledForEndMs: decision.endsAtMs }),
      ).catch((err) =>
        console.error("[icpc] scheduled day mode failed to persist disable marker:", err),
      );
    }
    await logIcpcAudit(db, {
      contestId: decision.contestId,
      actorUserId: null,
      actorName: "Auto-Schedule",
      action: "contest_status",
      targetType: "contest",
      targetId: decision.contestId,
      summary: `Auto-disabled Contest Day Mode after "${decision.contestTitle}" ended (no other active contests).`,
    }).catch((err) => console.error("[icpc] scheduled day mode failed to write disable audit:", err));
    return { action: "disable", contestSlug: decision.contestSlug };
  }

  return { action: "noop" };
}
