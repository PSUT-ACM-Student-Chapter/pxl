import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { cache } from "react";
import {
  db,
  hiitChecks,
  hiitDays,
  hiitEditionMembers,
  hiitEditions,
  hiitEditorInviteRedemptions,
  hiitEditorInvites,
  hiitSlotClaims,
  problemTries,
  solves,
  users,
} from "@/db";
import type { User } from "./auth";
import { cached } from "./cache";
import * as cf from "./cf";
import { visibleMember } from "./filters";
import {
  bestDayStreak,
  hiitDayDeadlineAt,
  hiitDayUnlockAt,
  isHiitDayUnlockedAt,
  isHiitEditorialUnlockedAt,
  isHiitOnTimeAt,
  type HiitRole,
} from "./hiit-rules";
import { evaluateInviteStatus, sanitizeInviteCode, type InviteStatus } from "./invite-rules";
import { policyForUser } from "./policy";
import { dayKey } from "./scoring";
import { currentSemester } from "./semesters";
import { memberAuth, recordSolvesForMember } from "./sync";
import { manageableTracks } from "./tracks";

export type HiitEdition = typeof hiitEditions.$inferSelect;
export type HiitDay = typeof hiitDays.$inferSelect;
export type { HiitRole };

export type HiitDayState = "on_time" | "upsolved" | "tried" | "todo";

export type HiitDayView = HiitDay & {
  unlocked: boolean;
  editorialUnlocked: boolean;
  unlockAtIso: string;
  deadlineAtIso: string;
  solvers: number;
  onTimeSolvers: number;
  authorHandle: string | null;
  mine: { state: HiitDayState; source: "cf" | "manual" | null; wrong: number };
};

export type HiitLeader = {
  userId: string;
  handle: string;
  rating: number | null;
  onTime: number;
  upsolved: number;
  total: number;
  streak: number;
};

export type HiitEditorRow = {
  userId: string;
  handle: string | null;
  name: string | null;
  role: HiitRole;
  addedByHandle: string | null;
  createdAt: Date;
};

export type HiitEditorInviteRow = {
  id: string;
  editionId: string;
  code: string;
  role: HiitRole;
  label: string;
  maxUses: number | null;
  usesCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  status: InviteStatus;
  creatorHandle: string | null;
};

export type HiitSlotClaimRow = {
  dayNumber: number;
  userId: string;
  handle: string | null;
  name: string | null;
  claimedAt: Date;
};

type PolicyUserLike = Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"> & {
  testExpiresAt?: Date | null;
};

/** Global HIIT managers: `hiit.manage` capability (admins, heads of training) plus current semester track trainers. */
export const hasGlobalHiitManage = cache(async (user: PolicyUserLike | null): Promise<boolean> => {
  if (!user || user.testExpiresAt) return false;
  const policy = await policyForUser(user);
  if (policy.can("hiit.manage")) return true;
  const sem = await currentSemester();
  return (await manageableTracks(user, sem)).length > 0;
});

/** Lightweight single-index check for RootLayout nav: does `userId` hold any per-edition HIIT role? */
export const hasHiitEditionRole = cache(async (userId: string): Promise<boolean> => {
  const [row] = await db
    .select({ editionId: hiitEditionMembers.editionId })
    .from(hiitEditionMembers)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditionMembers.editionId))
    .where(and(eq(hiitEditionMembers.userId, userId), isNull(hiitEditions.deletedAt)))
    .limit(1);
  return Boolean(row);
});

/** True if the user has global HIIT manage rights OR is a Co-Lead/Author on any non-deleted HIIT edition. */
export const canManageHiit = cache(async (user: PolicyUserLike | null): Promise<boolean> => {
  if (!user || user.testExpiresAt) return false;
  if (await hasGlobalHiitManage(user)) return true;
  return hasHiitEditionRole(user.id);
});

/** Effective per-edition role (`co_lead` | `author` | null) for `user` on a non-deleted edition. */
export async function hiitRoleForEdition(user: PolicyUserLike | null, editionId: string): Promise<HiitRole | null> {
  if (!user || user.testExpiresAt) return null;
  if (await hasGlobalHiitManage(user)) {
    const [ed] = await db
      .select({ id: hiitEditions.id })
      .from(hiitEditions)
      .where(and(eq(hiitEditions.id, editionId), isNull(hiitEditions.deletedAt)))
      .limit(1);
    return ed ? "co_lead" : null;
  }
  const [row] = await db
    .select({ role: hiitEditionMembers.role })
    .from(hiitEditionMembers)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditionMembers.editionId))
    .where(and(eq(hiitEditionMembers.editionId, editionId), eq(hiitEditionMembers.userId, user.id), isNull(hiitEditions.deletedAt)))
    .limit(1);
  return row?.role ?? null;
}

