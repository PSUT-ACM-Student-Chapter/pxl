import "server-only";
import { cache } from "react";
import { and, asc, count, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, ne, or, type SQL, sql, like } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { coachAssignments, coachBlocks, coachHints, coaches, coachGoals, coachRules, coachingRenewals, coachings, coachNotes, coachOffers, coachPool, coachSessions, coachStars, coachSubmissions, coachTopics, contests, db, kv, problems, problemTries, ratingChanges, solves, teamCoaches, teamCoachOffers, teamCoachStars, teamMembers, teams, users } from "@/db";
import type { User } from "./auth";
import { bustTag, cached } from "./cache";
import { resolveUserByHandle } from "./cf-handles";
import { resolveGoalInputMetadata } from "./coach-goals";
import { type GoalInputRaw, validateUnifiedGoalInput } from "./coach-goals-rules";
import type { GoalConfig, GoalKind, SoloItemSource } from "./coach-goals-types";
import { canMutateSoloItem } from "./coaching-access-rules";
import { assignmentState, blockProblem, blockReport, blockState, classifyContestType, type CoachCapacityConfig, type CoachLoad, computeCoachLoads, contestsTaken, decidingProblems, DEFAULT_COACH_CAPACITY_CONFIG, EMPTY_COACH_LOAD, hintState, isLetterRule, letterTargetFor, LIVE, MAX_HINTS, MAX_PROBLEM_LIST, normalizeCoachCapacityConfig, normalizeLetterTargets, parseProblemList, MAX_LINK, parseAssignment, peakBefore, RULE_DEFAULTS, RULE_NAMES, ruleDeadline, ruleResult, type RuleName, type RuleNumbers, weakTopics, wouldCycle } from "./coach-stats";
import { md, SITE } from "./discord";
import { visibleMember } from "./filters";
import { getKv, setKv } from "./kv";
import { notifyUser } from "./notify";
import { hasCapabilityByUserId } from "./policy";
import { addDaysKey, dayKey } from "./scoring";
import { currentSemester } from "./semesters";
import { cleanText } from "./user-text";

// Coaching (see the coaching tables in schema.ts): members coach
// each other in a tree. This module holds every rule and permission check;
// server actions are public endpoints, so each write checks who's asking.

export type Who = Pick<User, "id" | "isAdmin">;
export type Result = { error: string } | { ok: string };

const CAPACITY_CONFIG_KEY = "coaching:capacity-config";
const CAPACITY_CONFIG_TAG = "coaching-capacity-config";

async function readCoachCapacityConfigUncached(): Promise<CoachCapacityConfig> {
  const raw = await getKv(CAPACITY_CONFIG_KEY);
  if (!raw) return DEFAULT_COACH_CAPACITY_CONFIG;
  try {
    return normalizeCoachCapacityConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_COACH_CAPACITY_CONFIG;
  }
}

const loadCoachCapacityConfig = cached(
  readCoachCapacityConfigUncached,
  ["arena:coaching-capacity-config:v1"],
  { revalidate: 300, tags: [CAPACITY_CONFIG_TAG] },
);

/** Admin-configurable coach capacity limits (falls back to defaults when unset). */
export async function getCoachCapacityConfig(): Promise<CoachCapacityConfig> {
  return loadCoachCapacityConfig();
}

/** Persist updated coach capacity limits in `kv` and bust the cache. */
export async function saveCoachCapacityConfig(config: CoachCapacityConfig): Promise<CoachCapacityConfig> {
  const normalized = normalizeCoachCapacityConfig(config);
  await setKv(CAPACITY_CONFIG_KEY, JSON.stringify(normalized));
  bustTag(CAPACITY_CONFIG_TAG);
  return normalized;
}

/** Anyone whose policy grants `coaching.manage` (admins, custom roles, current semester heads). */
export async function isManager(user: Who) {
  return hasCapabilityByUserId(user, "coaching.manage");
}

/** Members without a verified handle, hidden or banned, can't take part. */
export const canTakePart = (u: Pick<User, "cfHandle" | "hidden" | "banned">) => Boolean(u.cfHandle) && !u.hidden && !u.banned;

/** The member's coach row (also while waiting for approval, or after leaving). */
export async function coachRow(userId: string) {
  const [row] = await db.select().from(coaches).where(eq(coaches.userId, userId));
  return row ?? null;
}

export const isActiveCoach = (row: typeof coaches.$inferSelect | null) => Boolean(row?.approvedAt && !row.leftAt);

// ---------------------------------------------------------------------------
// The roster: volunteering, approval, caps, leaving
// ---------------------------------------------------------------------------

/** Volunteer to coach, or update your cap, bio, and 1:1 / team availability. New (and returning) coaches wait for a manager. */
export async function volunteer(
  user: User,
  input: { capacity: number; bio: string; acceptsSolo?: boolean; acceptsTeams?: boolean },
): Promise<Result> {
  if (!canTakePart(user)) return { error: "Link your Codeforces handle (and don't hide your profile) to coach." };
  const [existing, config] = await Promise.all([coachRow(user.id), getCoachCapacityConfig()]);
  const active = existing && !existing.leftAt;
  // Above maxSelfCapacity only if a manager already set it that high.
  const allowedMax = Math.max(config.maxSelfCapacity, active ? existing.capacity : 0);
  if (input.capacity > allowedMax) {
    return { error: `Pick ${allowedMax} or fewer (the head of training can raise it).` };
  }
  const bio = input.bio || null;
  const acceptsSolo = input.acceptsSolo ?? (active ? existing.acceptsSolo : true);
  const acceptsTeams = input.acceptsTeams ?? (active ? existing.acceptsTeams : false);
  if (!acceptsSolo && !acceptsTeams) {
    return { error: "Enable at least one option: 1:1 students or teams." };
  }
  if (active) {
    // Approval is of the member, not the bio: edits go live without a new review.
    // Serialize under `lockCoaching` so disabling solo/team mode atomically withdraws pending offers.
    const now = new Date();
    await db.transaction(async (tx) => {
      await lockCoaching(tx);
      await tx
        .update(coaches)
        .set({ capacity: input.capacity, bio, acceptsSolo, acceptsTeams })
        .where(eq(coaches.userId, user.id));
      if (!acceptsSolo) {
        await tx
          .update(coachOffers)
          .set({ status: "withdrawn", decidedAt: now })
          .where(and(eq(coachOffers.coachId, user.id), eq(coachOffers.status, "pending")));
      }
      if (!acceptsTeams) {
        await tx
          .update(teamCoachOffers)
          .set({ status: "withdrawn", decidedAt: now })
          .where(and(eq(teamCoachOffers.coachId, user.id), eq(teamCoachOffers.status, "pending")));
      }
    });
    return { ok: "Saved." };
  }
  // New, or back after leaving or being removed: approval starts over.
  await db
    .insert(coaches)
    .values({ userId: user.id, capacity: input.capacity, bio, acceptsSolo, acceptsTeams })
    .onConflictDoUpdate({
      target: coaches.userId,
      set: {
        capacity: input.capacity,
        bio,
        acceptsSolo,
        acceptsTeams,
        approvedAt: null,
        approvedBy: null,
        leftAt: null,
        createdAt: new Date(),
      },
    });
  return { ok: "Thanks! The head of training will approve you soon." };
}

/**
 * Stop coaching (yourself, or `by` a manager removing you). Ends only the
 * pairs where you're the coach (trainees go back to the pool), withdraws your
 * open offers and clears the stars on you. Your own coach is unaffected.
 */
export async function stopCoaching(userId: string, by = userId) {
  const ended = await db.transaction(async (tx) => {
    await lockCoaching(tx);
    const now = new Date();
    await tx.update(coaches).set({ leftAt: now }).where(and(eq(coaches.userId, userId), isNull(coaches.leftAt)));
    const ended = await endPairs(tx, and(eq(coachings.coachId, userId), eq(coachings.mode, "paired"))!, by);
    await tx.update(coachOffers).set({ status: "withdrawn", decidedAt: now }).where(and(eq(coachOffers.coachId, userId), eq(coachOffers.status, "pending")));
    await tx.delete(coachStars).where(eq(coachStars.coachId, userId));
    await tx.update(teamCoaches).set({ endedAt: now }).where(and(eq(teamCoaches.coachId, userId), isNull(teamCoaches.endedAt)));
    await tx.update(teamCoachOffers).set({ status: "withdrawn", decidedAt: now }).where(and(eq(teamCoachOffers.coachId, userId), eq(teamCoachOffers.status, "pending")));
    await tx.delete(teamCoachStars).where(eq(teamCoachStars.coachId, userId));
    return ended;
  });
  // A manager removing a coach isn't "the other side" ending the pair, so only a coach leaving tells their trainees.
  if (by === userId) for (const p of ended) await dm(p.traineeId, userId, endedText);
}

/** A manager approves a volunteer who's waiting. */
export async function approveCoach(manager: Who, userId: string) {
  await db
    .update(coaches)
    .set({ approvedAt: new Date(), approvedBy: manager.id })
    .where(and(eq(coaches.userId, userId), isNull(coaches.approvedAt), isNull(coaches.leftAt)));
}

/** A manager sets a coach's cap (1 to configured manager max, checked by the action). */
export async function setCapacity(userId: string, capacity: number) {
  await db.update(coaches).set({ capacity }).where(and(eq(coaches.userId, userId), isNull(coaches.leftAt)));
}

/** Everyone who volunteered and hasn't left: waiting ones and approved ones, by handle. Members hidden or banned since then drop off. */
export async function coachList() {
  return db
    .select({
      id: users.id,
      handle: users.cfHandle,
      name: users.name,
      rating: users.cfRating,
      capacity: coaches.capacity,
      bio: coaches.bio,
      acceptsSolo: coaches.acceptsSolo,
      acceptsTeams: coaches.acceptsTeams,
      approvedAt: coaches.approvedAt,
      createdAt: coaches.createdAt,
    })
    .from(coaches)
    .innerJoin(users, eq(users.id, coaches.userId))
    .where(and(isNull(coaches.leftAt), visibleMember))
    .orderBy(asc(users.cfHandleLower));
}

