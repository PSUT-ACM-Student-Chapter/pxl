import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { cache } from "react";
import {
  db,
  hiitChecks,
  hiitDays,
  hiitEditionMembers,
  hiitEditions,
  hiitEditorInviteRedemptions,
  hiitEditorInvites,
  hiitParticipants,
  hiitSlotClaims,
  memberKinds,
  problemTries,
  solves,
  users,
} from "@/db";
import type { User } from "./auth";
import { cached } from "./cache";
import * as cf from "./cf";
import { resolveUserByHandle } from "./cf-handles";
import { visibleMember } from "./filters";
import {
  hiitEditionAccess,
  isHiitFeatured,
  isOpenHiitAudience,
  matchesHiitAudience,
  type HiitAudienceViewer,
  type HiitEditionAccess,
} from "./hiit-audience";
import {
  bestDayStreak,
  editionTotalSlots,
  effectiveHiitWindowUpper,
  hiitDayDeadlineAt,
  hiitDayUnlockAt,
  isHiitDayUnlockedAt,
  isHiitEditorialUnlockedAt,
  isHiitManualCheckEligible,
  isHiitOnTimeAt,
  sanitizeRefHandle,
  summarizeUserHiitSolves,
  type HiitRole,
  type UserHiitSummary,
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
  batch: number | null;
  onTime: number;
  upsolved: number;
  total: number;
  streak: number;
};

export type HiitTodaySolver = {
  userId: string;
  handle: string;
  rating: number | null;
  batch: number | null;
  onTime: boolean;
  preSolved: boolean;
  solvedAtIso: string;
};

export type HiitBatchStanding = {
  batch: number;
  members: number;
  onTime: number;
  total: number;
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

/** Signed-in viewer for HIIT audience checks (the session `User` row satisfies this). */
export type HiitViewer = PolicyUserLike & Pick<User, "cfRating" | "arenaRating">;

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

/**
 * Editions that must stay open for this user regardless of audience rules: editions they help run
 * (Co-Lead/Author) or already joined (so changing the rules never kicks out existing participants).
 * One indexed UNION query, request-cached.
 */
const hiitBypassEditionIds = cache(async (userId: string): Promise<Set<string>> => {
  const rows = await db.execute<{ id: string }>(sql`
    select ${hiitEditionMembers.editionId} as id from ${hiitEditionMembers} where ${hiitEditionMembers.userId} = ${userId}
    union
    select ${hiitParticipants.editionId} as id from ${hiitParticipants} where ${hiitParticipants.userId} = ${userId}
  `);
  return new Set(rows.map((r) => String(r.id)));
});

function audienceViewer(user: HiitViewer | null): HiitAudienceViewer | null {
  if (!user || user.testExpiresAt) return null;
  return { id: user.id, kind: user.kind ?? null, batch: user.batch ?? null, cfRating: user.cfRating ?? null, arenaRating: user.arenaRating ?? null };
}

type AudienceFields = Pick<HiitEdition, "id" | "audience">;

/**
 * Per-edition access for `user`. Skips every query when all editions are open to everyone.
 * `manager` (global HIIT managers) sees everything; pass it when already known to avoid re-checking.
 */
export async function hiitAccessFor<E extends AudienceFields>(
  user: HiitViewer | null,
  editions: E[],
  opts: { manager?: boolean } = {},
): Promise<Map<string, HiitEditionAccess>> {
  const out = new Map<string, HiitEditionAccess>();
  const restricted = editions.filter((e) => !isOpenHiitAudience(e.audience));
  for (const e of editions) out.set(e.id, "open");
  if (!restricted.length) return out;
  const viewer = audienceViewer(user);
  const manager = opts.manager ?? false;
  // The bypass query only matters for editions whose rules the viewer doesn't meet; most eligible members skip it.
  const needsBypass = viewer && !manager && restricted.some((e) => !matchesHiitAudience(e.audience, viewer));
  const bypass = needsBypass ? await hiitBypassEditionIds(viewer.id) : new Set<string>();
  for (const e of restricted) out.set(e.id, hiitEditionAccess(e, viewer, manager || bypass.has(e.id)));
  return out;
}

/** Server-side gate for student actions (join, check, invite, sync): true only when the edition is fully open to `user`. */
export async function canUseHiitEdition(user: HiitViewer, edition: AudienceFields): Promise<boolean> {
  if (isOpenHiitAudience(edition.audience)) return true;
  const manager = await hasGlobalHiitManage(user);
  return (await hiitAccessFor(user, [edition], { manager })).get(edition.id) === "open";
}

/** Narrow broadcast recipients (launch notifications, streak nudges) to an edition's audience in one batched query. */
export async function filterIdsByHiitAudience(ids: string[], audience: HiitEdition["audience"]): Promise<string[]> {
  if (!ids.length || isOpenHiitAudience(audience)) return ids;
  const out: string[] = [];
  // Chunked so a whole-club broadcast never binds thousands of parameters in one query.
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await db
      .select({ id: users.id, kind: users.kind, batch: users.batch, cfRating: users.cfRating, arenaRating: users.arenaRating })
      .from(users)
      .where(inArray(users.id, ids.slice(i, i + 1000)));
    for (const r of rows) if (matchesHiitAudience(audience, r)) out.push(r.id);
  }
  return out;
}