/** Public `/hiit` edition list: all active/finished editions plus ONLY draft editions the viewer is authorized to manage. */
export async function visibleHiitEditionsForUser(user: PolicyUserLike | null) {
  if (!user) return allHiitEditions(false);
  if (await hasGlobalHiitManage(user)) return allHiitEditions(true);
  const [publicEditions, myDrafts] = await Promise.all([
    allHiitEditions(false),
    db
      .select({ edition: hiitEditions })
      .from(hiitEditionMembers)
      .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditionMembers.editionId))
      .where(and(eq(hiitEditionMembers.userId, user.id), eq(hiitEditions.status, "draft"), isNull(hiitEditions.deletedAt)))
      .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt)),
  ]);
  if (!myDrafts.length) return publicEditions;
  const combined = [...myDrafts.map((r) => r.edition), ...publicEditions];
  const seen = new Set<string>();
  return combined
    .filter((e) => {
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    })
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn) || b.createdAt.getTime() - a.createdAt.getTime());
}

/** All HIIT editions this user may manage in `/hiit/manage`, paired with their effective role. */
export async function manageableHiitEditions(
  user: PolicyUserLike,
): Promise<Array<{ edition: HiitEdition; role: HiitRole }>> {
  const globalLead = await hasGlobalHiitManage(user);
  if (globalLead) {
    const rows = await allHiitEditions(true);
    return rows.map((edition) => ({ edition, role: "co_lead" as const }));
  }
  const rows = await db
    .select({ edition: hiitEditions, role: hiitEditionMembers.role })
    .from(hiitEditionMembers)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditionMembers.editionId))
    .where(and(eq(hiitEditionMembers.userId, user.id), isNull(hiitEditions.deletedAt)))
    .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt));
  return rows;
}

export async function allHiitEditions(includeDrafts = false) {
  return db
    .select()
    .from(hiitEditions)
    .where(includeDrafts ? isNull(hiitEditions.deletedAt) : and(isNull(hiitEditions.deletedAt), ne(hiitEditions.status, "draft")))
    .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt));
}

export async function activeHiitEdition() {
  const [row] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt)))
    .orderBy(desc(hiitEditions.startsOn))
    .limit(1);
  return row ?? null;
}

export async function hiitEditionBySlug(slug: string) {
  const [row] = await db.select().from(hiitEditions).where(and(eq(hiitEditions.slug, slug), isNull(hiitEditions.deletedAt)));
  return row ?? null;
}

const loadActiveHiitSpotlightBase = cached(
  async () => {
    const edition = await activeHiitEdition();
    if (!edition) return null;
    const days = await db
      .select({
        id: hiitDays.id,
        dayNumber: hiitDays.dayNumber,
        day: hiitDays.day,
        title: hiitDays.title,
        problemKey: hiitDays.problemKey,
        groupCode: hiitDays.groupCode,
        unlockAtOverride: hiitDays.unlockAtOverride,
      })
      .from(hiitDays)
      .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
      .orderBy(asc(hiitDays.dayNumber));
    return {
      slug: edition.slug,
      name: edition.name,
      subtitle: edition.subtitle,
      startsOn: edition.startsOn,
      endsOn: edition.endsOn,
      unlockTime: edition.unlockTime,
      days,
    };
  },
  ["arena:hiit-spotlight"],
  { revalidate: 120, tags: ["hiit"] },
);

/** Active HIIT edition's latest unlocked day (reuses 120s cached edition/day query). */
export async function activeHiitDaySnapshot(now: Date = new Date()) {
  const base = await loadActiveHiitSpotlightBase();
  if (!base) return null;
  const current = base.days.filter((d) => isHiitDayUnlockedAt(now, d.day, base.unlockTime, d.unlockAtOverride)).at(-1) ?? null;
  if (!current) return null;
  return {
    editionName: base.name,
    dayId: current.id,
    dayNumber: current.dayNumber,
    problemKey: current.problemKey,
    groupCode: current.groupCode,
  };
}