/** Count of visible coach volunteers currently waiting for approval. */
export async function pendingCoachCount() {
  const [row] = await db
    .select({ n: count() })
    .from(coaches)
    .innerJoin(users, eq(users.id, coaches.userId))
    .where(and(isNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------
// Matching: the pool and stars
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Every write that links two members takes this one lock, so caps and the no-loop rule can't race. */
export const lockCoaching = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('coaching'))`);

/** Claim a "sent once" key in kv; true only for the first caller (an insert that conflicts claims nothing). */
export async function claimOnce(key: string) {
  return (await db.insert(kv).values({ key, value: new Date().toISOString() }).onConflictDoNothing().returning({ key: kv.key })).length > 0;
}

/**
 * DM `to` about something `from` did, if `to` linked Discord.
 * Called after the change is saved; a failed DM never fails it. Only an
 * approved coach, a manager or the cron may cause a DM (coaching v2,
 * phase 0c), so any member can't make the bot message people: a trainee's
 * accept or end only follows a coach's offer or a manager's pairing.
 */
export async function dm(
  to: string | null,
  from: string | null,
  text: (who: string) => string,
  opts: { url?: string; title?: string } = {},
) {
  if (!to) return;
  const rows = await db
    .select({ id: users.id, handle: users.cfHandle, testExpiresAt: users.testExpiresAt, testGroupId: users.testGroupId })
    .from(users)
    .where(inArray(users.id, from ? [to, from] : [to]));
  const targetRow = rows.find((r) => r.id === to);
  const fromRow = rows.find((r) => r.id === from);
  const who = fromRow?.handle;
  const discordText = text(who ? `**${md(who)}**` : "Someone");
  // Unescape Discord markdown backslashes and drop any trailing Arena URL + colon for clean Email / In-App copy.
  const plain = text(who ?? "Someone")
    .replace(/\\([\\*_~`|>#\-[\]])/g, "$1")
    .replace(/[:\s]*https?:\/\/[^\s]+$/i, "")
    .trim();
  const testActor = fromRow?.testExpiresAt ? fromRow : targetRow?.testExpiresAt ? targetRow : null;
  if (testActor) {
    const { recordTestReaction } = await import("./test-accounts");
    await recordTestReaction(testActor, "discord", "discord.sendDm", `Simulated coaching notification to ${targetRow?.handle ?? to}: ${plain || discordText}`, {
      to,
      from,
      title: opts.title ?? "Coaching update",
      body: plain,
    });
    return;
  }
  await notifyUser(to, {
    category: "coaching",
    title: opts.title ?? "Coaching update",
    body: plain || "Open PXL Arena to view your coaching update.",
    url: opts.url ?? "/coach",
    actorId: from,
    discordText,
  });
}

/** Each coached member's active coach (the tree's edges — paired rows only, never self-coach). */
async function coachOfMap(tx: Tx | typeof db = db) {
  const rows = await tx
    .select({ coachId: coachings.coachId, traineeId: coachings.traineeId })
    .from(coachings)
    .where(and(isNull(coachings.endedAt), eq(coachings.mode, "paired"), isNotNull(coachings.coachId), isNotNull(coachings.traineeId)));
  return new Map(rows.map((r) => [r.traineeId!, r.coachId!]));
}

/** An approved coach who hasn't left and is still public (hidden or banned coaches drop out of matching). */
async function activeCoach(tx: Tx | typeof db, userId: string) {
  const [row] = await tx
    .select({ capacity: coaches.capacity, acceptsSolo: coaches.acceptsSolo, acceptsTeams: coaches.acceptsTeams })
    .from(coaches)
    .innerJoin(users, eq(users.id, coaches.userId))
    .where(and(eq(coaches.userId, userId), isNotNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember));
  return row ?? null;
}

/** The member's active human coaching pair as a trainee (their coach), if any. */
export async function myCoach(userId: string) {
  const [row] = await db
    .select({ id: coachings.id, coachId: coachings.coachId, handle: users.cfHandle, rating: users.cfRating, startedAt: coachings.startedAt })
    .from(coachings)
    .leftJoin(users, eq(users.id, coachings.coachId))
    .where(and(eq(coachings.traineeId, userId), eq(coachings.mode, "paired"), isNull(coachings.endedAt)));
  return row ?? null;
}

/** The member's active self-coaching plan (mode = "self"), if any. */
export async function mySelfCoaching(userId: string) {
  const [row] = await db
    .select({ id: coachings.id, startedAt: coachings.startedAt })
    .from(coachings)
    .where(and(eq(coachings.traineeId, userId), eq(coachings.mode, "self"), isNull(coachings.endedAt)));
  return row ?? null;
}

/** Start (or return existing) self-coaching workspace for a member. Works even while waiting in the coaching pool. */
export async function startSelfCoaching(user: User): Promise<Result> {
  if (!canTakePart(user)) return { error: "Link your Codeforces handle (and don't hide your profile) to start self-coaching." };
  return db.transaction(async (tx): Promise<Result> => {
    await lockCoaching(tx);
    const [paired] = await tx
      .select({ id: coachings.id })
      .from(coachings)
      .where(and(eq(coachings.traineeId, user.id), eq(coachings.mode, "paired"), isNull(coachings.endedAt)));
    if (paired) {
      return { ok: "You already have a coach — you can add Self goals and practice items right inside your workspace." };
    }
    await tx
      .insert(coachings)
      .values({ coachId: null, traineeId: user.id, mode: "self" })
      .onConflictDoNothing();
    return { ok: "Self-coaching workspace is ready!" };
  });
}

/** End the member's active self-coaching plan (history stays archived; never touches the coaching pool). */
export async function stopSelfCoaching(user: Who): Promise<Result> {
  const ended = await db
    .update(coachings)
    .set({ endedAt: new Date(), endedBy: user.id })
    .where(and(eq(coachings.traineeId, user.id), eq(coachings.mode, "self"), isNull(coachings.endedAt)))
    .returning({ id: coachings.id });
  return ended.length ? { ok: "Self-coaching paused." } : { error: "You're not in self-coaching mode." };
}

export async function poolEntry(userId: string) {
  const [row] = await db.select().from(coachPool).where(eq(coachPool.userId, userId));
  return row ?? null;
}

/** Join the pool (or change your note). Coaches can join too; members who already have a coach can't. */
export async function joinPool(user: User, note: string): Promise<Result> {
  if (!canTakePart(user)) return { error: "Link your Codeforces handle (and don't hide your profile) to get a coach." };
  if (await myCoach(user.id)) return { error: "You already have a coach." };
  const existing = await poolEntry(user.id);
  await db
    .insert(coachPool)
    .values({ userId: user.id, note: note || null })
    .onConflictDoUpdate({ target: coachPool.userId, set: { note: note || null } });
  return { ok: existing ? "Saved." : "You're in the pool. Star the coaches you'd like!" };
}

/** Leave the pool: your stars go and open offers to you are declined. */
export async function leavePool(userId: string) {
  await db.transaction(async (tx) => {
    await tx.delete(coachPool).where(eq(coachPool.userId, userId));
    await tx.delete(coachStars).where(eq(coachStars.traineeId, userId));
    await tx
      .update(coachOffers)
      .set({ status: "declined", decidedAt: new Date() })
      .where(and(eq(coachOffers.traineeId, userId), eq(coachOffers.status, "pending")));
  });
}

/** The COACH badge on a profile: an approved coach's number of trainees, or null for anyone else. */
export async function coachBadge(userId: string) {
  if (!isActiveCoach(await coachRow(userId))) return null;
  const [row] = await db
    .select({ n: count() })
    .from(coachings)
    .where(and(eq(coachings.coachId, userId), eq(coachings.mode, "paired"), isNull(coachings.endedAt)));
  return row.n;
}

/**
 * Each coach's capacity load: every active (non-archived) team coached by them
 * counts as 1 slot (regardless of team size), and every active 1:1 trainee not
 * in one of their coached teams counts as 1 solo slot.
 */
export async function coachLoads(tx: Tx | typeof db = db, coachIds?: string[]): Promise<Map<string, CoachLoad>> {
  if (coachIds && coachIds.length === 0) return new Map();
  const pairWhere = coachIds
    ? and(isNull(coachings.endedAt), eq(coachings.mode, "paired"), inArray(coachings.coachId, coachIds))
    : and(isNull(coachings.endedAt), eq(coachings.mode, "paired"));
  const teamWhere = coachIds
    ? and(isNull(teamCoaches.endedAt), isNull(teams.archivedAt), inArray(teamCoaches.coachId, coachIds))
    : and(isNull(teamCoaches.endedAt), isNull(teams.archivedAt));

  const [activePairs, activeTeamLinks] = await Promise.all([
    tx.select({ coachId: coachings.coachId, traineeId: coachings.traineeId }).from(coachings).where(pairWhere),
    tx
      .select({ coachId: teamCoaches.coachId, teamId: teamCoaches.teamId, memberUserId: teamMembers.userId })
      .from(teamCoaches)
      .innerJoin(teams, eq(teams.id, teamCoaches.teamId))
      .leftJoin(teamMembers, eq(teamMembers.teamId, teamCoaches.teamId))
      .where(teamWhere),
  ]);
  return computeCoachLoads(activePairs, activeTeamLinks);
}

/** A single coach's team-aware capacity load. */
export async function coachLoad(coachId: string): Promise<CoachLoad> {
  return (await coachLoads(db, [coachId])).get(coachId) ?? EMPTY_COACH_LOAD;
}

/**
 * Approved coaches accepting 1:1 students with a free slot that `userId` could have:
 * not themselves and nobody below them in the tree. `starred` marks the ones they starred.
 */
export async function openCoaches(userId: string) {
  const [rows, coachOf, load, stars] = await Promise.all([
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, capacity: coaches.capacity, bio: coaches.bio })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(isNotNull(coaches.approvedAt), isNull(coaches.leftAt), eq(coaches.acceptsSolo, true), visibleMember))
      .orderBy(asc(users.cfHandleLower)),
    coachOfMap(),
    coachLoads(),
    db.select({ coachId: coachStars.coachId }).from(coachStars).where(eq(coachStars.traineeId, userId)),
  ]);
  const starred = new Set(stars.map((s) => s.coachId));
  return rows
    .map((c) => {
      const l = load.get(c.id) ?? EMPTY_COACH_LOAD;
      return { ...c, handle: c.handle!, trainees: l.total, starred: starred.has(c.id) };
    })
    .filter((c) => c.trainees < c.capacity && !wouldCycle(coachOf, c.id, userId));
}

/** Star a coach you'd like (you must be in the pool; never someone below you in the tree). */
export async function star(userId: string, coachId: string): Promise<Result> {
  // No DM: any member can star (and unstar and star again); the coach sees stars on /coach.
  return db.transaction(async (tx): Promise<Result> => {
    await lockCoaching(tx);
    const [pool] = await tx.select().from(coachPool).where(eq(coachPool.userId, userId));
    if (!pool) return { error: "Join the pool first." };
    const c = await activeCoach(tx, coachId);
    if (!c || !c.acceptsSolo) return { error: "That coach isn't taking 1:1 trainees right now." };
    if (wouldCycle(await coachOfMap(tx), coachId, userId)) return { error: "They can't coach you: you're above them in the coaching tree." };
    await tx.insert(coachStars).values({ traineeId: userId, coachId }).onConflictDoNothing();
    return { ok: "Starred." };
  });
}

export async function unstar(userId: string, coachId: string) {
  await db.delete(coachStars).where(and(eq(coachStars.traineeId, userId), eq(coachStars.coachId, coachId)));
}

const MONTH_MS = 30 * 86400_000;

/**
 * The pool as `coachId` sees it: members who starred them first, then by
 * when they joined. Leaves out the coach and everyone above them (they can't
 * coach those), and members hidden or banned.
 */
export async function poolFor(coachId: string) {
  const [rows, coachOf, stars] = await Promise.all([
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, note: coachPool.note, joinedAt: coachPool.joinedAt })
      .from(coachPool)
      .innerJoin(users, eq(users.id, coachPool.userId))
      .where(visibleMember)
      .orderBy(asc(coachPool.joinedAt)),
    coachOfMap(),
    db.select({ traineeId: coachStars.traineeId }).from(coachStars).where(eq(coachStars.coachId, coachId)),
  ]);
  const members = rows.filter((m) => !wouldCycle(coachOf, coachId, m.id));
  if (!members.length) return [];
  const starredMe = new Set(stars.map((s) => s.traineeId));
  const solved = await db
    .select({ userId: solves.userId, rating: solves.problemRating, tags: solves.tags, help: solves.help, solvedAt: solves.solvedAt })
    .from(solves)
    .where(inArray(solves.userId, members.map((m) => m.id)));
  const solvedByUser = new Map<string, typeof solved>();
  for (const s of solved) {
    const list = solvedByUser.get(s.userId);
    if (list) list.push(s);
    else solvedByUser.set(s.userId, [s]);
  }
  const since = Date.now() - MONTH_MS;
  return members
    .map((m) => {
      const mine = solvedByUser.get(m.id) ?? [];
      return {
        ...m,
        handle: m.handle!,
        starredMe: starredMe.has(m.id),
        recent: mine.filter((s) => s.solvedAt.getTime() >= since).length,
        weak: weakTopics(mine.filter((s) => s.rating !== null).map((s) => ({ ...s, rating: s.rating! }))),
      };
    })
    .sort((a, b) => Number(b.starredMe) - Number(a.starredMe));
}

/**
 * Lightweight pool counts for a coach on non-pool tabs (avoids scanning
 * historical `solves` when only the KPI total and starred-you count are shown).
 */
export async function poolCountsFor(coachId: string) {
  const [rows, coachOf, stars] = await Promise.all([
    db
      .select({ id: users.id })
      .from(coachPool)
      .innerJoin(users, eq(users.id, coachPool.userId))
      .where(visibleMember),
    coachOfMap(),
    db.select({ traineeId: coachStars.traineeId }).from(coachStars).where(eq(coachStars.coachId, coachId)),
  ]);
  const starredSet = new Set(stars.map((s) => s.traineeId));
  let total = 0;
  let starredMe = 0;
  for (const m of rows) {
    if (wouldCycle(coachOf, coachId, m.id)) continue;
    total++;
    if (starredSet.has(m.id)) starredMe++;
  }
  return { total, starredMe };
}

// ---------------------------------------------------------------------------
// Matching: offers and pairs
// ---------------------------------------------------------------------------

/** End the active paired coachings matching `where`, by `by`; their trainees go back to the pool. */
async function endPairs(tx: Tx, where: SQL, by: string | null) {
  const ended = await tx
    .update(coachings)
    .set({ endedAt: new Date(), endedBy: by })
    .where(and(where, eq(coachings.mode, "paired"), isNull(coachings.endedAt)))
    .returning({ coachId: coachings.coachId, traineeId: coachings.traineeId });
  const back = ended.flatMap((p) => (p.traineeId ? [{ userId: p.traineeId }] : []));
  if (back.length) await tx.insert(coachPool).values(back).onConflictDoNothing();
  return ended;
}