/** Could `userId` use this edition? Same bypass-then-rules logic as `hiitAccessFor` (e.g. checking an invite target). */
export async function userMatchesHiitEdition(userId: string, edition: AudienceFields): Promise<boolean> {
  if (isOpenHiitAudience(edition.audience)) return true;
  if ((await hiitBypassEditionIds(userId)).has(edition.id)) return true;
  return (await filterIdsByHiitAudience([userId], edition.audience)).length > 0;
}

/** Member kinds for the audience picker in /hiit/manage. */
export async function hiitMemberKindOptions(): Promise<Array<{ slug: string; label: string }>> {
  return db.select({ slug: memberKinds.slug, label: memberKinds.label }).from(memberKinds).orderBy(asc(memberKinds.label));
}

/**
 * Hand-picked people of an edition, for pre-filling the settings form: their Codeforces handles, plus the ids of
 * picked members with no linked handle (kept via a hidden field so saving never drops them silently).
 */
export async function hiitAudienceHandles(edition: Pick<HiitEdition, "audience">): Promise<{ handles: string[]; keepIds: string[] }> {
  const ids = edition.audience?.userIds ?? [];
  if (!ids.length) return { handles: [], keepIds: [] };
  const rows = await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, ids));
  const handleById = new Map(rows.map((r) => [r.id, r.handle]));
  const handles: string[] = [];
  const keepIds: string[] = [];
  for (const id of ids) {
    const h = handleById.get(id);
    if (h) handles.push(h);
    else if (handleById.has(id)) keepIds.push(id); // deleted accounts are dropped
  }
  return { handles, keepIds };
}

export type VisibleHiitEdition = HiitEdition & {
  /** `open` = full board, `locked` = "🔒 For 1400+" teaser only. Hidden editions are never returned. */
  access: Exclude<HiitEditionAccess, "hidden">;
  /** Show in the /hiit editions list? Link-only editions are listed only for their editors, joined members, and managers. */
  listed: boolean;
};

/** Public `/hiit` edition list: active/finished editions this viewer may see, plus ONLY draft editions the viewer is authorized to manage. */
export async function visibleHiitEditionsForUser(user: HiitViewer | null): Promise<VisibleHiitEdition[]> {
  const manager = user ? await hasGlobalHiitManage(user) : false;
  let editions: HiitEdition[];
  if (!user) editions = await allHiitEditions(false);
  else if (manager) editions = await allHiitEditions(true);
  else {
    const [publicEditions, myDrafts] = await Promise.all([
      allHiitEditions(false),
      db
        .select({ edition: hiitEditions })
        .from(hiitEditionMembers)
        .innerJoin(hiitEditions, eq(hiitEditions.id, hiitEditionMembers.editionId))
        .where(and(eq(hiitEditionMembers.userId, user.id), eq(hiitEditions.status, "draft"), isNull(hiitEditions.deletedAt)))
        .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt)),
    ]);
    if (!myDrafts.length) editions = publicEditions;
    else {
      const combined = [...myDrafts.map((r) => r.edition), ...publicEditions];
      const seen = new Set<string>();
      editions = combined
        .filter((e) => {
          if (seen.has(e.id)) return false;
          seen.add(e.id);
          return true;
        })
        .sort((a, b) => b.startsOn.localeCompare(a.startsOn) || b.createdAt.getTime() - a.createdAt.getTime());
    }
  }

  const needsBypass = Boolean(user) && !manager && editions.some((e) => e.placement === "unlisted");
  const [access, bypass] = await Promise.all([
    hiitAccessFor(user, editions, { manager }),
    needsBypass && user ? hiitBypassEditionIds(user.id) : Promise.resolve(new Set<string>()),
  ]);
  const out: VisibleHiitEdition[] = [];
  for (const e of editions) {
    const a = access.get(e.id) ?? "hidden";
    if (a === "hidden") continue;
    out.push({ ...e, access: a, listed: e.placement !== "unlisted" || manager || bypass.has(e.id) || e.status === "draft" });
  }
  return out;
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

/** All live editions, newest first (several can run at once, e.g. a beginner and an advanced track). */
export async function activeHiitEditions() {
  return db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt)))
    .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt));
}