/** Compact active HIIT summary for the Home page spotlight and top navigation dot. */
export const hiitSpotlight = cache(async (userId?: string | null) => {
  const base = await loadActiveHiitSpotlightBase();
  if (!base) return null;
  const now = new Date();
  const unlocked = base.days.filter((d) => isHiitDayUnlockedAt(now, d.day, base.unlockTime, d.unlockAtOverride));
  const current = unlocked.at(-1) ?? null;
  if (!current) {
    return {
      slug: base.slug,
      name: base.name,
      subtitle: base.subtitle,
      startsOn: base.startsOn,
      dayNumber: 0,
      totalDays: base.days.length,
      title: null as string | null,
      solvedToday: false,
    };
  }
  let solvedToday = false;
  if (userId) {
    const [row] = await db.execute<{ solved: boolean }>(sql`
      select (
        ${current.problemKey ? sql`exists (select 1 from ${solves} where ${solves.userId} = ${userId} and ${solves.problemKey} = ${current.problemKey}) or` : sql``}
        exists (select 1 from ${hiitChecks} where ${hiitChecks.userId} = ${userId} and ${hiitChecks.hiitDayId} = ${current.id})
      ) as solved
    `);
    solvedToday = Boolean(row?.solved);
  }
  return {
    slug: base.slug,
    name: base.name,
    subtitle: base.subtitle,
    startsOn: base.startsOn,
    dayNumber: current.dayNumber,
    totalDays: base.days.length,
    title: current.title,
    solvedToday,
  };
});