const endedText = (who: string) => `${who} ended your coaching on PXL Arena. ${SITE}/coach`;

/**
 * Zero-loss handoff: if `traineeId` has an active self-coaching row, carry over active Self goals,
 * open Self assignments, and logged study sessions into `newPairId`, and archive the self row.
 */
export async function handoffSelfCoachingToPaired(tx: Tx, traineeId: string, newPairId: string, now: Date) {
  const [activeSelf] = await tx
    .select({ id: coachings.id })
    .from(coachings)
    .where(and(eq(coachings.traineeId, traineeId), eq(coachings.mode, "self"), isNull(coachings.endedAt)));

  if (!activeSelf) return;

  await tx
    .update(coachGoals)
    .set({ coachingId: newPairId, blockId: null, source: "self" })
    .where(and(eq(coachGoals.coachingId, activeSelf.id), isNull(coachGoals.deletedAt)));
  await tx
    .update(coachAssignments)
    .set({ coachingId: newPairId, blockId: null, topicId: null, source: "self" })
    .where(and(eq(coachAssignments.coachingId, activeSelf.id), isNull(coachAssignments.removedAt)));
  // Close any running self session so no dangling timer stays open, and move session history so study_time goals keep their progress.
  await tx
    .update(coachSessions)
    .set({ endedAt: now })
    .where(and(eq(coachSessions.coachingId, activeSelf.id), isNull(coachSessions.endedAt)));
  await tx
    .update(coachSessions)
    .set({ coachingId: newPairId })
    .where(eq(coachSessions.coachingId, activeSelf.id));
  await tx
    .update(coachings)
    .set({ endedAt: now, endedBy: traineeId })
    .where(eq(coachings.id, activeSelf.id));
}

/**
 * Start a pair: the trainee leaves the pool, their stars go, other open offers are declined,
 * and any active self-coaching plan's open Self goals, assignments & study sessions carry over cleanly.
 */
async function startPair(tx: Tx, coachId: string, traineeId: string) {
  const now = new Date();
  const [created] = await tx
    .insert(coachings)
    .values({ coachId, traineeId, mode: "paired" })
    .returning({ id: coachings.id });

  if (created) {
    await handoffSelfCoachingToPaired(tx, traineeId, created.id, now);
  }

  await tx.delete(coachPool).where(eq(coachPool.userId, traineeId));
  await tx.delete(coachStars).where(eq(coachStars.traineeId, traineeId));
  await tx
    .update(coachOffers)
    .set({ status: "declined", decidedAt: now })
    .where(and(eq(coachOffers.traineeId, traineeId), eq(coachOffers.status, "pending")));
}

/**
 * Why `coachId` can't take `traineeId` on right now (null if they can). Run
 * under lockCoaching: the coach must be approved and public with a free slot
 * (unless `anyCap`), the trainee free, and no loop.
 */
async function cantPair(tx: Tx, coachId: string, traineeId: string, anyCap = false) {
  const c = await activeCoach(tx, coachId);
  if (!c) return "That coach isn't coaching any more.";
  if (!anyCap && !c.acceptsSolo) return "That coach isn't accepting 1:1 students right now.";
  const coachOf = await coachOfMap(tx);
  if (coachOf.has(traineeId)) return "They already have a coach.";
  if (wouldCycle(coachOf, coachId, traineeId)) return "That would make a loop: the trainee is above the coach in the coaching tree.";
  if (!anyCap && ((await coachLoads(tx, [coachId])).get(coachId)?.total ?? 0) >= c.capacity) return "That coach has no free slot.";
  return null;
}

/** An approved coach offers to coach a member in the pool (one pending offer per pair). */
export async function sendOffer(coach: Who, traineeId: string, message: string): Promise<Result> {
  const r = await db.transaction(async (tx): Promise<Result> => {
    await lockCoaching(tx);
    const [inPool] = await tx.select({ id: users.id }).from(coachPool).innerJoin(users, eq(users.id, coachPool.userId)).where(and(eq(coachPool.userId, traineeId), visibleMember));
    if (!inPool) return { error: "They're not looking for a coach any more." };
    const why = await cantPair(tx, coach.id, traineeId);
    if (why) return { error: why };
    const [sent] = await tx.insert(coachOffers).values({ coachId: coach.id, traineeId, message: message || null }).onConflictDoNothing().returning({ id: coachOffers.id });
    return sent ? { ok: "Offer sent." } : { error: "You already sent them an offer." };
  });
  if ("ok" in r) await dm(traineeId, coach.id, (who) => `${who} offered to coach you on PXL Arena. Accept or decline: ${SITE}/coach`);
  return r;
}

/** A coach takes back an offer that's still open. */
export async function withdrawOffer(coachId: string, offerId: string) {
  await db
    .update(coachOffers)
    .set({ status: "withdrawn", decidedAt: new Date() })
    .where(and(eq(coachOffers.id, offerId), eq(coachOffers.coachId, coachId), eq(coachOffers.status, "pending")));
}

export async function declineOffer(traineeId: string, offerId: string) {
  await db
    .update(coachOffers)
    .set({ status: "declined", decidedAt: new Date() })
    .where(and(eq(coachOffers.id, offerId), eq(coachOffers.traineeId, traineeId), eq(coachOffers.status, "pending")));
}

/**
 * Accept an offer and start the pair. Under the coaching lock it re-checks
 * that the coach is still approved with a free slot, that you have no coach,
 * and that it makes no loop, so two accepts at once can't break any of them.
 */
export async function acceptOffer(traineeId: string, offerId: string): Promise<Result> {
  let coachId: string | null = null;
  const r = await db.transaction(async (tx): Promise<Result> => {
    await lockCoaching(tx);
    const [offer] = await tx
      .select()
      .from(coachOffers)
      .where(and(eq(coachOffers.id, offerId), eq(coachOffers.traineeId, traineeId), eq(coachOffers.status, "pending")));
    if (!offer) return { error: "That offer is no longer open." };
    const why = await cantPair(tx, offer.coachId, traineeId);
    if (why) return { error: why };
    await tx.update(coachOffers).set({ status: "accepted", decidedAt: new Date() }).where(eq(coachOffers.id, offerId));
    await startPair(tx, offer.coachId, traineeId);
    coachId = offer.coachId;
    return { ok: "You have a coach!" };
  });
  await dm(coachId, traineeId, (who) => `${who} accepted your coaching offer on PXL Arena. ${SITE}/coach?tab=coach`);
  return r;
}

/** Open offers to a member, newest first, from active coaches still accepting 1:1 students. */
export async function offersFor(traineeId: string) {
  return db
    .select({ id: coachOffers.id, coachId: coachOffers.coachId, message: coachOffers.message, createdAt: coachOffers.createdAt, handle: users.cfHandle, rating: users.cfRating, bio: coaches.bio })
    .from(coachOffers)
    .innerJoin(users, eq(users.id, coachOffers.coachId))
    .innerJoin(coaches, eq(coaches.userId, coachOffers.coachId))
    .where(
      and(
        eq(coachOffers.traineeId, traineeId),
        eq(coachOffers.status, "pending"),
        isNull(coaches.leftAt),
        isNotNull(coaches.approvedAt),
        eq(coaches.acceptsSolo, true),
        visibleMember,
      ),
    )
    .orderBy(desc(coachOffers.createdAt));
}

/** A coach's open offers (trainee id → offer id). */
export async function sentOffers(coachId: string) {
  const rows = await db.select({ id: coachOffers.id, traineeId: coachOffers.traineeId }).from(coachOffers).where(and(eq(coachOffers.coachId, coachId), eq(coachOffers.status, "pending")));
  return new Map(rows.map((r) => [r.traineeId, r.id]));
}

/** A coach's active 1:1 trainees (paired only). */
export async function myTrainees(coachId: string) {
  return db
    .select({ id: coachings.id, traineeId: coachings.traineeId, handle: users.cfHandle, rating: users.cfRating, startedAt: coachings.startedAt })
    .from(coachings)
    .leftJoin(users, eq(users.id, coachings.traineeId))
    .where(and(eq(coachings.coachId, coachId), eq(coachings.mode, "paired"), isNull(coachings.endedAt)))
    .orderBy(asc(coachings.startedAt));
}

/** For the menus and search: whether they have a coach/self-plan, their trainees' handles, and pending offers/renewals needing attention. */
export const coachingMenu = cache(async function coachingMenu(userId: string) {
  const [coach, selfPlan, trainees] = await Promise.all([myCoach(userId), mySelfCoaching(userId), myTrainees(userId)]);
  const [offers, renewals] = await Promise.all([
    coach ? [] : offersFor(userId),
    coach || trainees.length > 0 ? renewalQuestions(userId) : [],
  ]);
  return {
    hasCoach: Boolean(coach || selfPlan),
    trainees: trainees.flatMap((t) => (t.handle ? [t.handle] : [])),
    pending: offers.length + renewals.length,
  };
});

/** A public member by Codeforces handle (any case, including prior handle aliases). */
async function memberByHandle(tx: Tx, handle: string) {
  const resolved = await resolveUserByHandle(handle, { db: tx });
  if (!resolved || resolved.user.hidden || resolved.user.banned || resolved.user.testExpiresAt) return null;
  return { id: resolved.user.id, handle: resolved.user.cfHandle };
}

/** A manager pairs an approved coach with a member who has no coach. The cap doesn't apply; the no-loop rule does. */
export async function pairDirectly(manager: Who, coachHandle: string, traineeHandle: string): Promise<Result> {
  if (!(await isManager(manager))) return { error: "Only the head of training can pair members." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const [c, t] = await Promise.all([memberByHandle(tx, coachHandle), memberByHandle(tx, traineeHandle)]);
    if (!c || !t) return { error: "No public member with that handle." };
    const why = await cantPair(tx, c.id, t.id, true);
    if (why) return { error: why };
    await startPair(tx, c.id, t.id);
    return { ok: `Paired ${c.handle} with ${t.handle}.` };
  });
}

/**
 * End an active paired coaching: its coach, its trainee or a manager can. The trainee
 * goes back to the pool. `managed` says a manager did it (for the admin log).
 */
export async function endPair(user: Who, pairId: string): Promise<{ error: string } | { ok: string; managed: boolean }> {
  const [pair] = await db
    .select()
    .from(coachings)
    .where(and(eq(coachings.id, pairId), eq(coachings.mode, "paired"), isNull(coachings.endedAt)));
  if (!pair) return { error: "That pair already ended." };
  const inPair = pair.coachId === user.id || pair.traineeId === user.id;
  if (!inPair && !(await isManager(user))) return { error: "That isn't your pair." };
  await db.transaction(async (tx) => {
    await lockCoaching(tx);
    await endPairs(tx, eq(coachings.id, pairId), user.id);
  });
  if (inPair) await dm(pair.coachId === user.id ? pair.traineeId : pair.coachId, user.id, endedText);
  return { ok: "Ended.", managed: !inPair };
}

/** End every active coaching row the member is in (before their account is deleted, so their trainees can find a new coach). */
export async function endPairsOf(userId: string, by: string) {
  await db.transaction(async (tx) => {
    await lockCoaching(tx);
    await endPairs(tx, or(eq(coachings.coachId, userId), eq(coachings.traineeId, userId))!, by);
    await tx
      .update(coachings)
      .set({ endedAt: new Date(), endedBy: by })
      .where(and(eq(coachings.traineeId, userId), eq(coachings.mode, "self"), isNull(coachings.endedAt)));
  });
}

/**
 * Active paired coachings the member is in that started in an earlier semester and that
 * they haven't answered "keep coaching together this semester?" for yet.
 */
export async function renewalQuestions(userId: string) {
  const semester = await currentSemester();
  const other = alias(users, "other");
  return db
    .select({ id: coachings.id, side: sql<"coach" | "trainee">`case when ${coachings.coachId} = ${userId} then 'coach' else 'trainee' end`, handle: other.cfHandle, rating: other.cfRating })
    .from(coachings)
    .leftJoin(other, sql`${other.id} = case when ${coachings.coachId} = ${userId} then ${coachings.traineeId} else ${coachings.coachId} end`)
    .where(
      and(
        eq(coachings.mode, "paired"),
        or(eq(coachings.coachId, userId), eq(coachings.traineeId, userId)),
        isNull(coachings.endedAt),
        sql`${coachings.startedSemesterId} <> ${semester.id}`,
        sql`not exists (select 1 from ${coachingRenewals} r where r.coaching_id = ${coachings.id} and r.semester_id = ${semester.id}
          and r.side = (case when ${coachings.coachId} = ${userId} then 'coach' else 'trainee' end)::coaching_side)`,
      ),
    )
    .orderBy(asc(coachings.startedAt));
}