export async function hiitEditionBySlug(slug: string) {
  const [row] = await db.select().from(hiitEditions).where(and(eq(hiitEditions.slug, slug), isNull(hiitEditions.deletedAt)));
  return row ?? null;
}

// Shared (viewer-independent) cache of every live FEATURED edition + its days; audience filtering happens per request.
const loadActiveHiitSpotlightBases = cached(
  async () => {
    const editions = (await activeHiitEditions()).filter((e) => isHiitFeatured(e.placement));
    if (!editions.length) return [];
    const days = await db
      .select({
        id: hiitDays.id,
        editionId: hiitDays.editionId,
        dayNumber: hiitDays.dayNumber,
        day: hiitDays.day,
        title: hiitDays.title,
        problemKey: hiitDays.problemKey,
        groupCode: hiitDays.groupCode,
        unlockAtOverride: hiitDays.unlockAtOverride,
      })
      .from(hiitDays)
      .where(and(inArray(hiitDays.editionId, editions.map((e) => e.id)), isNull(hiitDays.deletedAt)))
      .orderBy(asc(hiitDays.dayNumber));
    return editions.map((edition) => ({
      id: edition.id,
      audience: edition.audience,
      slug: edition.slug,
      name: edition.name,
      subtitle: edition.subtitle,
      startsOn: edition.startsOn,
      endsOn: edition.endsOn,
      unlockTime: edition.unlockTime,
      days: days.filter((d) => d.editionId === edition.id),
    }));
  },
  ["arena:hiit-spotlight-v2"],
  { revalidate: 120, tags: ["hiit"] },
);

/** Newest featured live edition this viewer may fully see (anonymous viewers only get editions open to everyone). */
async function spotlightBaseFor(viewer: HiitViewer | null) {
  const bases = await loadActiveHiitSpotlightBases();
  if (!bases.length) return null;
  const access = await hiitAccessFor(viewer, bases);
  // No global-manager check here: this runs in RootLayout on every page. Managers reach restricted editions via /hiit.
  return bases.find((b) => access.get(b.id) === "open") ?? null;
}

/**
 * Latest unlocked day of the newest featured edition open to EVERYONE. Feeds the shared Home "popular" strip,
 * which is cached across viewers, so restricted editions never appear there.
 */