/** Full view of one HIIT edition: days (locked future days redacted unless manager), user progress, and leaderboard. */
export async function hiitEditionView(
  edition: HiitEdition,
  userId?: string | null,
  opts?: { includeFuture?: boolean; now?: Date },
) {
  const now = opts?.now ?? new Date();
  const today = dayKey(now);
  const includeFuture = opts?.includeFuture ?? false;
  const allUnlocked = edition.status === "finished";
  const rawDays = await db
    .select()
    .from(hiitDays)
    .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
    .orderBy(asc(hiitDays.dayNumber));

  const unlockedDays = rawDays.filter((d) => allUnlocked || isHiitDayUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride));
  const keys = [...new Set(unlockedDays.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const dayIds = unlockedDays.map((d) => d.id);
  const authorIds = [...new Set(rawDays.map((d) => d.authorId).filter((id): id is string => Boolean(id)))];

  // Fetch public leaderboard data, author labels, and the current user's own solves in one parallel batch.
  const [cfSolves, manualChecks, myTries, myHiddenSolves, myHiddenChecks, authorRows] = await Promise.all([
    keys.length
      ? db
          .select({
            userId: solves.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            key: solves.problemKey,
            solvedAt: solves.solvedAt,
          })
          .from(solves)
          .innerJoin(users, eq(users.id, solves.userId))
          .where(and(visibleMember, inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    dayIds.length
      ? db
          .select({
            userId: hiitChecks.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            dayId: hiitChecks.hiitDayId,
            checkedAt: hiitChecks.checkedAt,
          })
          .from(hiitChecks)
          .innerJoin(users, eq(users.id, hiitChecks.userId))
          .where(and(visibleMember, inArray(hiitChecks.hiitDayId, dayIds)))
      : Promise.resolve([]),
    userId && keys.length
      ? db
          .select({ key: problemTries.problemKey, wrong: problemTries.wrong })
          .from(problemTries)
          .where(and(eq(problemTries.userId, userId), inArray(problemTries.problemKey, keys)))
      : Promise.resolve([]),
    userId && keys.length
      ? db
          .select({ key: solves.problemKey, solvedAt: solves.solvedAt })
          .from(solves)
          .where(and(eq(solves.userId, userId), inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    userId && dayIds.length
      ? db
          .select({ dayId: hiitChecks.hiitDayId, checkedAt: hiitChecks.checkedAt })
          .from(hiitChecks)
          .where(and(eq(hiitChecks.userId, userId), inArray(hiitChecks.hiitDayId, dayIds)))
      : Promise.resolve([]),
    includeFuture && authorIds.length
      ? db
          .select({ id: users.id, handle: users.cfHandle, name: users.name })
          .from(users)
          .where(inArray(users.id, authorIds))
      : Promise.resolve([]),
  ]);

  const myCfByKey = new Map(myHiddenSolves.map((r) => [r.key, r.solvedAt]));
  const myCheckById = new Map(myHiddenChecks.map((r) => [r.dayId, r.checkedAt]));
  const myTriesByKey = new Map(myTries.map((r) => [r.key, r.wrong]));
  const authorById = new Map(authorRows.map((a) => [a.id, a.handle ?? a.name ?? null]));

  const dayByKey = new Map<string, HiitDay[]>();
  for (const d of unlockedDays) {
    if (!d.problemKey) continue;
    const arr = dayByKey.get(d.problemKey) ?? [];
    arr.push(d);
    dayByKey.set(d.problemKey, arr);
  }
  const dayById = new Map(unlockedDays.map((d) => [d.id, d]));

  const userSolves = new Map<string, { handle: string; rating: number | null; days: Map<string, { onTime: boolean; dayNumber: number; at: number }> }>();
  const ensureUser = (uid: string, handle: string | null, rating: number | null) => {
    let u = userSolves.get(uid);
    if (!u) {
      u = { handle: handle ?? "member", rating, days: new Map() };
      userSolves.set(uid, u);
    }
    return u;
  };

  for (const r of cfSolves) {
    if (!r.handle) continue;
    const matched = dayByKey.get(r.key) ?? [];
    const u = ensureUser(r.userId, r.handle, r.rating);
    for (const d of matched) {
      const onTime = isHiitOnTimeAt(r.solvedAt, d.day, edition.unlockTime, d.unlockAtOverride);
      const prev = u.days.get(d.id);
      if (!prev || (!prev.onTime && onTime)) {
        u.days.set(d.id, { onTime, dayNumber: d.dayNumber, at: r.solvedAt.getTime() });
      }
    }
  }
  for (const r of manualChecks) {
    if (!r.handle) continue;
    const d = dayById.get(r.dayId);
    if (!d) continue;
    const u = ensureUser(r.userId, r.handle, r.rating);
    if (!u.days.has(d.id)) {
      u.days.set(d.id, {
        onTime: isHiitOnTimeAt(r.checkedAt, d.day, edition.unlockTime, d.unlockAtOverride),
        dayNumber: d.dayNumber,
        at: r.checkedAt.getTime(),
      });
    }
  }

  const solversPerDay = new Map<string, { total: number; onTime: number }>();
  for (const u of userSolves.values()) {
    for (const [did, info] of u.days) {
      const cur = solversPerDay.get(did) ?? { total: 0, onTime: 0 };
      cur.total++;
      if (info.onTime) cur.onTime++;
      solversPerDay.set(did, cur);
    }
  }

  const days: HiitDayView[] = rawDays.map((d) => {
    const unlockAt = hiitDayUnlockAt(d.day, edition.unlockTime, d.unlockAtOverride);
    const deadlineAt = hiitDayDeadlineAt(d.day, edition.unlockTime, d.unlockAtOverride);
    const unlocked = allUnlocked || now.getTime() >= unlockAt.getTime();
    const editorialUnlocked = allUnlocked || isHiitEditorialUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride) || includeFuture;
    const counts = solversPerDay.get(d.id) ?? { total: 0, onTime: 0 };

    let state: HiitDayState = "todo";
    let source: "cf" | "manual" | null = null;
    const wrong = d.problemKey ? myTriesByKey.get(d.problemKey) ?? 0 : 0;

    if (unlocked && userId) {
      const cfAt = d.problemKey ? myCfByKey.get(d.problemKey) : undefined;
      const manAt = myCheckById.get(d.id);
      if (cfAt) {
        state = isHiitOnTimeAt(cfAt, d.day, edition.unlockTime, d.unlockAtOverride) ? "on_time" : "upsolved";
        source = "cf";
      } else if (manAt) {
        state = isHiitOnTimeAt(manAt, d.day, edition.unlockTime, d.unlockAtOverride) ? "on_time" : "upsolved";
        source = "manual";
      } else if (wrong > 0) {
        state = "tried";
      }
    }

    // Redact locked future days for non-managers so spoilers & contest metadata never leak.
    if (!unlocked && !includeFuture) {
      return {
        ...d,
        title: `Day ${d.dayNumber} (Locked)`,
        topic: null,
        url: "",
        problemKey: null,
        contestId: null,
        groupCode: null,
        rating: null,
        note: null,
        hints: [],
        editorial: null,
        authorId: null,
        unlockAtOverride: null,
        allowManualCheck: false,
        unlocked: false,
        editorialUnlocked: false,
        unlockAtIso: unlockAt.toISOString(),
        deadlineAtIso: deadlineAt.toISOString(),
        solvers: 0,
        onTimeSolvers: 0,
        authorHandle: null,
        mine: { state: "todo", source: null, wrong: 0 },
      };
    }

    return {
      ...d,
      editorial: editorialUnlocked ? d.editorial : null,
      unlocked,
      editorialUnlocked,
      unlockAtIso: unlockAt.toISOString(),
      deadlineAtIso: deadlineAt.toISOString(),
      solvers: counts.total,
      onTimeSolvers: counts.onTime,
      authorHandle: d.authorId ? authorById.get(d.authorId) ?? null : null,
      mine: { state, source, wrong },
    };
  });

  const leaderboard: HiitLeader[] = [...userSolves.entries()]
    .map(([uid, u]) => {
      const vals = [...u.days.values()];
      const onTime = vals.filter((v) => v.onTime).length;
      const total = vals.length;
      const upsolved = total - onTime;
      const streak = bestDayStreak(vals.map((v) => v.dayNumber));
      const lastAt = Math.max(...vals.map((v) => v.at));
      return { userId: uid, handle: u.handle, rating: u.rating, onTime, upsolved, total, streak, lastAt };
    })
    .sort((a, b) => b.onTime - a.onTime || b.total - a.total || b.streak - a.streak || a.lastAt - b.lastAt)
    .slice(0, 50)
    .map(({ lastAt: _unused, ...rest }) => rest);

  const mySolvedNums = days.filter((d) => d.unlocked && (d.mine.state === "on_time" || d.mine.state === "upsolved")).map((d) => d.dayNumber);
  const myOnTime = days.filter((d) => d.unlocked && d.mine.state === "on_time").length;

  return {
    today,
    days,
    unlockedCount: unlockedDays.length,
    leaderboard,
    myStats: {
      solved: mySolvedNums.length,
      onTime: myOnTime,
      streak: bestDayStreak(mySolvedNums),
    },
  };
}

/** Per-edition Co-Leads and Authors, batched across multiple edition IDs for `/hiit/manage`. */
export async function listEditorsByEdition(editionIds: string[]): Promise<Map<string, HiitEditorRow[]>> {
  const map = new Map<string, HiitEditorRow[]>();
  if (!editionIds.length) return map;
  const rows = await db
    .select({
      editionId: hiitEditionMembers.editionId,
      userId: hiitEditionMembers.userId,
      handle: users.cfHandle,
      name: users.name,
      role: hiitEditionMembers.role,
      addedBy: hiitEditionMembers.addedBy,
      createdAt: hiitEditionMembers.createdAt,
    })
    .from(hiitEditionMembers)
    .innerJoin(users, eq(users.id, hiitEditionMembers.userId))
    .where(inArray(hiitEditionMembers.editionId, editionIds))
    .orderBy(asc(hiitEditionMembers.role), asc(hiitEditionMembers.createdAt));

  const adderIds = [...new Set(rows.map((r) => r.addedBy).filter((id): id is string => Boolean(id)))];
  const adders = adderIds.length
    ? await db.select({ id: users.id, handle: users.cfHandle, name: users.name }).from(users).where(inArray(users.id, adderIds))
    : [];
  const adderMap = new Map(adders.map((a) => [a.id, a.handle ?? a.name ?? null]));

  for (const r of rows) {
    const arr = map.get(r.editionId) ?? [];
    arr.push({
      userId: r.userId,
      handle: r.handle,
      name: r.name,
      role: r.role,
      addedByHandle: r.addedBy ? adderMap.get(r.addedBy) ?? null : null,
      createdAt: r.createdAt,
    });
    map.set(r.editionId, arr);
  }
  return map;
}

/** Per-edition revocable editor invite links, batched across edition IDs for `/hiit/manage`. */
export async function listEditorInvitesByEdition(editionIds: string[], now = new Date()): Promise<Map<string, HiitEditorInviteRow[]>> {
  const map = new Map<string, HiitEditorInviteRow[]>();
  if (!editionIds.length) return map;
  const rows = await db
    .select({
      id: hiitEditorInvites.id,
      editionId: hiitEditorInvites.editionId,
      code: hiitEditorInvites.code,
      role: hiitEditorInvites.role,
      label: hiitEditorInvites.label,
      maxUses: hiitEditorInvites.maxUses,
      usesCount: hiitEditorInvites.usesCount,
      expiresAt: hiitEditorInvites.expiresAt,
      revokedAt: hiitEditorInvites.revokedAt,
      createdAt: hiitEditorInvites.createdAt,
      creatorHandle: users.cfHandle,
      creatorName: users.name,
    })
    .from(hiitEditorInvites)
    .leftJoin(users, eq(users.id, hiitEditorInvites.createdBy))
    .where(inArray(hiitEditorInvites.editionId, editionIds))
    .orderBy(desc(hiitEditorInvites.createdAt));

  for (const r of rows) {
    const arr = map.get(r.editionId) ?? [];
    arr.push({
      id: r.id,
      editionId: r.editionId,
      code: r.code,
      role: r.role,
      label: r.label,
      maxUses: r.maxUses,
      usesCount: r.usesCount,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      createdAt: r.createdAt,
      status: evaluateInviteStatus(r, now),
      creatorHandle: r.creatorHandle ?? r.creatorName ?? null,
    });
    map.set(r.editionId, arr);
  }
  return map;
}

/** Claimed empty calendar slots batched across edition IDs for `/hiit/manage`. */
export async function listSlotClaimsByEdition(editionIds: string[]): Promise<Map<string, HiitSlotClaimRow[]>> {
  const map = new Map<string, HiitSlotClaimRow[]>();
  if (!editionIds.length) return map;
  const rows = await db
    .select({
      editionId: hiitSlotClaims.editionId,
      dayNumber: hiitSlotClaims.dayNumber,
      userId: hiitSlotClaims.userId,
      handle: users.cfHandle,
      name: users.name,
      claimedAt: hiitSlotClaims.claimedAt,
    })
    .from(hiitSlotClaims)
    .innerJoin(users, eq(users.id, hiitSlotClaims.userId))
    .where(inArray(hiitSlotClaims.editionId, editionIds))
    .orderBy(asc(hiitSlotClaims.dayNumber));

  for (const r of rows) {
    const arr = map.get(r.editionId) ?? [];
    arr.push({
      dayNumber: r.dayNumber,
      userId: r.userId,
      handle: r.handle,
      name: r.name,
      claimedAt: r.claimedAt,
    });
    map.set(r.editionId, arr);
  }
  return map;
}

/** Non-PII public handle suggestions for Co-Leads adding HIIT editors (filters hidden accounts; omits real names for non-global Co-Leads). */
export async function hiitMemberHandleSuggestions(includeNames = false): Promise<Array<{ handle: string; name: string | null }>> {
  const rows = await db
    .select({ handle: users.cfHandle, name: users.name })
    .from(users)
    .where(visibleMember)
    .orderBy(asc(users.cfHandleLower))
    .limit(500);
  return rows
    .filter((r): r is { handle: string; name: string | null } => Boolean(r.handle))
    .map((r) => ({ handle: r.handle, name: includeNames ? r.name : null }));
}

export type HiitEditorInviteDetails = {
  id: string;
  code: string;
  role: HiitRole;
  label: string;
  editionId: string;
  editionSlug: string;
  editionName: string;
  maxUses: number | null;
  usesCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  status: InviteStatus;
};

/** Look up one HIIT editor invite link by code for `/hiit/invite/[code]`. */
export async function findHiitEditorInviteByCode(rawCode: string): Promise<HiitEditorInviteDetails | null> {
  const code = sanitizeInviteCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select({
      id: hiitEditorInvites.id,
      code: hiitEditorInvites.code,
      role: hiitEditorInvites.role,
      label: hiitEditorInvites.label,
      editionId: hiitEditions.id,
      editionSlug: hiitEditions.slug,
      editionName: hiitEditions.name,
      maxUses: hiitEditorInvites.maxUses,
      usesCount: hiitEditorInvites.usesCount,
      expiresAt: hiitEditorInvites.expiresAt,
      revokedAt: hiitEditorInvites.revokedAt,
    })
    .from(hiitEditorInvites)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditorInvites.editionId))
    .where(and(eq(hiitEditorInvites.code, code), isNull(hiitEditions.deletedAt)))
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    status: evaluateInviteStatus(row),
  };
}

class HiitInviteClaimError extends Error {
  constructor(readonly reason: "revoked" | "expired" | "full") {
    super(reason);
  }
}

/** Transactionally redeem a HIIT editor invite link and grant the user `author` or `co_lead` on that edition. */
export async function redeemHiitEditorInvite(
  rawCode: string,
  userId: string,
): Promise<
  | { ok: true; editionSlug: string; editionName: string; role: HiitRole; alreadyRedeemed: boolean }
  | { ok: false; reason: "invalid" | "revoked" | "expired" | "full" }
> {
  const invite = await findHiitEditorInviteByCode(rawCode);
  if (!invite) return { ok: false, reason: "invalid" };

  try {
    return await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(hiitEditorInviteRedemptions)
        .values({ inviteId: invite.id, userId })
        .onConflictDoNothing()
        .returning({ id: hiitEditorInviteRedemptions.id });

      if (!inserted) {
        // User already redeemed this code before: verify they still hold membership AND link wasn't revoked.
        const [freshInvite] = await tx.select().from(hiitEditorInvites).where(eq(hiitEditorInvites.id, invite.id));
        const [membership] = await tx
          .select({ role: hiitEditionMembers.role })
          .from(hiitEditionMembers)
          .where(and(eq(hiitEditionMembers.editionId, invite.editionId), eq(hiitEditionMembers.userId, userId)))
          .limit(1);
        if (!membership || !freshInvite || freshInvite.revokedAt) {
          return { ok: false as const, reason: "revoked" as const };
        }
        return {
          ok: true as const,
          editionSlug: invite.editionSlug,
          editionName: invite.editionName,
          role: membership.role,
          alreadyRedeemed: true,
        };
      }

      const now = new Date();
      const [claimed] = await tx
        .update(hiitEditorInvites)
        .set({ usesCount: sql`${hiitEditorInvites.usesCount} + 1` })
        .where(
          and(
            eq(hiitEditorInvites.id, invite.id),
            isNull(hiitEditorInvites.revokedAt),
            or(isNull(hiitEditorInvites.expiresAt), sql`${hiitEditorInvites.expiresAt} > ${now.toISOString()}::timestamptz`),
            or(isNull(hiitEditorInvites.maxUses), lt(hiitEditorInvites.usesCount, hiitEditorInvites.maxUses)),
          ),
        )
        .returning({ id: hiitEditorInvites.id });

      if (!claimed) {
        const [fresh] = await tx.select().from(hiitEditorInvites).where(eq(hiitEditorInvites.id, invite.id));
        const st = fresh ? evaluateInviteStatus(fresh, now) : "revoked";
        throw new HiitInviteClaimError(st === "expired" ? "expired" : st === "full" ? "full" : "revoked");
      }

      const [existing] = await tx
        .select({ role: hiitEditionMembers.role })
        .from(hiitEditionMembers)
        .where(and(eq(hiitEditionMembers.editionId, invite.editionId), eq(hiitEditionMembers.userId, userId)))
        .limit(1);

      if (!existing) {
        await tx
          .insert(hiitEditionMembers)
          .values({ editionId: invite.editionId, userId, role: invite.role })
          .onConflictDoNothing();
      } else if (existing.role === "author" && invite.role === "co_lead") {
        await tx
          .update(hiitEditionMembers)
          .set({ role: "co_lead" })
          .where(and(eq(hiitEditionMembers.editionId, invite.editionId), eq(hiitEditionMembers.userId, userId)));
      }

      return {
        ok: true as const,
        editionSlug: invite.editionSlug,
        editionName: invite.editionName,
        role: existing?.role === "co_lead" ? "co_lead" : invite.role,
        alreadyRedeemed: false,
      };
    });
  } catch (e) {
    if (e instanceof HiitInviteClaimError) return { ok: false, reason: e.reason };
    throw e;
  }
}