/** Answer the new-semester question for a pair. END ends it (the trainee goes back to the pool); KEEP just records it. */
export async function answerRenewal(user: Who, pairId: string, answer: "keep" | "end"): Promise<Result> {
  const semester = await currentSemester();
  let other: string | null = null;
  const r = await db.transaction(async (tx): Promise<Result> => {
    await lockCoaching(tx);
    const [pair] = await tx
      .select()
      .from(coachings)
      .where(and(eq(coachings.id, pairId), eq(coachings.mode, "paired"), isNull(coachings.endedAt)));
    if (!pair) return { error: "That pair already ended." };
    const side = pair.coachId === user.id ? "coach" : pair.traineeId === user.id ? "trainee" : null;
    if (!side) return { error: "That isn't your pair." };
    if (pair.startedSemesterId === semester.id) return { error: "That pair started this semester." };
    await tx.insert(coachingRenewals).values({ coachingId: pairId, semesterId: semester.id, side, answer }).onConflictDoNothing();
    if (answer === "end") {
      await endPairs(tx, eq(coachings.id, pairId), user.id);
      other = side === "coach" ? pair.traineeId : pair.coachId;
    }
    return { ok: answer === "end" ? "Ended." : "Kept." };
  });
  await dm(other, user.id, endedText);
  return r;
}

/**
 * From the cron: once per semester, DM both sides of each paired coaching from an
 * earlier semester that the KEEP/END question is waiting on /coach.
 */
export async function renewalDms() {
  const semester = await currentSemester();
  const pairs = await db
    .select({ id: coachings.id, coachId: coachings.coachId, traineeId: coachings.traineeId })
    .from(coachings)
    .where(and(eq(coachings.mode, "paired"), isNull(coachings.endedAt), sql`${coachings.startedSemesterId} <> ${semester.id}`));
  const text = (who: string) => `New semester: keep coaching together with ${who}? Answer KEEP or END on ${SITE}/coach`;
  for (const p of pairs) {
    // Claimed before sending, so a DM is never repeated.
    if (!(await claimOnce(`coaching:renewal-dm:${p.id}:${semester.id}`))) continue;
    await dm(p.coachId, p.traineeId, text);
    await dm(p.traineeId, p.coachId, text);
  }
}

/**
 * From the cron: once per block, DM both sides of an active pair that a block
 * ended and its report is on the tracker. Only blocks that ended in the last
 * week, so a cron that was down doesn't send old news.
 */
export async function blockDms() {
  const today = dayKey(new Date());
  const ended = await db
    .select({ id: coachBlocks.id, name: coachBlocks.name, coachId: coachings.coachId, traineeId: coachings.traineeId, mode: coachings.mode })
    .from(coachBlocks)
    .innerJoin(coachings, eq(coachings.id, coachBlocks.coachingId))
    .where(and(isNull(coachings.endedAt), sql`${coachBlocks.endsOn} < ${today}`, sql`${coachBlocks.endsOn} >= ${addDaysKey(today, -7)}`));
  for (const b of ended) {
    if (!(await claimOnce(`coaching:block-dm:${b.id}`))) continue;
    if (b.mode === "self") {
      await dm(b.traineeId, null, () => `Your self-coaching block "${md(cleanText(b.name))}" is over. Check your report on PXL Arena: ${SITE}/coach`);
      continue;
    }
    const text = (who: string) => `Your training block "${md(cleanText(b.name))}" with ${who} is over. Its report is on PXL Arena: ${SITE}/coach`;
    await dm(b.coachId, b.traineeId, text);
    await dm(b.traineeId, b.coachId, text);
  }
}

/**
 * From the cron: once per block, notify both sides of an active pair when a
 * scheduled training block starts today (Amman time).
 */
export async function blockStartDms() {
  const today = dayKey(new Date());
  const started = await db
    .select({ id: coachBlocks.id, name: coachBlocks.name, endsOn: coachBlocks.endsOn, coachId: coachings.coachId, traineeId: coachings.traineeId, mode: coachings.mode })
    .from(coachBlocks)
    .innerJoin(coachings, eq(coachings.id, coachBlocks.coachingId))
    .where(and(isNull(coachings.endedAt), eq(coachBlocks.startsOn, today)));
  for (const b of started) {
    if (!(await claimOnce(`coaching:block-start:${b.id}`))) continue;
    if (b.mode === "self") {
      await dm(
        b.traineeId,
        null,
        () => `Your self-coaching block "${md(cleanText(b.name))}" started today (runs through ${b.endsOn}). Open your plan: ${SITE}/coach`,
        { title: `Training block started: ${cleanText(b.name)}` },
      );
      continue;
    }
    const text = (who: string) =>
      `Your training block "${md(cleanText(b.name))}" with ${who} started today (runs through ${b.endsOn}). Open your plan: ${SITE}/coach`;
    await dm(b.traineeId, b.coachId, text, { title: `Training block started: ${cleanText(b.name)}` });
    await dm(b.coachId, b.traineeId, text, { title: `Training block started: ${cleanText(b.name)}` });
  }
}

/**
 * The cron DMs the trainee when a training rule's result for a contest turns
 * FAIL (coaching v2, phase 3): once per pair, rule and contest,
 * naming the contest and what was missing. Never NOT JUDGED or OPEN, and only
 * once the trainee's data was fetched after the deadline: the sync reaches a
 * member every few hours, so a solve made in time may not be stored yet.
 */
export async function ruleDms() {
  const pairs = await db
    .selectDistinct({ id: coachings.id, coachId: coachings.coachId, traineeId: coachings.traineeId, mode: coachings.mode, syncedAt: users.cfSyncedAt })
    .from(coachings)
    .innerJoin(coachRules, eq(coachRules.coachingId, coachings.id))
    .innerJoin(users, eq(users.id, coachings.traineeId))
    .where(and(isNull(coachings.endedAt), isNotNull(coachRules.onSince), isNotNull(coachings.traineeId)));
  const now = new Date();
  for (const p of pairs) {
    for (const r of await ruleResults(p.id, p.traineeId!, now)) {
      for (const c of r.contests) {
        if (c.result !== "fail" || !p.syncedAt || p.syncedAt <= c.deadline || !(await claimOnce(`coaching:rule-dm:${p.id}:${r.rule}:${c.contestId}`))) continue;
        const name = r.rule === "stretch" ? "Stretch" : "Bare minimum";
        const solved = c.problems.filter((x) => x.inTime).length;
        const missing =
          r.rule === "stretch"
            ? c.targetLetter
              ? `${r.count} problem${r.count === 1 ? "" : "s"} at ${c.targetLetter}+ within ${r.days} days (you solved ${solved})`
              : `${r.count} problem${r.count === 1 ? "" : "s"} rated ${c.bar}+ within ${r.days} days (you solved ${solved})`
            : c.targetLetter
              ? `not solved up to ${c.targetLetter} within ${r.days} days: ${c.problems.filter((x) => !x.inTime).map((x) => x.key.replace("-", "")).join(", ")}`
              : `not solved within ${r.days} days: ${c.problems.filter((x) => x.rating !== null && !x.inTime).map((x) => `${x.key.replace("-", "")} (${x.rating})`).join(", ")}`;
        if (p.mode === "self") {
          await dm(p.traineeId, null, () => `Self-coaching rule missed (${name}) in ${md(c.name)}: ${missing}. Open your plan: ${SITE}/coach`);
        } else {
          await dm(p.traineeId, p.coachId, (who) => `Training rule missed (${name}, set by ${who}) in ${md(c.name)}: ${missing}. Nothing is locked; talk it over with your coach: ${SITE}/coach`);
        }
      }
    }
  }
}

/** Every active paired coaching with both handles (null once deleted), for the tree on the panel. */
export async function coachingTree() {
  const coach = alias(users, "coach");
  const trainee = alias(users, "trainee");
  return db
    .select({ id: coachings.id, coachId: coachings.coachId, traineeId: coachings.traineeId, coachHandle: coach.cfHandle, coachRating: coach.cfRating, traineeHandle: trainee.cfHandle, traineeRating: trainee.cfRating, startedAt: coachings.startedAt })
    .from(coachings)
    .leftJoin(coach, eq(coach.id, coachings.coachId))
    .leftJoin(trainee, eq(trainee.id, coachings.traineeId))
    .where(and(eq(coachings.mode, "paired"), isNull(coachings.endedAt)))
    .orderBy(asc(coach.cfHandleLower), asc(trainee.cfHandleLower));
}

// ---------------------------------------------------------------------------
// The pair's workspace (/coach/[handle])
// ---------------------------------------------------------------------------

type Pair = typeof coachings.$inferSelect;

/**
 * Who `viewer` is to `traineeId`'s coaching, and the pairs they may see
 * (newest first). Supports:
 * - `"coach"`: active human coach
 * - `"self_coach"`: the student operating their active self-coaching workspace (no human coach)
 * - `"self"`: the student viewing their paired coaching workspace (can also add Self goals/items!)
 * - `"manager"`: coaching manager viewing paired history
 * - `"past"`: past human coach viewing only their past paired rows
 */
export async function coachingAccess(viewer: Who, traineeId: string) {
  const allRows = await db
    .select({ ...getTableColumns(coachings), coachHandle: users.cfHandle, coachRating: users.cfRating })
    .from(coachings)
    .leftJoin(users, eq(users.id, coachings.coachId))
    .where(eq(coachings.traineeId, traineeId))
    .orderBy(desc(coachings.startedAt));

  const pairedRows = allRows.filter((p) => p.mode === "paired");
  const activePaired = pairedRows.find((p) => !p.endedAt) ?? null;
  const activeSelf = allRows.find((p) => p.mode === "self" && !p.endedAt) ?? null;

  if (viewer.id === traineeId) {
    if (activePaired) {
      return { role: "self" as const, current: activePaired, pairs: pairedRows, isSelfCoached: false };
    }
    if (activeSelf) {
      return { role: "self_coach" as const, current: activeSelf, pairs: allRows, isSelfCoached: true };
    }
    return { role: "self" as const, current: null, pairs: allRows, isSelfCoached: false };
  }

  if (activePaired?.coachId === viewer.id) {
    return { role: "coach" as const, current: activePaired, pairs: pairedRows, isSelfCoached: false };
  }
  if (await isManager(viewer)) {
    return { role: "manager" as const, current: activePaired, pairs: pairedRows, isSelfCoached: false };
  }
  if (pairedRows.some((p) => p.coachId === viewer.id)) {
    return {
      role: "past" as const,
      current: null,
      pairs: pairedRows.filter((p) => p.coachId === viewer.id),
      isSelfCoached: false,
    };
  }
  return null;
}

/**
 * How old `traineeId`'s Codeforces data must be before `viewer` can refresh
 * it: a minute for the trainee and their current coach (CHECK NOW on the
 * tracker), the profile's 5 minutes for anyone else.
 */
export async function refreshAge(viewer: Who | null, traineeId: string) {
  const role = viewer && (await coachingAccess(viewer, traineeId))?.role;
  return role === "self" || role === "self_coach" || role === "coach" ? 60_000 : 5 * 60_000;
}

/**
 * The coaching workspace row if `user` can edit the full plan: either its active
 * human coach (`mode === "paired"`) OR the student themselves in self-coach mode (`mode === "self"`).
 */
export async function pairOfCoach(user: Who, pairId: string): Promise<Pair | null> {
  const [pair] = await db.select().from(coachings).where(eq(coachings.id, pairId));
  if (!pair || pair.endedAt) return null;
  if (pair.mode === "paired" && pair.coachId === user.id) return pair;
  if (pair.mode === "self" && pair.traineeId === user.id) return pair;
  return null;
}

/** Strictly the active human coach of a paired coaching (excludes self-coach; used for private notes, feedback, and hints). */
export async function strictPairOfCoach(user: Who, pairId: string): Promise<Pair | null> {
  const [pair] = await db.select().from(coachings).where(eq(coachings.id, pairId));
  return pair && !pair.endedAt && pair.mode === "paired" && pair.coachId === user.id ? pair : null;
}

/** Active paired row where `user` is the trainee (for adding/managing personal Self goals & items alongside a coach). */
async function pairOfTrainee(user: Who, pairId: string): Promise<Pair | null> {
  const [pair] = await db.select().from(coachings).where(eq(coachings.id, pairId));
  return pair && !pair.endedAt && pair.mode === "paired" && pair.traineeId === user.id ? pair : null;
}