export async function activeHiitDaySnapshot(now: Date = new Date()) {
  const base = (await loadActiveHiitSpotlightBases()).find((b) => isOpenHiitAudience(b.audience));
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

const countHiitDaySolvers = cached(
  async (dayId: string, problemKey: string) => {
    const res = await db.execute<{ n: number }>(sql`
      select count(distinct uid)::int as n from (
        ${problemKey ? sql`select ${solves.userId} as uid from ${solves} inner join ${users} on ${users.id} = ${solves.userId} where ${solves.problemKey} = ${problemKey} and ${visibleMember} union` : sql``}
        select ${hiitChecks.userId} as uid from ${hiitChecks} inner join ${users} on ${users.id} = ${hiitChecks.userId} where ${hiitChecks.hiitDayId} = ${dayId} and ${visibleMember}
      ) t
    `);
    return Number(res[0]?.n ?? 0);
  },
  ["arena:hiit-today-count"],
  { revalidate: 60, tags: ["hiit"] },
);

/**
 * Compact active HIIT summary for the Home page spotlight and top navigation dot.
 * Only FEATURED editions the viewer may see are shown (listed / link-only editions live on /hiit).
 * Pass `includeStats = false` (e.g. from `RootLayout`) to run only a single-day `EXISTS` check
 * and skip `solversToday` + multi-day streak queries on non-Home pages.
 */
export const hiitSpotlight = cache(async (viewer: HiitViewer | null, includeStats = true) => {
  const base = await spotlightBaseFor(viewer);
  if (!base) return null;
  const userId = viewer?.id ?? null;
  const now = new Date();
  const totalSlots = editionTotalSlots(base.startsOn, base.endsOn);
  const unlocked = base.days.filter((d) => isHiitDayUnlockedAt(now, d.day, base.unlockTime, d.unlockAtOverride));
  const current = unlocked.at(-1) ?? null;
  if (!current) {
    return {
      slug: base.slug,
      name: base.name,
      subtitle: base.subtitle,
      startsOn: base.startsOn,
      dayNumber: 0,
      totalDays: Math.max(totalSlots, base.days.length),
      title: null as string | null,
      deadlineAtIso: null as string | null,
      solversToday: 0,
      myStreak: 0,
      solvedToday: false,
    };
  }
  const deadlineAtIso = hiitDayDeadlineAt(current.day, base.unlockTime, current.unlockAtOverride).toISOString();

  if (!includeStats) {
    let solvedToday = false;
    if (userId) {
      const [row] = await db.execute<{ ok: boolean }>(sql`
        select (
          ${current.problemKey ? sql`exists(select 1 from ${solves} where ${solves.userId} = ${userId} and ${solves.problemKey} = ${current.problemKey}) or` : sql``}
          exists(select 1 from ${hiitChecks} where ${hiitChecks.userId} = ${userId} and ${hiitChecks.hiitDayId} = ${current.id})
        ) as ok
      `);
      solvedToday = Boolean(row?.ok);
    }
    return {
      slug: base.slug,
      name: base.name,
      subtitle: base.subtitle,
      startsOn: base.startsOn,
      dayNumber: current.dayNumber,
      totalDays: Math.max(totalSlots, base.days.length),
      title: current.title,
      deadlineAtIso,
      solversToday: 0,
      myStreak: 0,
      solvedToday,
    };
  }

  const unlockedKeys = [...new Set(unlocked.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const unlockedIds = unlocked.map((d) => d.id);

  const [solversToday, mySolvesRes, myChecksRes] = await Promise.all([
    countHiitDaySolvers(current.id, current.problemKey ?? ""),
    userId && unlockedKeys.length
      ? db.select({ k: solves.problemKey }).from(solves).where(and(eq(solves.userId, userId), inArray(solves.problemKey, unlockedKeys)))
      : Promise.resolve([]),
    userId && unlockedIds.length
      ? db.select({ id: hiitChecks.hiitDayId }).from(hiitChecks).where(and(eq(hiitChecks.userId, userId), inArray(hiitChecks.hiitDayId, unlockedIds)))
      : Promise.resolve([]),
  ]);

  const myKeySet = new Set(mySolvesRes.map((r) => r.k));
  const myCheckSet = new Set(myChecksRes.map((r) => r.id));
  const mySolvedNums = unlocked
    .filter((d) => (d.problemKey ? myKeySet.has(d.problemKey) : false) || myCheckSet.has(d.id))
    .map((d) => d.dayNumber);
  const solvedToday = (current.problemKey ? myKeySet.has(current.problemKey) : false) || myCheckSet.has(current.id);

  return {
    slug: base.slug,
    name: base.name,
    subtitle: base.subtitle,
    startsOn: base.startsOn,
    dayNumber: current.dayNumber,
    totalDays: Math.max(totalSlots, base.days.length),
    title: current.title,
    deadlineAtIso,
    solversToday,
    myStreak: bestDayStreak(mySolvedNums),
    solvedToday,
  };
});

/** Resolve an optional `?ref=` Codeforces handle (including handle aliases) to a visible Arena member handle. */
export async function resolvePublicRefHandle(rawRef: string | null | undefined): Promise<string | null> {
  const clean = sanitizeRefHandle(rawRef);
  if (!clean) return null;
  const resolved = await resolveUserByHandle(clean);
  if (!resolved) return null;
  const u = resolved.user;
  if (u.hidden || u.banned || u.testExpiresAt) return null;
  return u.cfHandle;
}

/** Full view of one HIIT edition: days (locked future days redacted unless manager), user progress, social pulse, and leaderboards. */
export async function hiitEditionView(
  edition: HiitEdition,
  userId?: string | null,
  opts?: { includeFuture?: boolean; now?: Date },
) {
  const now = opts?.now ?? new Date();
  const today = dayKey(now);
  const includeFuture = opts?.includeFuture ?? false;
  const allUnlocked = edition.status === "finished";
  const totalSlots = editionTotalSlots(edition.startsOn, edition.endsOn);
  const rawDays = await db
    .select()
    .from(hiitDays)
    .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
    .orderBy(asc(hiitDays.dayNumber));

  const unlockedDays = rawDays.filter((d) => allUnlocked || isHiitDayUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride));
  const keys = [...new Set(unlockedDays.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const dayIds = unlockedDays.map((d) => d.id);
  const authorIds = [...new Set(rawDays.map((d) => d.authorId).filter((id): id is string => Boolean(id)))];

  // Fetch public leaderboard data, enrollment, author labels, and the current user's own solves in one parallel batch.
  const [cfSolves, manualChecks, myTries, myHiddenSolves, myHiddenChecks, authorRows, enrolledRows, myParticipantRow] = await Promise.all([
    keys.length
      ? db
          .select({
            userId: solves.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            batch: users.batch,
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
            batch: users.batch,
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
    db
      .select({ userId: hiitParticipants.userId })
      .from(hiitParticipants)
      .innerJoin(users, eq(users.id, hiitParticipants.userId))
      .where(and(eq(hiitParticipants.editionId, edition.id), visibleMember)),
    userId
      ? db
          .select({
            invitedByHandle: users.cfHandle,
            inviterHidden: users.hidden,
            inviterBanned: users.banned,
            inviterTest: users.testExpiresAt,
          })
          .from(hiitParticipants)
          .leftJoin(users, eq(users.id, hiitParticipants.invitedByUserId))
          .where(and(eq(hiitParticipants.editionId, edition.id), eq(hiitParticipants.userId, userId)))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const inv = myParticipantRow[0];
  const invitedByHandle =
    inv?.invitedByHandle && !inv.inviterHidden && !inv.inviterBanned && !inv.inviterTest ? inv.invitedByHandle : null;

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

  const userSolves = new Map<
    string,
    { handle: string; rating: number | null; batch: number | null; days: Map<string, { onTime: boolean; dayNumber: number; at: number }> }
  >();
  const ensureUser = (uid: string, handle: string | null, rating: number | null, batch: number | null) => {
    let u = userSolves.get(uid);
    if (!u) {
      u = { handle: handle ?? "member", rating, batch, days: new Map() };
      userSolves.set(uid, u);
    }
    return u;
  };

  for (const r of cfSolves) {
    if (!r.handle) continue;
    const matched = dayByKey.get(r.key) ?? [];
    const u = ensureUser(r.userId, r.handle, r.rating, r.batch);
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
    const u = ensureUser(r.userId, r.handle, r.rating, r.batch);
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

  const allRanked = [...userSolves.entries()]
    .map(([uid, u]) => {
      const vals = [...u.days.values()];
      const onTime = vals.filter((v) => v.onTime).length;
      const total = vals.length;
      const upsolved = total - onTime;
      const streak = bestDayStreak(vals.map((v) => v.dayNumber));
      const lastAt = Math.max(...vals.map((v) => v.at));
      return { userId: uid, handle: u.handle, rating: u.rating, batch: u.batch, onTime, upsolved, total, streak, lastAt };
    })
    .sort((a, b) => b.onTime - a.onTime || b.total - a.total || b.streak - a.streak || a.lastAt - b.lastAt);

  const leaderboard: HiitLeader[] = allRanked.slice(0, 50).map((r) => ({
    userId: r.userId,
    handle: r.handle,
    rating: r.rating,
    batch: r.batch,
    onTime: r.onTime,
    upsolved: r.upsolved,
    total: r.total,
    streak: r.streak,
  }));

  // Batch standings across all visible solvers who set their PSUT batch.
  const batchAgg = new Map<number, HiitBatchStanding>();
  for (const r of allRanked) {
    if (r.batch == null) continue;
    const cur = batchAgg.get(r.batch) ?? { batch: r.batch, members: 0, onTime: 0, total: 0 };
    cur.members++;
    cur.onTime += r.onTime;
    cur.total += r.total;
    batchAgg.set(r.batch, cur);
  }
  const batchLeaderboard = [...batchAgg.values()].sort(
    (a, b) => b.onTime - a.onTime || b.total - a.total || b.members - a.members || b.batch - a.batch,
  );

  // Earliest solvers on the latest unlocked day (for "Solved today" strip & "Today's First Solvers" tab).
  // Post-unlock solves sort before pre-existing CF solves so historic solves never steal "First Blood".
  const latestUnlockedDay = unlockedDays.at(-1) ?? null;
  const latestUnlockMs = latestUnlockedDay
    ? hiitDayUnlockAt(latestUnlockedDay.day, edition.unlockTime, latestUnlockedDay.unlockAtOverride).getTime()
    : 0;
  const todaySolvers: HiitTodaySolver[] = [];
  if (latestUnlockedDay) {
    for (const [uid, u] of userSolves.entries()) {
      const info = u.days.get(latestUnlockedDay.id);
      if (!info) continue;
      todaySolvers.push({
        userId: uid,
        handle: u.handle,
        rating: u.rating,
        batch: u.batch,
        onTime: info.onTime,
        preSolved: info.at < latestUnlockMs,
        solvedAtIso: new Date(info.at).toISOString(),
      });
    }
    todaySolvers.sort((a, b) => Number(a.preSolved) - Number(b.preSolved) || a.solvedAtIso.localeCompare(b.solvedAtIso));
  }

  const totalSolvesAll = [...solversPerDay.values()].reduce((s, c) => s + c.total, 0);
  const totalOnTimeAll = [...solversPerDay.values()].reduce((s, c) => s + c.onTime, 0);
  const participantUnion = new Set<string>(userSolves.keys());
  for (const r of enrolledRows) participantUnion.add(r.userId);
  const enrolledCount = participantUnion.size;

  const mySolvedNums = days.filter((d) => d.unlocked && (d.mine.state === "on_time" || d.mine.state === "upsolved")).map((d) => d.dayNumber);
  const myOnTime = days.filter((d) => d.unlocked && d.mine.state === "on_time").length;
  const joined = Boolean(myParticipantRow.length > 0 || mySolvedNums.length > 0);

  return {
    today,
    totalSlots: Math.max(totalSlots, rawDays.length),
    days,
    unlockedCount: unlockedDays.length,
    leaderboard,
    batchLeaderboard,
    todaySolvers: todaySolvers.slice(0, 30),
    todaySolversTotal: todaySolvers.length,
    latestUnlockedDayNumber: latestUnlockedDay?.dayNumber ?? 0,
    joined,
    invitedByHandle,
    communityInsights: {
      participants: enrolledCount,
      totalSolves: totalSolvesAll,
      onTimePct: totalSolvesAll > 0 ? Math.round((totalOnTimeAll / totalSolvesAll) * 100) : 0,
      todaySolvers: todaySolvers.length,
      unlockedDays: unlockedDays.length,
    },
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

const cachedPublicMemberHandles = cached(
  async (): Promise<Array<{ handle: string; name: null }>> => {
    const rows = await db
      .select({ handle: users.cfHandle })
      .from(users)
      .where(visibleMember)
      .orderBy(asc(users.cfHandleLower))
      .limit(500);
    return rows.flatMap((r) => (r.handle ? [{ handle: r.handle, name: null }] : []));
  },
  ["arena:hiit-member-handles"],
  { revalidate: 120, tags: ["hiit"] },
);

/** Non-PII public handle suggestions for Co-Leads & Invite Friend modal (filters hidden accounts; omits real names unless global manager). */
export async function hiitMemberHandleSuggestions(includeNames = false): Promise<Array<{ handle: string; name: string | null }>> {
  if (!includeNames) return cachedPublicMemberHandles();
  const rows = await db
    .select({ handle: users.cfHandle, name: users.name })
    .from(users)
    .where(visibleMember)
    .orderBy(asc(users.cfHandleLower))
    .limit(500);
  return rows.flatMap((r) => (r.handle ? [{ handle: r.handle, name: r.name }] : []));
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
      // Prefer a live edition they already joined or help run (bypasses audience rules), else the newest one they qualify for.
      // One edition per run keeps the strict 4-call Codeforces cap.
      const [live, bypass] = await Promise.all([activeHiitEditions(), hiitBypassEditionIds(u.id)]);
      edition = live.find((e) => bypass.has(e.id)) ?? live.find((e) => matchesHiitAudience(e.audience, u)) ?? null;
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

export type HiitCatalogDay = {
  id: string;
  editionId: string;
  editionStatus: "draft" | "active" | "finished";
  dayNumber: number;
  day: string;
  unlockTime: string;
  unlockAtOverride: string | null;
  problemKey: string | null;
  groupCode: string | null;
  allowManualCheck: boolean;
};

export const loadNonDraftHiitCatalog = cached(
  async (): Promise<HiitCatalogDay[]> => {
    const rows = await db
      .select({
        id: hiitDays.id,
        editionId: hiitDays.editionId,
        editionStatus: hiitEditions.status,
        dayNumber: hiitDays.dayNumber,
        day: hiitDays.day,
        unlockTime: hiitEditions.unlockTime,
        unlockAtOverride: hiitDays.unlockAtOverride,
        problemKey: hiitDays.problemKey,
        groupCode: hiitDays.groupCode,
        allowManualCheck: hiitDays.allowManualCheck,
      })
      .from(hiitDays)
      .innerJoin(hiitEditions, eq(hiitEditions.id, hiitDays.editionId))
      .where(and(ne(hiitEditions.status, "draft"), isNull(hiitEditions.deletedAt), isNull(hiitDays.deletedAt)));
    return rows.map((r) => ({
      ...r,
      unlockAtOverride: r.unlockAtOverride ? r.unlockAtOverride.toISOString() : null,
    }));
  },
  ["arena:hiit-catalog-non-draft"],
  { revalidate: 60, tags: ["hiit"] },
);

const EMPTY_HIIT_SUMMARY: UserHiitSummary = {
  totalSolved: 0,
  onTimeSolved: 0,
  upsolved: 0,
  bestStreak: 0,
  bestOnTimeStreak: 0,
  editionsSolved: 0,
  editionsFinished: 0,
  streak7Milestones: 0,
};

type HiitSelectExecutor = Pick<typeof db, "select">;

function filterCatalogForWindow(catalog: readonly HiitCatalogDay[], to: Date, now?: Date) {
  const cutoffMs = effectiveHiitWindowUpper(to, now).getTime();
  return catalog.filter((d) => {
    const override = d.unlockAtOverride ? new Date(d.unlockAtOverride) : null;
    return hiitDayUnlockAt(d.day, d.unlockTime, override).getTime() < cutoffMs;
  });
}

/**
 * Single source of truth for a member's HIIT solve stats across all non-draft editions.
 * Combines verified CF `solves` and anti-farming-eligible `hiit_checks`, never double-counting
 * a day. Used by Shop GP/goals, Badges, and Personal Wrapped.
 *
 * When calling inside `db.transaction`, pass a preloaded `catalog` from `loadNonDraftHiitCatalog()`
 * so we never touch a second pool connection while holding the transaction lock.
 */
export async function hiitStatsForUser(
  userId: string,
  opts?: {
    executor?: HiitSelectExecutor;
    catalog?: readonly HiitCatalogDay[];
    cfSolves?: ReadonlyMap<string, Date>;
    from?: Date;
    to?: Date;
    now?: Date;
  },
): Promise<UserHiitSummary> {
  const isTx = Boolean(opts?.executor);
  const executor = opts?.executor ?? db;
  const fullCatalog = opts?.catalog ?? (await loadNonDraftHiitCatalog());
  if (!fullCatalog.length) return EMPTY_HIIT_SUMMARY;

  const activeCatalog = opts?.to ? filterCatalogForWindow(fullCatalog, opts.to, opts.now) : fullCatalog;
  if (!activeCatalog.length) return EMPTY_HIIT_SUMMARY;

  const cfKeys = [...new Set(activeCatalog.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const eligibleCheckDayIds = activeCatalog.filter(isHiitManualCheckEligible).map((d) => d.id);

  const loadCfRows = () => {
    if (opts?.cfSolves || !cfKeys.length) return Promise.resolve([] as Array<{ key: string; at: Date }>);
    const conds = [eq(solves.userId, userId), inArray(solves.problemKey, cfKeys)];
    if (opts?.from) conds.push(gte(solves.solvedAt, opts.from));
    if (opts?.to) conds.push(lt(solves.solvedAt, opts.to));
    return executor.select({ key: solves.problemKey, at: solves.solvedAt }).from(solves).where(and(...conds));
  };

  const loadCheckRows = () => {
    if (!eligibleCheckDayIds.length) return Promise.resolve([] as Array<{ dayId: string; at: Date }>);
    const conds = [eq(hiitChecks.userId, userId), inArray(hiitChecks.hiitDayId, eligibleCheckDayIds)];
    if (opts?.from) conds.push(gte(hiitChecks.checkedAt, opts.from));
    if (opts?.to) conds.push(lt(hiitChecks.checkedAt, opts.to));
    return executor.select({ dayId: hiitChecks.hiitDayId, at: hiitChecks.checkedAt }).from(hiitChecks).where(and(...conds));
  };

  // Run sequentially when sharing a single transaction connection; concurrently on pool `db`.
  let cfRows: Array<{ key: string; at: Date }>;
  let checkRows: Array<{ dayId: string; at: Date }>;
  if (isTx) {
    cfRows = await loadCfRows();
    checkRows = await loadCheckRows();
  } else {
    [cfRows, checkRows] = await Promise.all([loadCfRows(), loadCheckRows()]);
  }

  const cfByKey = new Map<string, Date>();
  if (opts?.cfSolves) {
    for (const k of cfKeys) {
      const at = opts.cfSolves.get(k);
      if (!at) continue;
      if (opts.from && at.getTime() < opts.from.getTime()) continue;
      if (opts.to && at.getTime() >= opts.to.getTime()) continue;
      cfByKey.set(k, at);
    }
  } else {
    for (const r of cfRows) {
      const prev = cfByKey.get(r.key);
      if (!prev || r.at.getTime() < prev.getTime()) cfByKey.set(r.key, r.at);
    }
  }
  const checkByDay = new Map<string, Date>();
  for (const r of checkRows) {
    const prev = checkByDay.get(r.dayId);
    if (!prev || r.at.getTime() < prev.getTime()) checkByDay.set(r.dayId, r.at);
  }

  const solvedAtByDayId = new Map<string, Date>();
  for (const d of activeCatalog) {
    const cfAt = d.problemKey ? cfByKey.get(d.problemKey) : undefined;
    const checkAt = checkByDay.get(d.id);
    if (cfAt && checkAt) {
      solvedAtByDayId.set(d.id, cfAt.getTime() <= checkAt.getTime() ? cfAt : checkAt);
    } else if (cfAt) {
      solvedAtByDayId.set(d.id, cfAt);
    } else if (checkAt) {
      solvedAtByDayId.set(d.id, checkAt);
    }
  }

  return summarizeUserHiitSolves(
    activeCatalog.map((d) => ({
      id: d.id,
      editionId: d.editionId,
      editionStatus: d.editionStatus,
      dayNumber: d.dayNumber,
      day: d.day,
      unlockTime: d.unlockTime,
      unlockAtOverride: d.unlockAtOverride ? new Date(d.unlockAtOverride) : null,
    })),
    solvedAtByDayId,
    { now: opts?.to ? effectiveHiitWindowUpper(opts.to, opts.now) : opts?.now },
  );
}

/** Per-request React-cached HIIT stats so RootLayout, Home, wallet(), and goalProgress() share 1 evaluation. */
export const cachedHiitStatsForUser = cache(async (userId: string): Promise<UserHiitSummary> => hiitStatsForUser(userId));

/**
 * Single batched helper for Club Wrapped (`MOON DODGER` podium & total club HIIT solves)
 * and Admin Growth (`hiitAdoptionSummary`): counts unique HIIT days unlocked before
 * `min(to, now)` solved per user within `[from, to)` (or `< to` when `from` is null),
 * combining verified CF `solves` and eligible `hiit_checks`.
 */
export async function hiitSolveCountsByUser(opts: {
  from: Date | null;
  to: Date;
  now?: Date;
  excludeTestUsers?: boolean;
}): Promise<Array<{ userId: string; c: number }>> {
  const catalog = await loadNonDraftHiitCatalog();
  if (!catalog.length) return [];
  const unlockedCatalog = filterCatalogForWindow(catalog, opts.to, opts.now);
  if (!unlockedCatalog.length) return [];

  const cfKeys = [...new Set(unlockedCatalog.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const eligibleCheckDayIds = unlockedCatalog.filter(isHiitManualCheckEligible).map((d) => d.id);

  const dayIdsByKey = new Map<string, string[]>();
  for (const d of unlockedCatalog) {
    if (!d.problemKey) continue;
    const arr = dayIdsByKey.get(d.problemKey) ?? [];
    arr.push(d.id);
    dayIdsByKey.set(d.problemKey, arr);
  }

  const cfConds = [inArray(solves.problemKey, cfKeys), lt(solves.solvedAt, opts.to)];
  if (opts.from) cfConds.push(gte(solves.solvedAt, opts.from));
  if (opts.excludeTestUsers) cfConds.push(isNull(users.testExpiresAt));

  const checkConds = [inArray(hiitChecks.hiitDayId, eligibleCheckDayIds), lt(hiitChecks.checkedAt, opts.to)];
  if (opts.from) checkConds.push(gte(hiitChecks.checkedAt, opts.from));
  if (opts.excludeTestUsers) checkConds.push(isNull(users.testExpiresAt));

  const [cfRows, checkRows] = await Promise.all([
    cfKeys.length
      ? opts.excludeTestUsers
        ? db
            .select({ userId: solves.userId, key: solves.problemKey })
            .from(solves)
            .innerJoin(users, eq(users.id, solves.userId))
            .where(and(...cfConds))
        : db.select({ userId: solves.userId, key: solves.problemKey }).from(solves).where(and(...cfConds))
      : Promise.resolve([]),
    eligibleCheckDayIds.length
      ? opts.excludeTestUsers
        ? db
            .select({ userId: hiitChecks.userId, dayId: hiitChecks.hiitDayId })
            .from(hiitChecks)
            .innerJoin(users, eq(users.id, hiitChecks.userId))
            .where(and(...checkConds))
        : db.select({ userId: hiitChecks.userId, dayId: hiitChecks.hiitDayId }).from(hiitChecks).where(and(...checkConds))
      : Promise.resolve([]),
  ]);

  const byUser = new Map<string, Set<string>>();
  const mark = (uid: string, dayId: string) => {
    let set = byUser.get(uid);
    if (!set) {
      set = new Set();
      byUser.set(uid, set);
    }
    set.add(dayId);
  };

  for (const r of cfRows) {
    for (const dayId of dayIdsByKey.get(r.key) ?? []) mark(r.userId, dayId);
  }
  for (const r of checkRows) {
    mark(r.userId, r.dayId);
  }

  return [...byUser.entries()].map(([userId, set]) => ({ userId, c: set.size }));
}

/**
 * Unified HIIT adoption summary for Admin Growth (`/admin?section=overview&tab=growth`):
 * counts distinct real (non-test) solvers and total unique (user, HIIT day) solves.
 */
export async function hiitAdoptionSummary(opts: {
  from: Date | null;
  to: Date;
}): Promise<{ active: number; events: number }> {
  const counts = await hiitSolveCountsByUser({ ...opts, now: opts.to, excludeTestUsers: true });
  let events = 0;
  for (const row of counts) events += row.c;
  return { active: counts.length, events };
}