const MAX_GYM_CONTEST_API_CALLS = 4;
const GYM_SYNC_COOLDOWN_MS = 60_000;
const gymSyncLastMs = new Map<string, number>();
const gymSyncInFlight = new Map<string, Promise<number>>();

/**
 * Fallback verification for unlocked Gym / Private Group HIIT problems not returned by `user.status`:
 * queries `cf.contestStatus(contestId, { handle }, auth)` using the user's own CF API key and/or
 * `clubCfAuth()`. Rate-limited per user (60s cooldown + in-flight dedupe) and strictly capped at
 * 4 total CF API calls so it can never starve Arena's shared 2.1s Codeforces queue.
 */
export async function syncHiitGymSolvesForUser(userId: string, editionId?: string | null): Promise<number> {
  const existingPromise = gymSyncInFlight.get(userId);
  if (existingPromise) return existingPromise;

  const nowMs = Date.now();
  const last = gymSyncLastMs.get(userId) ?? 0;
  if (nowMs - last < GYM_SYNC_COOLDOWN_MS) return 0;

  // Bounded FIFO eviction to keep memory O(1).
  if (gymSyncLastMs.size > 512) {
    const oldest = gymSyncLastMs.keys().next().value;
    if (oldest !== undefined) gymSyncLastMs.delete(oldest);
  }
  gymSyncLastMs.set(userId, nowMs);

  const task = (async () => {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    if (!u?.cfHandle || u.testExpiresAt) return 0;

    let edition: HiitEdition | null = null;
    if (editionId) {
      const [row] = await db
        .select()
        .from(hiitEditions)
        .where(and(eq(hiitEditions.id, editionId), ne(hiitEditions.status, "draft"), isNull(hiitEditions.deletedAt)))
        .limit(1);
      edition = row ?? null;
    } else {
      edition = await activeHiitEdition();
    }
    if (!edition) return 0;
    const now = new Date();
    const allUnlocked = edition.status === "finished";

    const rawDays = await db
      .select({
        problemKey: hiitDays.problemKey,
        contestId: hiitDays.contestId,
        groupCode: hiitDays.groupCode,
        day: hiitDays.day,
        unlockAtOverride: hiitDays.unlockAtOverride,
      })
      .from(hiitDays)
      .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt), isNotNull(hiitDays.problemKey), isNotNull(hiitDays.contestId)))
      .orderBy(desc(hiitDays.dayNumber));

    const gymOrGroupUnlocked = rawDays.filter(
      (d) =>
        d.problemKey &&
        d.contestId != null &&
        (d.contestId >= 100_000 || Boolean(d.groupCode)) &&
        (allUnlocked || isHiitDayUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride)),
    );
    if (!gymOrGroupUnlocked.length) return 0;

    const keys = [...new Set(gymOrGroupUnlocked.map((d) => d.problemKey!))];
    const existing = await db
      .select({ k: solves.problemKey })
      .from(solves)
      .where(and(eq(solves.userId, userId), inArray(solves.problemKey, keys)));
    const solvedSet = new Set(existing.map((r) => r.k));

    const missingContests: Array<{ contestId: number; isGroup: boolean }> = [];
    const seenContest = new Set<number>();
    for (const d of gymOrGroupUnlocked) {
      if (solvedSet.has(d.problemKey!)) continue;
      const cid = d.contestId!;
      if (!seenContest.has(cid)) {
        seenContest.add(cid);
        missingContests.push({ contestId: cid, isGroup: Boolean(d.groupCode) });
        if (missingContests.length >= MAX_GYM_CONTEST_API_CALLS) break;
      }
    }
    if (!missingContests.length) return 0;

    const userKey = memberAuth(u);
    const clubKey = cf.clubCfAuth();

    let added = 0;
    let callsUsed = 0;
    const member = u as typeof u & { cfHandle: string };
    for (const { contestId, isGroup } of missingContests) {
      if (callsUsed >= MAX_GYM_CONTEST_API_CALLS) break;
      const candidates: Array<{ auth?: cf.ApiKey; viaKey: boolean }> = [];
      if (userKey) candidates.push({ auth: userKey, viaKey: true });
      if (clubKey) candidates.push({ auth: clubKey, viaKey: true });
      // Never try unsigned `contest.status` on private `/group/` contests (always fails and wastes 2.1s).
      if (!isGroup) candidates.push({ auth: undefined, viaKey: false });
      if (!candidates.length) continue;

      for (const c of candidates) {
        if (callsUsed >= MAX_GYM_CONTEST_API_CALLS) break;
        callsUsed++;
        try {
          const subs = await cf.contestStatus(contestId, { handle: member.cfHandle, from: 1, count: 50 }, c.auth);
          if (subs.length > 0) {
            added += await recordSolvesForMember(member, subs, c.viaKey);
          }
          break;
        } catch {
          // Try next candidate auth key (e.g. club key not in a 3rd-party private group).
        }
      }
    }
    return added;
  })().finally(() => {
    gymSyncInFlight.delete(userId);
  });

  gymSyncInFlight.set(userId, task);
  return task;
}