// ---------------------------------------------------------------------------
// Training blocks (coaching v2, phase 1)
// ---------------------------------------------------------------------------

/** A pair's training blocks, by start date. */
export async function blocks(pairId: string) {
  return db.select().from(coachBlocks).where(eq(coachBlocks.coachingId, pairId)).orderBy(asc(coachBlocks.startsOn));
}

const MAX_BLOCKS_PER_PAIR = 50;

/**
 * The coach (or self-coach) adds a block, or with `blockId` renames and
 * re-dates one. Overlapping and flexible-length blocks are allowed.
 */
export async function saveBlock(coach: Who, pairId: string, input: { blockId?: string; name: string; startsOn: string; endsOn: string }): Promise<Result> {
  if (!(await pairOfCoach(coach, pairId))) return { error: "You don't have permission to plan blocks here." };
  if (!input.name) return { error: "Name the block." };
  const why = blockProblem({ id: input.blockId, startsOn: input.startsOn, endsOn: input.endsOn });
  if (why) return { error: why };
  const values = { name: input.name, startsOn: input.startsOn, endsOn: input.endsOn };
  if (input.blockId) {
    const updated = await db
      .update(coachBlocks)
      .set(values)
      .where(and(eq(coachBlocks.id, input.blockId), eq(coachBlocks.coachingId, pairId)))
      .returning({ id: coachBlocks.id });
    if (!updated.length) return { error: "That block isn't in this plan." };
    return { ok: "Block saved." };
  }
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const [row] = await tx.select({ n: count() }).from(coachBlocks).where(eq(coachBlocks.coachingId, pairId));
    if (Number(row?.n ?? 0) >= MAX_BLOCKS_PER_PAIR) {
      return { error: `You can have up to ${MAX_BLOCKS_PER_PAIR} blocks per plan. Delete an old block first.` };
    }
    await tx.insert(coachBlocks).values({ coachingId: pairId, ...values });
    return { ok: "Block added." };
  });
}

/**
 * The coach (or self-coach) deletes any block (upcoming, active, or past);
 * its problems, topics and goals stay safely in the plan with no block (`onDelete: set null`).
 */
export async function deleteBlock(coach: Who, blockId: string): Promise<Result> {
  const [b] = await db.select().from(coachBlocks).where(eq(coachBlocks.id, blockId));
  if (!b || !(await pairOfCoach(coach, b.coachingId))) return { error: "You don't have permission to delete this block." };
  await db.delete(coachBlocks).where(eq(coachBlocks.id, blockId));
  return { ok: "Block deleted." };
}

/**
 * Compute a single started block's during-vs-before progress report on demand
 * for any viewer with access to that coaching workspace.
 */
export async function getBlockReport(viewer: Who, pairId: string, blockId: string, now: Date) {
  const [pair] = await db.select().from(coachings).where(eq(coachings.id, pairId));
  if (!pair || !pair.traineeId) return { error: "Training plan not found." } as const;
  const access = await coachingAccess(viewer, pair.traineeId);
  if (!access || access.current?.id !== pair.id) {
    return { error: "You don't have permission to view this block report." } as const;
  }
  const [block] = await db
    .select()
    .from(coachBlocks)
    .where(and(eq(coachBlocks.id, blockId), eq(coachBlocks.coachingId, pair.id)));
  if (!block) return { error: "Block not found." } as const;
  if (blockState(block, dayKey(now)) === "upcoming") {
    return { error: "Reports are available once a block starts." } as const;
  }
  const [set, tracker] = await Promise.all([problemSet(pair.id, pair.traineeId), trackerData(pair.traineeId)]);
  return {
    report: blockReport(block, now, {
      set: set.filter((a) => a.blockId === block.id),
      solves: tracker.list,
      history: tracker.history,
    }),
  } as const;
}

/** Whether `blockId` (if given) is one of the pair's blocks. */
export async function inPair(pairId: string, blockId: string | null | undefined) {
  if (!blockId) return true;
  const [b] = await db.select({ id: coachBlocks.id }).from(coachBlocks).where(and(eq(coachBlocks.id, blockId), eq(coachBlocks.coachingId, pairId)));
  return Boolean(b);
}

/** Whether `topicId` (if given) is an item of the pair's learning plan. */
export async function inPlan(pairId: string, topicId: string | null | undefined) {
  if (!topicId) return true;
  const [t] = await db.select({ id: coachTopics.id }).from(coachTopics).where(and(eq(coachTopics.id, topicId), eq(coachTopics.coachingId, pairId), isNull(coachTopics.deletedAt)));
  return Boolean(t);
}

/** Resolve a topic inside `pairId` and return its `blockId`, or `undefined` if not found. */
async function resolveTopicBlock(pairId: string, topicId: string): Promise<{ blockId: string | null } | undefined> {
  const [t] = await db
    .select({ blockId: coachTopics.blockId })
    .from(coachTopics)
    .where(and(eq(coachTopics.id, topicId), eq(coachTopics.coachingId, pairId), isNull(coachTopics.deletedAt)));
  return t;
}

/**
 * The current coach moves a problem or goal into one of the pair's blocks, or
 * out of any (`blockId` null). Moving an assignment across blocks clears any
 * topic link whose block differs so block/topic alignment stays consistent.
 */
export async function moveToBlock(coach: Who, what: "assignment" | "goal", id: string, blockId: string | null): Promise<Result> {
  const [row] =
    what === "assignment"
      ? await db
          .select({ coachingId: coachAssignments.coachingId, blockId: coachAssignments.blockId, topicId: coachAssignments.topicId })
          .from(coachAssignments)
          .where(and(eq(coachAssignments.id, id), isNull(coachAssignments.removedAt)))
      : await db
          .select({ coachingId: coachGoals.coachingId, blockId: coachGoals.blockId })
          .from(coachGoals)
          .where(and(eq(coachGoals.id, id), isNull(coachGoals.deletedAt)));
  if (!row || !(await pairOfCoach(coach, row.coachingId))) return { error: "Only their current coach can move it." };
  if (!(await inPair(row.coachingId, blockId))) return { error: "That block isn't in this plan." };
  // Its position was for the old list: it joins the new list's never-moved problems, which sort first.
  if (what === "assignment") {
    const clearTopic = "topicId" in row && row.topicId !== null && row.blockId !== blockId;
    await db
      .update(coachAssignments)
      .set({ blockId, position: null, ...(clearTopic ? { topicId: null } : {}) })
      .where(eq(coachAssignments.id, id));
  } else {
    await db.update(coachGoals).set({ blockId }).where(and(eq(coachGoals.id, id), isNull(coachGoals.deletedAt)));
  }
  return { ok: "Moved." };
}

/** When an assignment was done: its solve, or when the trainee marked a plain link done (needs `solves` joined). */
export const doneWhen = sql<Date | null>`coalesce(${solves.solvedAt}, ${coachAssignments.doneAt})`.mapWith(solves.solvedAt);

/**
 * The coach assigns a problem by ID or link, or any other http(s) link. A
 * problem we know gets its name, rating and tags from `problems`; a bare ID
 * must be one. Other Codeforces links (gym, group, or not in the problemset
 * yet) keep their problem key, so a solve still ticks them off (a group
 * problem also keeps its group code, for its link). The trainee marks the
 * rest done themselves (`markLink`).
 *
 * When a `topicId` is provided, the assignment automatically inherits that
 * topic's `blockId` so PLAN, NEXT, and block reports always agree.
 */
export async function assign(
  actor: Who,
  pairId: string,
  input: { problem: string; name: string; note: string; dueAt: Date | null; blockId?: string | null; topicId?: string | null },
): Promise<Result> {
  const coachPair = await pairOfCoach(actor, pairId);
  const traineePair = coachPair ? null : await pairOfTrainee(actor, pairId);
  const pair = coachPair ?? traineePair;
  if (!pair) return { error: "Only the coach (or trainee for self items) can add problems." };
  const isSelfItem = pair.mode === "self" || Boolean(traineePair);
  let blockId = traineePair ? null : (input.blockId ?? null);
  const topicId = traineePair ? null : (input.topicId ?? null);
  if (topicId) {
    const topicRow = await resolveTopicBlock(pairId, topicId);
    if (!topicRow) return { error: "That topic isn't in this learning plan." };
    blockId = topicRow.blockId;
  } else if (!(await inPair(pairId, blockId))) {
    return { error: "That block isn't in this plan." };
  }
  const p = await problemFor(pairId, input);
  if (p.error !== undefined) return { error: p.error };
  await db.insert(coachAssignments).values({
    coachingId: pairId,
    ...p.row,
    note: input.note || null,
    dueAt: input.dueAt,
    blockId,
    topicId,
    source: isSelfItem ? "self" : "coach",
    createdById: actor.id,
  });
  // Only coach-assigned items on paired coachings notify the trainee (never self-items).
  if (!isSelfItem && pair.coachId && (await claimOnce(`coaching:assigned-dm:${pairId}:${dayKey(new Date())}`)))
    await dm(pair.traineeId, pair.coachId, (who) => `${who} added problems to your coaching set on PXL Arena: ${SITE}/coach`);
  return { ok: `${isSelfItem ? "Added" : "Assigned"} ${p.label}.` };
}

/**
 * What a typed link or ID stores on an assignment, or why it can't be in the
 * pair's set (unreadable, an ID not in the problemset, or already in the set;
 * `except` is the assignment being edited, which doesn't count).
 */
async function problemFor(pairId: string, input: { problem: string; name: string }, except?: string) {
  const p = parseAssignment(input.problem);
  if (!p) return { error: `Paste a Codeforces ID like 1950A, or a link starting with https:// (up to ${MAX_LINK} characters).` };
  const [known] = p.gym ? [] : await db.select().from(problems).where(eq(problems.key, p.key));
  if (p.typedId && !p.gym && !known) return { error: `There's no problem ${p.label} in the problemset.` };
  const [dup] = await db
    .select({ id: coachAssignments.id })
    .from(coachAssignments)
    .where(and(eq(coachAssignments.coachingId, pairId), eq(coachAssignments.problemKey, p.key), isNull(coachAssignments.removedAt), except ? ne(coachAssignments.id, except) : undefined));
  if (dup) return { error: "That problem is already in this set." };
  const customName = cleanText(input.name || p.name || "").slice(0, 200);
  const row = { problemKey: p.key, name: customName || known?.name || p.fallbackName, rating: known?.rating ?? null, tags: known?.tags ?? [], groupCode: p.group };
  return { ...p, row };
}

/**
 * The coach (or self-coach) changes an assigned problem: its link or ID (same
 * checks as `assign`, and not once the trainee opened one of its hints), name,
 * note, due date, and optionally its block/topic (aligning `blockId` to the
 * topic's block whenever a topic is chosen).
 */
export async function editAssignment(
  coach: Who,
  assignmentId: string,
  input: { problem: string; name: string; note: string; dueAt: Date | null; blockId?: string | null; topicId?: string | null },
): Promise<Result> {
  const [a] = await db
    .select({
      coachingId: coachAssignments.coachingId,
      problemKey: coachAssignments.problemKey,
      blockId: coachAssignments.blockId,
      topicId: coachAssignments.topicId,
    })
    .from(coachAssignments)
    .where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt)));
  if (!a || !(await pairOfCoach(coach, a.coachingId))) return { error: "You don't have permission to edit this problem." };
  const p = await problemFor(a.coachingId, input, assignmentId);
  if (p.error !== undefined) return { error: p.error };
  // An opened hint marks this problem's solve "needed help" (progress.ts hintsOpened), so the problem stays.
  const [opened] = p.key === a.problemKey ? [] : await db.select({ id: coachHints.id }).from(coachHints).where(and(eq(coachHints.assignmentId, assignmentId), isNotNull(coachHints.openedAt))).limit(1);
  if (opened) return { error: "They've opened a hint on this problem, so its link can't change." };

  let nextBlockId: string | null | undefined = input.blockId;
  let nextTopicId: string | null | undefined = input.topicId;
  if (nextTopicId !== undefined) {
    if (nextTopicId) {
      const topicRow = await resolveTopicBlock(a.coachingId, nextTopicId);
      if (!topicRow) return { error: "That topic isn't in this learning plan." };
      nextBlockId = topicRow.blockId;
    } else if (nextBlockId !== undefined && !(await inPair(a.coachingId, nextBlockId))) {
      return { error: "That block isn't in this plan." };
    }
  } else if (nextBlockId !== undefined) {
    if (!(await inPair(a.coachingId, nextBlockId))) return { error: "That block isn't in this plan." };
    if (a.topicId !== null && nextBlockId !== a.blockId) nextTopicId = null;
  }

  // A changed link is a new item: the old one's done mark doesn't count for it.
  const doneAt = p.key === a.problemKey ? undefined : null;
  const blockChanged = nextBlockId !== undefined && nextBlockId !== a.blockId;
  await db
    .update(coachAssignments)
    .set({
      ...p.row,
      note: input.note || null,
      dueAt: input.dueAt,
      doneAt,
      ...(nextBlockId !== undefined ? { blockId: nextBlockId } : {}),
      ...(nextTopicId !== undefined ? { topicId: nextTopicId } : {}),
      ...(blockChanged ? { position: null } : {}),
    })
    .where(eq(coachAssignments.id, assignmentId));
  return { ok: `Saved ${p.label}.` };
}

/**
 * The coach (or self-coach / paired trainee for Self items) pastes a list of IDs or links (up to MAX_PROBLEM_LIST).
 */
export async function assignMany(
  actor: Who,
  pairId: string,
  text: string,
  blockId: string | null,
  topicId: string | null = null,
  opts?: { note?: string; dueAt?: Date | null },
): Promise<Result> {
  const canCoach = await pairOfCoach(actor, pairId);
  const canTrainee = canCoach ? null : await pairOfTrainee(actor, pairId);
  if (!canCoach && !canTrainee) return { error: "Only the coach (or trainee for self items) can add problems." };
  let effBlock = canTrainee ? null : blockId;
  const effTopic = canTrainee ? null : topicId;
  if (effTopic) {
    const topicRow = await resolveTopicBlock(pairId, effTopic);
    if (!topicRow) return { error: "That topic isn't in this learning plan." };
    effBlock = topicRow.blockId;
  } else if (!(await inPair(pairId, effBlock))) {
    return { error: "That block isn't in this plan." };
  }
  const list = parseProblemList(text);
  if (!list.length) return { error: "Paste problem links or IDs." };
  if (list.length > MAX_PROBLEM_LIST) return { error: `Paste up to ${MAX_PROBLEM_LIST} at a time.` };
  const sharedNote = opts?.note ?? "";
  const sharedDue = opts?.dueAt ?? null;
  const added: string[] = [];
  const skipped: string[] = [];
  for (const { input, problem } of list) {
    if (!problem) {
      skipped.push(`${input} (not a problem link or ID)`);
      continue;
    }
    const r = await assign(actor, pairId, {
      problem: input,
      name: problem.name ?? "",
      note: sharedNote,
      dueAt: sharedDue,
      blockId: effBlock,
      topicId: effTopic,
    });
    const id = problem.label;
    if ("ok" in r) added.push(id);
    else skipped.push(`${id} (${r.error[0].toLowerCase()}${r.error.slice(1).replace(/\.$/, "")})`);
  }
  const why = skipped.length ? ` Skipped: ${skipped.join("; ")}.` : "";
  return added.length ? { ok: `Added ${added.join(", ")}.${why}` } : { error: `Nothing added.${why}` };
}

/** Coach/self-coach removes any problem; paired trainee can remove only their own `source = "self"` items. */
export async function unassign(actor: Who, assignmentId: string): Promise<Result> {
  const [a] = await db
    .select({ coachingId: coachAssignments.coachingId, source: coachAssignments.source })
    .from(coachAssignments)
    .where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt)));
  if (!a) return { error: "Problem not found." };
  const isCoachOrSelfCoach = Boolean(await pairOfCoach(actor, a.coachingId));
  const isTrainee = !isCoachOrSelfCoach && Boolean(await pairOfTrainee(actor, a.coachingId));
  if (!canMutateSoloItem({ isCoachOrSelfCoach, isTrainee, source: a.source })) {
    return { error: "You can only remove problems you added." };
  }
  await db.update(coachAssignments).set({ removedAt: new Date() }).where(eq(coachAssignments.id, assignmentId));
  return { ok: "Removed." };
}

// The coach's order (moveAssignment), with problems never moved on top, newest first.
const setOrder = [sql`${coachAssignments.position} asc nulls first`, desc(coachAssignments.assignedAt)];

/** A pair's problem set in the coach's order, each with when the trainee solved it (any time, even before it was assigned) or marked its link done. */
export async function problemSet(pairId: string, traineeId: string | null) {
  return db
    .select({
      id: coachAssignments.id,
      problemKey: coachAssignments.problemKey,
      name: coachAssignments.name,
      rating: coachAssignments.rating,
      tags: coachAssignments.tags,
      note: coachAssignments.note,
      dueAt: coachAssignments.dueAt,
      assignedAt: coachAssignments.assignedAt,
      blockId: coachAssignments.blockId,
      topicId: coachAssignments.topicId,
      startedAt: coachAssignments.startedAt,
      groupCode: coachAssignments.groupCode,
      source: coachAssignments.source,
      solvedAt: doneWhen,
      submissionId: solves.submissionId,
    })
    .from(coachAssignments)
    .leftJoin(solves, and(eq(solves.problemKey, coachAssignments.problemKey), traineeId ? eq(solves.userId, traineeId) : sql`false`))
    .where(and(eq(coachAssignments.coachingId, pairId), isNull(coachAssignments.removedAt)))
    .orderBy(...setOrder);
}

/** The current coach moves a problem up (-1) or down (1) the list it's shown in: its block's, or the one outside any block. */
export async function moveAssignment(coach: Who, assignmentId: string, by: -1 | 1): Promise<Result> {
  const [a] = await db.select({ coachingId: coachAssignments.coachingId, blockId: coachAssignments.blockId }).from(coachAssignments).where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt)));
  if (!a || !(await pairOfCoach(coach, a.coachingId))) return { error: "Only their current coach can reorder problems." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const inList = a.blockId ? eq(coachAssignments.blockId, a.blockId) : isNull(coachAssignments.blockId);
    const list = await tx.select({ id: coachAssignments.id }).from(coachAssignments).where(and(eq(coachAssignments.coachingId, a.coachingId), isNull(coachAssignments.removedAt), inList)).orderBy(...setOrder);
    const i = list.findIndex((x) => x.id === assignmentId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return { ok: "Moved." };
    [list[i], list[j]] = [list[j], list[i]];
    // Renumber the whole list, as moveChart does: problems never moved have no position yet.
    for (const [n, x] of list.entries()) await tx.update(coachAssignments).set({ position: n + 1 }).where(eq(coachAssignments.id, x.id));
    return { ok: "Moved." };
  });
}

/** The current coach sets the exact order of problems in one block (or outside any block when `blockId` is null). */
export async function reorderAssignments(coach: Who, pairId: string, blockId: string | null, orderedIds: string[]): Promise<{ ok: boolean; error?: string }> {
  if (!(await pairOfCoach(coach, pairId))) return { ok: false, error: "Only their current coach can reorder problems." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const inList = blockId ? eq(coachAssignments.blockId, blockId) : isNull(coachAssignments.blockId);
    const current = await tx
      .select({ id: coachAssignments.id })
      .from(coachAssignments)
      .where(and(eq(coachAssignments.coachingId, pairId), isNull(coachAssignments.removedAt), inList))
      .orderBy(...setOrder);
    const valid = new Set(current.map((x) => x.id));
    const seen = new Set<string>();
    const next: string[] = [];
    for (const id of orderedIds) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        next.push(id);
      }
    }
    for (const x of current) {
      if (!seen.has(x.id)) next.push(x.id);
    }
    for (const [n, id] of next.entries()) {
      await tx.update(coachAssignments).set({ position: n + 1 }).where(eq(coachAssignments.id, id));
    }
    return { ok: true };
  });
}

/**
 * Problems the trainee tried and never solved (from PROGRESS's wrong-try
 * counts), newest first: problemset ones (not gym) that aren't already in the
 * pair's set, for one-click assigning.
 */
export async function unsolvedTries(traineeId: string, pairId: string) {
  return db
    .select({ key: problems.key, name: problems.name, rating: problems.rating, wrong: problemTries.wrong, firstAt: problemTries.firstAt })
    .from(problemTries)
    .innerJoin(problems, eq(problems.key, problemTries.problemKey))
    .where(
      and(
        eq(problemTries.userId, traineeId),
        sql`${problems.contestId} < 100000`,
        sql`not exists (select 1 from ${solves} s where s.user_id = ${traineeId} and s.problem_key = ${problemTries.problemKey})`,
        sql`not exists (select 1 from ${coachAssignments} a where a.coaching_id = ${pairId} and a.problem_key = ${problemTries.problemKey} and a.removed_at is null)`,
      ),
    )
    .orderBy(desc(problemTries.firstAt))
    .limit(20);
}

// ---------------------------------------------------------------------------
// Hints (coaching v2, phase 6)
// ---------------------------------------------------------------------------

/**
 * The current coach writes an assignment's hints, replacing the ones before,
 * also after START: a hint the trainee opened can't
 * change, nor the waits up to it. Its hint rows are locked, so an OPEN at the
 * same moment waits for this save. Body length and `afterMin` (1–1440) are
 * only checked in actions.ts.
 */
export async function saveHints(coach: Who, assignmentId: string, list: { body: string; afterMin: number }[]): Promise<Result> {
  if (list.length > MAX_HINTS) return { error: `At most ${MAX_HINTS} hints.` };
  return db.transaction(async (tx) => {
    const [a] = await tx
      .select({ id: coachAssignments.id })
      .from(coachAssignments)
      .innerJoin(coachings, eq(coachings.id, coachAssignments.coachingId))
      .where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt), eq(coachings.mode, "paired"), eq(coachings.coachId, coach.id), isNull(coachings.endedAt)))
      .for("update", { of: coachAssignments });
    if (!a) return { error: "Only their current coach can write hints." };
    const before = await tx.select().from(coachHints).where(eq(coachHints.assignmentId, assignmentId)).orderBy(asc(coachHints.position)).for("update");
    // What they opened stays as they read it, and the waits before it decide when it unlocked, so those stay too.
    const lastOpened = before.findLastIndex((h) => h.openedAt);
    for (const [i, h] of before.slice(0, lastOpened + 1).entries()) {
      if (list[i]?.afterMin !== h.afterMin) return { error: `Hint ${i + 1}'s wait can't change: they've opened ${i === lastOpened ? "it" : `hint ${lastOpened + 1}`}.` };
      if (h.openedAt && list[i].body !== h.body) return { error: `Hint ${i + 1} can't change: they've opened it.` };
    }
    // Updated in place, never deleted and re-added, so an opened hint keeps its id and when it was opened.
    for (const [i, h] of list.entries()) {
      if (before[i]) await tx.update(coachHints).set(h).where(eq(coachHints.id, before[i].id));
      else await tx.insert(coachHints).values({ assignmentId, position: i + 1, ...h });
    }
    await tx.delete(coachHints).where(and(eq(coachHints.assignmentId, assignmentId), gt(coachHints.position, list.length)));
    return { ok: list.length ? "Hints saved." : "Hints removed." };
  });
}


/** The trainee starts one of their current assignments (once): its hints start unlocking. */
export async function startAssignment(trainee: Who, assignmentId: string): Promise<Result> {
  const mine = db.select({ id: coachings.id }).from(coachings).where(and(eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)));
  const done = await db
    .update(coachAssignments)
    .set({ startedAt: sql`now()` })
    .where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.startedAt), isNull(coachAssignments.removedAt), inArray(coachAssignments.coachingId, mine)))
    .returning({ id: coachAssignments.id });
  return done.length ? { ok: "Started: the clock is running." } : { error: "Only the trainee can start their own problems, once." };
}

/** The trainee marks one of their current plain links done, or not done. Problems never: only a solve ticks them off. */
export async function markLink(trainee: Who, assignmentId: string, done: boolean): Promise<Result> {
  const mine = db.select({ id: coachings.id }).from(coachings).where(and(eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)));
  const changed = await db
    .update(coachAssignments)
    // A second click keeps the first time.
    .set({ doneAt: done ? sql`coalesce(${coachAssignments.doneAt}, now())` : null })
    .where(and(eq(coachAssignments.id, assignmentId), like(coachAssignments.problemKey, "http%"), isNull(coachAssignments.removedAt), inArray(coachAssignments.coachingId, mine)))
    .returning({ id: coachAssignments.id });
  return changed.length ? { ok: done ? "Marked done." : "Marked not done." } : { error: "Only the trainee can mark their own links." };
}

/**
 * Every hint on these assignments, in order, with its text and when it
 * unlocks by the database clock (hintState): for the coach and managers,
 * never the trainee's page (traineeHints).
 */
export async function hintsFor(assignmentIds: string[]) {
  if (!assignmentIds.length) return [];
  const rows = await db
    .select({ hint: coachHints, startedAt: coachAssignments.startedAt, now: sql<Date>`now()`.mapWith(coachAssignments.startedAt) })
    .from(coachHints)
    .innerJoin(coachAssignments, eq(coachAssignments.id, coachHints.assignmentId))
    .where(inArray(coachHints.assignmentId, assignmentIds))
    .orderBy(asc(coachHints.position));
  return assignmentIds.flatMap((id) => {
    const list = rows.filter((r) => r.hint.assignmentId === id);
    const times = list.length ? hintState(list[0].startedAt, list.map((r) => r.hint), list[0].now) : [];
    return list.map((r, i) => ({ ...r.hint, ...times[i] }));
  });
}

/**
 * The trainee's hints: when each unlocks, and its text only once it's
 * unlocked and they opened it. A locked hint's text never leaves this module.
 */
export async function traineeHints(assignmentIds: string[]) {
  return (await hintsFor(assignmentIds)).map((h) => ({ ...h, body: h.unlocked && h.openedAt ? h.body : null }));
}

/** The trainee opens an unlocked hint on one of their current problems; the first time is kept. */
export async function openHint(trainee: Who, hintId: string): Promise<Result> {
  const [h] = await db
    .select({ assignmentId: coachHints.assignmentId })
    .from(coachHints)
    .innerJoin(coachAssignments, eq(coachAssignments.id, coachHints.assignmentId))
    .innerJoin(coachings, eq(coachings.id, coachAssignments.coachingId))
    .where(and(eq(coachHints.id, hintId), isNull(coachAssignments.removedAt), eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)));
  const hint = h && (await hintsFor([h.assignmentId])).find((x) => x.id === hintId);
  if (!hint?.unlocked) return { error: "That hint isn't unlocked for you yet." };
  await db.update(coachHints).set({ openedAt: sql`coalesce(${coachHints.openedAt}, now())` }).where(eq(coachHints.id, hintId));
  return { ok: "Opened." };
}

/**
 * Set a unified goal (#386) on a coaching workspace.
 * - Coach (paired): creates a `"coach"` goal.
 * - Self-coach (`mode = "self"`) or paired trainee: creates a `"self"` goal.
 */
export async function addGoal(
  actor: Who,
  pairId: string,
  input: GoalInputRaw & { dueAt: Date | null; blockId?: string | null },
): Promise<Result & { title?: string }> {
  const coachPair = await pairOfCoach(actor, pairId);
  const traineePair = coachPair ? null : await pairOfTrainee(actor, pairId);
  const pair = coachPair ?? traineePair;
  if (!pair) return { error: "Only the coach or trainee can set goals here." };
  const isSelf = pair.mode === "self" || Boolean(traineePair);
  const blockId = traineePair ? null : (input.blockId ?? null);
  if (!(await inPair(pairId, blockId))) return { error: "That block isn't in their plan." };

  const resolved = await resolveGoalInputMetadata(input);
  const validated = validateUnifiedGoalInput(resolved);
  if (!validated.ok) return { error: validated.error };

  const { kind, title, target, tleFrom, tleTo, config } = validated.data;
  const source: SoloItemSource = isSelf ? "self" : "coach";
  await db.insert(coachGoals).values({
    coachingId: pairId,
    kind,
    title,
    target,
    tleFrom,
    tleTo,
    config,
    source,
    createdById: actor.id,
    dueAt: input.dueAt,
    blockId,
  });
  return { ok: "Goal set.", title };
}

/** Check whether `actor` may edit/delete `goalId` (coaches/self-coaches can edit any; paired trainees only `source = "self"`). */
async function editableGoalFor(actor: Who, goalId: string) {
  const [g] = await db.select().from(coachGoals).where(and(eq(coachGoals.id, goalId), isNull(coachGoals.deletedAt)));
  if (!g) return null;
  const isCoachOrSelfCoach = Boolean(await pairOfCoach(actor, g.coachingId));
  const isTrainee = !isCoachOrSelfCoach && Boolean(await pairOfTrainee(actor, g.coachingId));
  return canMutateSoloItem({ isCoachOrSelfCoach, isTrainee, source: g.source }) ? g : null;
}

/** Tick (or untick) a custom goal; auto-tracked goals tick themselves. */
export async function tickGoal(actor: Who, goalId: string, done: boolean): Promise<Result> {
  const g = await editableGoalFor(actor, goalId);
  if (!g || g.kind !== "custom") return { error: "Only the goal owner or coach can tick custom goals." };
  await db.update(coachGoals).set({ doneAt: done ? new Date() : null }).where(eq(coachGoals.id, goalId));
  return { ok: done ? "Done!" : "Not done yet." };
}

export async function deleteGoal(actor: Who, goalId: string): Promise<Result> {
  if (!(await editableGoalFor(actor, goalId))) return { error: "You can only delete goals you own." };
  await db.update(coachGoals).set({ deletedAt: new Date() }).where(eq(coachGoals.id, goalId));
  return { ok: "Moved to Trash." };
}

/**
 * A pair's goals, oldest first, including `config`, `source`, and optional legacy ratingThen/solvesSince fields.
 * Pass `{ withLegacyProgress: false }` when evaluating via `evaluateSoloGoalsBatch` to avoid 2N correlated subqueries.
 */
export async function goals(pairId: string, traineeId: string | null, opts?: { withLegacyProgress?: boolean }) {
  const withLegacy = opts?.withLegacyProgress ?? true;
  const who = traineeId ?? sql`null`;
  return db
    .select({
      id: coachGoals.id,
      kind: coachGoals.kind,
      title: coachGoals.title,
      target: coachGoals.target,
      tleFrom: coachGoals.tleFrom,
      tleTo: coachGoals.tleTo,
      config: coachGoals.config,
      source: coachGoals.source,
      dueAt: coachGoals.dueAt,
      createdAt: coachGoals.createdAt,
      doneAt: coachGoals.doneAt,
      blockId: coachGoals.blockId,
      ratingThen: withLegacy
        ? sql<number | null>`(select ${ratingChanges.newRating} from ${ratingChanges} where ${ratingChanges.userId} = ${who} and ${ratingChanges.at} <= ${coachGoals.createdAt} order by ${ratingChanges.at} desc limit 1)`
        : sql<number | null>`null`,
      solvesSince: withLegacy
        ? sql<number>`(select count(*)::int from ${solves} where ${solves.userId} = ${who} and ${solves.solvedAt} >= ${coachGoals.createdAt})`
        : sql<number>`0`,
    })
    .from(coachGoals)
    .where(and(eq(coachGoals.coachingId, pairId), isNull(coachGoals.deletedAt)))
    .orderBy(asc(coachGoals.createdAt));
}

/** The current human coach writes a private note on the pair (the trainee never sees it). */
export async function addNote(coach: Who, pairId: string, body: string): Promise<Result> {
  if (!(await strictPairOfCoach(coach, pairId))) return { error: "Only their current coach can write private notes." };
  await db.insert(coachNotes).values({ coachingId: pairId, authorId: coach.id, body });
  return { ok: "Saved." };
}

export async function deleteNote(coach: Who, noteId: string): Promise<Result> {
  const [n] = await db
    .select({ coachingId: coachNotes.coachingId })
    .from(coachNotes)
    .where(and(eq(coachNotes.id, noteId), isNull(coachNotes.deletedAt)));
  if (!n || !(await strictPairOfCoach(coach, n.coachingId))) return { error: "Only their current coach can delete private notes." };
  await db.update(coachNotes).set({ deletedAt: new Date() }).where(eq(coachNotes.id, noteId));
  return { ok: "Moved to Trash." };
}

/**
 * A pair's private notes, newest first, for someone coachingAccess let in: null for
 * the trainee (`self` or `self_coach` — never loaded for them) and for a pair outside `access.pairs`.
 */
export async function notesFor(access: NonNullable<Awaited<ReturnType<typeof coachingAccess>>>, pairId: string) {
  if (access.role === "self" || access.role === "self_coach" || !access.pairs.some((p) => p.id === pairId)) return null;
  return db
    .select()
    .from(coachNotes)
    .where(and(eq(coachNotes.coachingId, pairId), isNull(coachNotes.deletedAt)))
    .orderBy(desc(coachNotes.createdAt));
}

/** Everything the tracker's numbers come from: every solve (for coach-stats' activity and block reports) and the rating history. */
export async function trackerData(traineeId: string) {
  const [list, history] = await Promise.all([
    db.select({ solvedAt: solves.solvedAt, rating: solves.problemRating, help: solves.help }).from(solves).where(eq(solves.userId, traineeId)),
    db.select().from(ratingChanges).where(eq(ratingChanges.userId, traineeId)).orderBy(asc(ratingChanges.at)),
  ]);
  return { list, history };
}

// ---------------------------------------------------------------------------
// Training rules (coaching v2, phase 3)
// ---------------------------------------------------------------------------

/** Both rules of a pair, with the defaults for one never saved (`onSince` null = off). */
export async function rules(pairId: string) {
  const rows = await db.select().from(coachRules).where(eq(coachRules.coachingId, pairId));
  return RULE_NAMES.map((rule) => {
    const row = rows.find((r) => r.rule === rule);
    const norm = row?.targets ? normalizeLetterTargets(row.targets) : null;
    const targets = norm && Object.keys(norm).length > 0 ? norm : null;
    return {
      rule,
      ...(row ? { count: row.count, offset: row.offset, days: row.days } : { count: RULE_DEFAULTS[rule].count, offset: RULE_DEFAULTS[rule].offset, days: RULE_DEFAULTS[rule].days }),
      targets,
      onSince: row?.onSince ?? null,
    };
  });
}

/**
 * The current coach (or self-coach) switches a rule on or off and sets its numbers or per-division
 * letter targets. Switching on, or changing any setting (including mode), starts
 * counting contests from now, so a contest is only ever judged by the settings it
 * was taken under (never a late FAIL).
 */
export async function saveRule(coach: Who, pairId: string, rule: RuleName, input: RuleNumbers & { on: boolean }): Promise<Result> {
  if (!(await pairOfCoach(coach, pairId))) return { error: "Only their current coach can set rules." };
  const { on, targets: rawTargets, ...numbers } = input;
  const norm = rawTargets ? normalizeLetterTargets(rawTargets) : null;
  const targets = norm && Object.keys(norm).length > 0 ? norm : null;
  const targetsJson = targets ? JSON.stringify(targets) : null;
  const same = sql`${coachRules.count} = ${numbers.count} and ${coachRules.offset} = ${numbers.offset} and ${coachRules.days} = ${numbers.days} and ${coachRules.targets} is not distinct from ${targetsJson}::jsonb`;
  await db
    .insert(coachRules)
    .values({ coachingId: pairId, rule, ...numbers, targets, onSince: on ? sql`now()` : null })
    .onConflictDoUpdate({
      target: [coachRules.coachingId, coachRules.rule],
      set: { ...numbers, targets, onSince: on ? sql`coalesce(case when ${same} then ${coachRules.onSince} end, now())` : null },
    });
  return { ok: on ? "Saved: on." : "Saved: off." };
}

/** Atomically save both Bare Minimum and Stretch contest rules in one transaction. */
export async function saveContestRules(
  coach: Who,
  pairId: string,
  entries: { rule: RuleName; input: RuleNumbers & { on: boolean } }[],
): Promise<Result> {
  if (!(await pairOfCoach(coach, pairId))) return { error: "Only their current coach can set rules." };
  await db.transaction(async (tx) => {
    for (const { rule, input } of entries) {
      const { on, targets: rawTargets, ...numbers } = input;
      const norm = rawTargets ? normalizeLetterTargets(rawTargets) : null;
      const targets = norm && Object.keys(norm).length > 0 ? norm : null;
      const targetsJson = targets ? JSON.stringify(targets) : null;
      const same = sql`${coachRules.count} = ${numbers.count} and ${coachRules.offset} = ${numbers.offset} and ${coachRules.days} = ${numbers.days} and ${coachRules.targets} is not distinct from ${targetsJson}::jsonb`;
      await tx
        .insert(coachRules)
        .values({ coachingId: pairId, rule, ...numbers, targets, onSince: on ? sql`now()` : null })
        .onConflictDoUpdate({
          target: [coachRules.coachingId, coachRules.rule],
          set: { ...numbers, targets, onSince: on ? sql`coalesce(case when ${same} then ${coachRules.onSince} end, now())` : null },
        });
    }
  });
  return { ok: "Contest rules saved." };
}

/**
 * Both rules of a pair with each one's results: for a rule that's on, every
 * live contest since it was switched on (newest first), with its result, bar
 * or target letter, deadline and deciding problems. Computed here from the
 * stored data; nothing is saved.
 */
export async function ruleResults(pairId: string, traineeId: string, now: Date) {
  const list = await rules(pairId);
  const since = list.flatMap((r) => (r.onSince ? [r.onSince] : [])).sort((a, b) => +a - +b)[0];
  if (!since) return list.map((r) => ({ ...r, contests: [] }));
  // Live submissions are made after the contest started, so none older than the earliest rule start matter.
  const subs = await db
    .select({ contestId: coachSubmissions.contestId, problemKey: coachSubmissions.problemKey, participantType: coachSubmissions.participantType })
    .from(coachSubmissions)
    .where(and(eq(coachSubmissions.userId, traineeId), inArray(coachSubmissions.participantType, [...LIVE]), sql`${coachSubmissions.at} >= ${since.toISOString()}::timestamptz`));
  const ids = [...new Set(subs.map((s) => s.contestId))];
  const [contestRows, problemRows, solveRows, history] = ids.length
    ? await Promise.all([
        db.select().from(contests).where(inArray(contests.id, ids)),
        db.select({ key: problems.key, contestId: problems.contestId, rating: problems.rating }).from(problems).where(inArray(problems.contestId, ids)),
        db.select({ problemKey: solves.problemKey, solvedAt: solves.solvedAt }).from(solves).where(and(eq(solves.userId, traineeId), inArray(solves.contestId, ids))),
        db.select({ at: ratingChanges.at, newRating: ratingChanges.newRating }).from(ratingChanges).where(eq(ratingChanges.userId, traineeId)),
      ])
    : [[], [], [], []];
  const names = new Map(contestRows.map((c) => [c.id, c.name]));
  return list.map((r) => {
    if (!r.onSince) return { ...r, contests: [] };
    const byLetter = isLetterRule(r);
    const taken = contestsTaken({ subs, contests: contestRows, problems: problemRows, solves: solveRows }, r.onSince).reverse();
    return {
      ...r,
      contests: taken.flatMap((c) => {
        const name = names.get(c.contestId) ?? `Contest ${c.contestId}`;
        const contestType = classifyContestType(name);
        const targetLetter = byLetter ? letterTargetFor(r, name) : null;
        // In By Letter mode, skip divisions the coach didn't configure.
        if (byLetter && !targetLetter) return [];
        const peak = peakBefore(history, c.startsAt);
        const deadline = ruleDeadline(r, c);
        return [
          {
            contestId: c.contestId,
            name,
            contestType,
            targetLetter,
            endsAt: c.endsAt,
            deadline,
            bar: peak + r.offset,
            result: ruleResult(r, { ...c, name }, peak, now),
            problems: decidingProblems(r, { ...c, name }, peak).map((p) => ({ ...p, inTime: p.solvedAt !== null && p.solvedAt <= deadline })),
          },
        ];
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// The managers' TRAINEES table (coaching v2, phase 4)
// ---------------------------------------------------------------------------

/**
 * One row per active paired coaching with a trainee, for the panel's TRAINEES tab.
 * Self-added items (`source = "self"`) never count toward coach overdue red flags.
 */
export async function traineeTable(now: Date, preloadedTree?: Awaited<ReturnType<typeof coachingTree>>) {
  const pairs = (preloadedTree ?? (await coachingTree())).flatMap((p) => (p.traineeId ? [{ ...p, traineeId: p.traineeId }] : []));
  if (!pairs.length) return [];
  const pairIds = pairs.map((p) => p.id);
  const traineeIds = pairs.map((p) => p.traineeId);
  const [solveRows, assigned, blockRows, ruled] = await Promise.all([
    db
      .select({ userId: solves.userId, last: sql<Date | null>`max(${solves.solvedAt})`.mapWith(solves.solvedAt), recent: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${new Date(now.getTime() - 14 * 86400_000).toISOString()}::timestamptz)`.mapWith(Number) })
      .from(solves)
      .where(inArray(solves.userId, traineeIds))
      .groupBy(solves.userId),
    db
      .select({ pairId: coachAssignments.coachingId, blockId: coachAssignments.blockId, dueAt: coachAssignments.dueAt, source: coachAssignments.source, solvedAt: doneWhen })
      .from(coachAssignments)
      .innerJoin(coachings, eq(coachings.id, coachAssignments.coachingId))
      .leftJoin(solves, and(eq(solves.problemKey, coachAssignments.problemKey), eq(solves.userId, coachings.traineeId)))
      .where(and(inArray(coachAssignments.coachingId, pairIds), isNull(coachAssignments.removedAt))),
    db.select().from(coachBlocks).where(inArray(coachBlocks.coachingId, pairIds)),
    db
      .selectDistinct({ id: coachRules.coachingId, traineeId: coachings.traineeId, syncedAt: users.cfSyncedAt })
      .from(coachRules)
      .innerJoin(coachings, eq(coachings.id, coachRules.coachingId))
      .innerJoin(users, eq(users.id, coachings.traineeId))
      .where(and(inArray(coachRules.coachingId, pairIds), isNotNull(coachRules.onSince))),
  ]);
  const monthAgo = now.getTime() - 30 * 86400_000;
  const fails = new Map(
    await Promise.all(
      ruled.map(async ({ id, traineeId, syncedAt }) => {
        const results = await ruleResults(id, traineeId!, now);
        return [id, results.flatMap((r) => r.contests).filter((c) => c.result === "fail" && c.deadline.getTime() >= monthAgo && syncedAt && syncedAt > c.deadline).length] as const;
      }),
    ),
  );
  const today = dayKey(now);
  const solveByUser = new Map(solveRows.map((r) => [r.userId, r]));
  const assignedByPair = new Map<string, typeof assigned>();
  for (const a of assigned) {
    const list = assignedByPair.get(a.pairId);
    if (list) list.push(a);
    else assignedByPair.set(a.pairId, [a]);
  }
  const activeBlocksByPair = new Map<string, (typeof blockRows)[number][]>();
  for (const b of blockRows) {
    if (blockState(b, today) !== "active") continue;
    const list = activeBlocksByPair.get(b.coachingId);
    if (list) list.push(b);
    else activeBlocksByPair.set(b.coachingId, [b]);
  }
  return pairs.map((p) => {
    const s = solveByUser.get(p.traineeId);
    const mine = assignedByPair.get(p.id) ?? [];
    const activeBlocks = activeBlocksByPair.get(p.id) ?? [];
    const activeIds = new Set(activeBlocks.map((b) => b.id));
    const inBlocks = activeIds.size > 0 ? mine.filter((a) => a.blockId !== null && activeIds.has(a.blockId)) : [];
    return {
      ...p,
      trainee: p.traineeHandle,
      coach: p.coachHandle,
      daysSince: s?.last ? Math.floor((now.getTime() - s.last.getTime()) / 86400_000) : null,
      solves14: s?.recent ?? 0,
      // Only coach-assigned items trigger overdue red flags.
      overdue: mine.filter((a) => a.source === "coach" && assignmentState(a, now) === "overdue").length,
      fails: fails.get(p.id) ?? 0,
      block: activeBlocks.length > 0 ? { done: inBlocks.filter((a) => a.solvedAt).length, total: inBlocks.length, count: activeBlocks.length } : null,
    };
  });
}

export type ActiveBlockSummary = { id: string; name: string; startsOn: string; endsOn: string; done: number; total: number };

export type PairSummary = {
  open: number;
  overdue: number;
  done: number;
  total: number;
  activeBlock: ActiveBlockSummary | null;
  activeBlocks: ActiveBlockSummary[];
  nextDue: { problemKey: string; name: string; dueAt: Date } | null;
};

/**
 * Lightweight batched plan snapshot for a set of active pairs: open/overdue/done
 * assignment counts, active training block progress (supporting overlapping blocks),
 * and next upcoming deadline. Self-added items never inflate coach overdue flags on paired coachings.
 */
export async function pairSummaries(pairIds: string[], now: Date): Promise<Map<string, PairSummary>> {
  const out = new Map<string, PairSummary>();
  if (!pairIds.length) return out;

  const [assigned, blockRows] = await Promise.all([
    db
      .select({
        pairId: coachAssignments.coachingId,
        mode: coachings.mode,
        source: coachAssignments.source,
        problemKey: coachAssignments.problemKey,
        name: coachAssignments.name,
        blockId: coachAssignments.blockId,
        dueAt: coachAssignments.dueAt,
        solvedAt: doneWhen,
      })
      .from(coachAssignments)
      .innerJoin(coachings, eq(coachings.id, coachAssignments.coachingId))
      .leftJoin(solves, and(eq(solves.problemKey, coachAssignments.problemKey), eq(solves.userId, coachings.traineeId)))
      .where(and(inArray(coachAssignments.coachingId, pairIds), isNull(coachAssignments.removedAt))),
    db.select().from(coachBlocks).where(inArray(coachBlocks.coachingId, pairIds)),
  ]);

  const today = dayKey(now);
  const assignedByPair = new Map<string, typeof assigned>();
  for (const a of assigned) {
    const list = assignedByPair.get(a.pairId);
    if (list) list.push(a);
    else assignedByPair.set(a.pairId, [a]);
  }
  const activeBlocksByPair = new Map<string, (typeof blockRows)[number][]>();
  for (const b of blockRows) {
    if (blockState(b, today) !== "active") continue;
    const list = activeBlocksByPair.get(b.coachingId);
    if (list) list.push(b);
    else activeBlocksByPair.set(b.coachingId, [b]);
  }
  for (const list of activeBlocksByPair.values()) {
    list.sort((a, b) => a.endsOn.localeCompare(b.endsOn) || a.startsOn.localeCompare(b.startsOn));
  }

  for (const id of pairIds) {
    const mine = assignedByPair.get(id) ?? [];
    let open = 0;
    let overdue = 0;
    let done = 0;
    let nextDue: { problemKey: string; name: string; dueAt: Date } | null = null;

    for (const a of mine) {
      const st = assignmentState(a, now);
      if (st === "done") done++;
      else if (st === "overdue") {
        // On paired coachings, self-added items count as open rather than triggering coach overdue triage flags.
        if (a.mode === "paired" && a.source === "self") open++;
        else overdue++;
      } else open++;
      if (!a.solvedAt && a.dueAt && a.dueAt > now) {
        if (!nextDue || a.dueAt.getTime() < nextDue.dueAt.getTime()) {
          nextDue = { problemKey: a.problemKey, name: a.name, dueAt: a.dueAt };
        }
      }
    }

    const activeBlocks: ActiveBlockSummary[] = (activeBlocksByPair.get(id) ?? []).map((b) => {
      const inBlock = mine.filter((a) => a.blockId === b.id);
      return {
        id: b.id,
        name: b.name,
        startsOn: b.startsOn,
        endsOn: b.endsOn,
        done: inBlock.filter((a) => a.solvedAt).length,
        total: inBlock.length,
      };
    });

    out.set(id, {
      open,
      overdue,
      done,
      total: mine.length,
      activeBlock: activeBlocks[0] ?? null,
      activeBlocks,
      nextDue,
    });
  }

  return out;
}

/**
 * Every visible student currently in the coaching pool, oldest first, with
 * their pending offers and which coaches sent them (for the manager dashboard).
 */
export async function managerPoolList() {
  const [rows, offers] = await Promise.all([
    db
      .select({
        id: users.id,
        handle: users.cfHandle,
        name: users.name,
        rating: users.cfRating,
        note: coachPool.note,
        joinedAt: coachPool.joinedAt,
      })
      .from(coachPool)
      .innerJoin(users, eq(users.id, coachPool.userId))
      .where(visibleMember)
      .orderBy(asc(coachPool.joinedAt)),
    db
      .select({
        traineeId: coachOffers.traineeId,
        coachHandle: users.cfHandle,
      })
      .from(coachOffers)
      .innerJoin(users, eq(users.id, coachOffers.coachId))
      .where(and(eq(coachOffers.status, "pending"), visibleMember))
      .orderBy(desc(coachOffers.createdAt)),
  ]);
  const byTrainee = new Map<string, string[]>();
  for (const o of offers) {
    if (!o.coachHandle) continue;
    const list = byTrainee.get(o.traineeId) ?? [];
    list.push(o.coachHandle);
    byTrainee.set(o.traineeId, list);
  }
  return rows.map((r) => {
    const pendingCoaches = byTrainee.get(r.id) ?? [];
    return {
      ...r,
      handle: r.handle!,
      pendingOffers: pendingCoaches.length,
      pendingCoaches,
    };
  });
}

