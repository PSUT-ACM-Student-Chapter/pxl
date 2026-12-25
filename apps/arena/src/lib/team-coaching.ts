import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  coaches,
  coachings,
  coachOffers,
  coachPool,
  coachStars,
  db,
  solves,
  teamCoachAssignments,
  teamCoaches,
  teamCoachGoals,
  teamCoachNotes,
  teamCoachOffers,
  teamCoachPool,
  teamCoachStars,
  teamIdeRooms,
  teamMembers,
  teams,
  userRoles,
  users,
} from "@/db";
import type { User } from "./auth";
import { evaluateTeamGoalsBatch, getGoalFormOptions, resolveGoalInputMetadata, type GoalFormOptions } from "./coach-goals";
import { type GoalInputRaw, validateUnifiedGoalInput } from "./coach-goals-rules";
import type { EvaluatedGoalProgress, GoalConfig, GoalKind, TeamGoalRule, TeamItemSource } from "./coach-goals-types";
import { EMPTY_COACH_LOAD, MAX_PROBLEM_LIST, parseProblemList, weakTopics } from "./coach-stats";
import { coachLoads, getCoachCapacityConfig, handoffSelfCoachingToPaired, lockCoaching } from "./coaching";
import { selectMembersForOneOnOneLink } from "./coaching-access-rules";
import { visibleMember } from "./filters";
import { notifyUser } from "./notify";
import { getPolicySnapshot, hasCapabilityByUserId } from "./policy";
import {
  computeTeamAssignmentState,
  validateTeamAssignmentInput,
  validateTeamNoteInput,
  type TeamAssignmentKind,
  type TeamAssignmentState,
  type TeamNoteVisibility,
} from "./team-coaching-rules";
import { isUuid, type TeamVisibility } from "./team-rules";

export type TeamCoachingWho = Pick<User, "id" | "isAdmin">;
export type TeamCoachingResult<T = Record<string, never>> = ({ ok: string } & T) | { error: string };

/**
 * Anyone who is an approved coach opting into teams (`acceptsTeams = true`),
 * OR holds the legacy `team_coaching.coach` capability / Admin.
 */
export async function canCoachTeams(user: TeamCoachingWho | null | undefined): Promise<boolean> {
  if (!user) return false;
  const [hasCap, [coachRow]] = await Promise.all([
    hasCapabilityByUserId(user, "team_coaching.coach"),
    db
      .select({ approvedAt: coaches.approvedAt, leftAt: coaches.leftAt, acceptsTeams: coaches.acceptsTeams })
      .from(coaches)
      .where(eq(coaches.userId, user.id)),
  ]);
  if (coachRow?.approvedAt && !coachRow.leftAt && coachRow.acceptsTeams) return true;
  return hasCap;
}

export async function canManageTeamCoaching(user: TeamCoachingWho | null | undefined): Promise<boolean> {
  if (!user) return false;
  return hasCapabilityByUserId(user, "team_coaching.manage");
}

export async function isActiveCoachOfTeam(teamId: string, userId: string): Promise<boolean> {
  if (!isUuid(teamId) || !isUuid(userId)) return false;
  const [row] = await db
    .select({ id: teamCoaches.id })
    .from(teamCoaches)
    .where(and(eq(teamCoaches.teamId, teamId), eq(teamCoaches.coachId, userId), isNull(teamCoaches.endedAt)));
  return Boolean(row);
}

export interface TeamCoachInfo {
  assignmentId: string;
  coachId: string;
  name: string;
  cfHandle: string | null;
  cfRating: number | null;
  startedAt: Date;
}

export interface CoachedTeamCard {
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  visibility: TeamVisibility;
  maxSize: number;
  archivedAt: Date | null;
  members: { userId: string; name: string; cfHandle: string | null; cfRating: number | null; role: "captain" | "member" }[];
  coaches: TeamCoachInfo[];
  openAssignments: number;
  overdueAssignments: number;
  doneAssignments: number;
  activeRooms: number;
  inPool?: boolean;
  pendingOfferCount?: number;
}

export interface TeamCoachAssignmentItem {
  id: string;
  kind: TeamAssignmentKind;
  source: TeamItemSource;
  title: string;
  problemKey: string | null;
  url: string | null;
  note: string | null;
  dueAt: Date | null;
  doneAt: Date | null;
  createdAt: Date;
  createdByName: string | null;
  solvedBy: { userId: string; name: string; cfHandle: string | null }[];
  state: TeamAssignmentState;
}

export interface TeamCoachGoalItem {
  id: string;
  kind: GoalKind;
  title: string;
  target: number | null;
  config: GoalConfig | null;
  teamRule: TeamGoalRule;
  source: TeamItemSource;
  dueAt: Date | null;
  doneAt: Date | null;
  createdAt: Date;
  progress: EvaluatedGoalProgress;
}

export interface TeamCoachNoteItem {
  id: string;
  visibility: TeamNoteVisibility;
  source: TeamItemSource;
  body: string;
  authorId: string | null;
  authorName: string | null;
  authorHandle: string | null;
  createdAt: Date;
}

export interface TeamPoolCandidate {
  teamId: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  note: string | null;
  joinedAt: Date;
  members: { name: string; cfHandle: string | null; cfRating: number | null }[];
  avgRating: number | null;
  weak: string[];
  starredMe: boolean;
  offerId: string | null;
}

export interface TeamOfferItem {
  id: string;
  coachId: string;
  handle: string | null;
  name: string;
  rating: number | null;
  bio: string | null;
  message: string | null;
  createdAt: Date;
}

export interface OpenTeamCoachItem {
  id: string;
  handle: string;
  name: string;
  rating: number | null;
  capacity: number;
  trainees: number;
  bio: string | null;
  starred: boolean;
}

export interface TeamCoachingWorkspace {
  team: {
    id: string;
    slug: string;
    name: string;
    contestLabel: string | null;
    bio: string | null;
    visibility: TeamVisibility;
    maxSize: number;
    archivedAt: Date | null;
  };
  members: {
    userId: string;
    name: string;
    cfHandle: string | null;
    cfRating: number | null;
    role: "captain" | "member";
    oneOnOneCoachId: string | null;
    oneOnOneCoachName: string | null;
  }[];
  coaches: TeamCoachInfo[];
  ideRooms: {
    id: string;
    roomId: string;
    title: string;
    createdAt: Date;
  }[];
  assignments: TeamCoachAssignmentItem[];
  goals: TeamCoachGoalItem[];
  sharedNotes: TeamCoachNoteItem[];
  privateNotes: TeamCoachNoteItem[];
  viewerRole: "coach" | "manager" | "member";
  isCaptain: boolean;
  /** Coach or manager: can edit/delete coach & team items and read/write private coach notes. */
  canEdit: boolean;
  /** Any team member (or coach/manager): can add/manage `source = "team"` goals, practice items, and shared notes. */
  canEditTeamSelf: boolean;
  canManageSoloCoaching: boolean;
  poolEntry: { note: string | null; joinedAt: Date } | null;
  pendingOffers: TeamOfferItem[];
  openCoaches: OpenTeamCoachItem[];
  goalFormOptions: GoalFormOptions;
}

/** Hydrate a set of teams with members, coaches, assignment counts, IDE rooms, and pool status in bulk. */
async function hydrateCoachedTeams(
  teamRows: {
    id: string;
    slug: string;
    name: string;
    contestLabel: string | null;
    visibility: TeamVisibility;
    maxSize: number;
    archivedAt: Date | null;
  }[],
): Promise<CoachedTeamCard[]> {
  if (teamRows.length === 0) return [];
  const teamIds = teamRows.map((t) => t.id);

  const [memberRows, coachRows, assignRows, roomRows, poolRows, offerRows] = await Promise.all([
    db
      .select({
        teamId: teamMembers.teamId,
        userId: teamMembers.userId,
        role: teamMembers.role,
        name: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(inArray(teamMembers.teamId, teamIds))
      .orderBy(asc(teamMembers.joinedAt)),
    db
      .select({
        assignmentId: teamCoaches.id,
        teamId: teamCoaches.teamId,
        coachId: teamCoaches.coachId,
        startedAt: teamCoaches.startedAt,
        name: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
      })
      .from(teamCoaches)
      .innerJoin(users, eq(users.id, teamCoaches.coachId))
      .where(and(inArray(teamCoaches.teamId, teamIds), isNull(teamCoaches.endedAt)))
      .orderBy(asc(teamCoaches.startedAt)),
    db
      .select({
        teamId: teamCoachAssignments.teamId,
        source: teamCoachAssignments.source,
        problemKey: teamCoachAssignments.problemKey,
        dueAt: teamCoachAssignments.dueAt,
        doneAt: teamCoachAssignments.doneAt,
      })
      .from(teamCoachAssignments)
      .where(and(inArray(teamCoachAssignments.teamId, teamIds), isNull(teamCoachAssignments.removedAt))),
    db
      .select({ teamId: teamIdeRooms.teamId })
      .from(teamIdeRooms)
      .where(and(inArray(teamIdeRooms.teamId, teamIds), isNull(teamIdeRooms.archivedAt))),
    db
      .select({ teamId: teamCoachPool.teamId })
      .from(teamCoachPool)
      .where(inArray(teamCoachPool.teamId, teamIds)),
    db
      .select({ teamId: teamCoachOffers.teamId })
      .from(teamCoachOffers)
      .where(and(inArray(teamCoachOffers.teamId, teamIds), eq(teamCoachOffers.status, "pending"))),
  ]);

  const membersByTeam = new Map<string, CoachedTeamCard["members"]>();
  const allMemberIds = new Set<string>();
  for (const m of memberRows) {
    allMemberIds.add(m.userId);
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push({
      userId: m.userId,
      name: m.name,
      cfHandle: m.cfHandle,
      cfRating: m.cfRating,
      role: m.role,
    });
    membersByTeam.set(m.teamId, list);
  }

  const problemKeys = Array.from(
    new Set(assignRows.map((a) => a.problemKey).filter((k): k is string => Boolean(k))),
  );
  const solvedPairs = new Set<string>();
  if (problemKeys.length > 0 && allMemberIds.size > 0) {
    const solveRows = await db
      .select({ userId: solves.userId, problemKey: solves.problemKey })
      .from(solves)
      .where(
        and(
          inArray(solves.userId, Array.from(allMemberIds)),
          inArray(solves.problemKey, problemKeys),
        ),
      );
    for (const s of solveRows) solvedPairs.add(`${s.userId}:${s.problemKey}`);
  }

  const coachesByTeam = new Map<string, TeamCoachInfo[]>();
  for (const c of coachRows) {
    const list = coachesByTeam.get(c.teamId) ?? [];
    list.push({
      assignmentId: c.assignmentId,
      coachId: c.coachId,
      name: c.name,
      cfHandle: c.cfHandle,
      cfRating: c.cfRating,
      startedAt: c.startedAt,
    });
    coachesByTeam.set(c.teamId, list);
  }

  const roomsByTeam = new Map<string, number>();
  for (const r of roomRows) roomsByTeam.set(r.teamId, (roomsByTeam.get(r.teamId) ?? 0) + 1);

  const inPoolSet = new Set(poolRows.map((p) => p.teamId));
  const pendingOffersByTeam = new Map<string, number>();
  for (const o of offerRows) pendingOffersByTeam.set(o.teamId, (pendingOffersByTeam.get(o.teamId) ?? 0) + 1);

  const nowMs = Date.now();
  const countsByTeam = new Map<string, { open: number; overdue: number; done: number }>();
  for (const a of assignRows) {
    const teamMembersList = membersByTeam.get(a.teamId) ?? [];
    const solvedCount = a.problemKey
      ? teamMembersList.filter((m) => solvedPairs.has(`${m.userId}:${a.problemKey}`)).length
      : 0;
    const state = computeTeamAssignmentState({
      doneAt: a.doneAt,
      dueAt: a.dueAt,
      solvedCount,
      nowMs,
    });
    const hasCoach = (coachesByTeam.get(a.teamId)?.length ?? 0) > 0;
    const bucket = countsByTeam.get(a.teamId) ?? { open: 0, overdue: 0, done: 0 };
    // Team-added self items never inflate coach overdue triage flags on coached teams.
    if (state === "overdue" && hasCoach && a.source === "team") {
      bucket.open += 1;
    } else {
      bucket[state] += 1;
    }
    countsByTeam.set(a.teamId, bucket);
  }

  return teamRows.map((t) => {
    const counts = countsByTeam.get(t.id) ?? { open: 0, overdue: 0, done: 0 };
    return {
      ...t,
      members: membersByTeam.get(t.id) ?? [],
      coaches: coachesByTeam.get(t.id) ?? [],
      openAssignments: counts.open,
      overdueAssignments: counts.overdue,
      doneAssignments: counts.done,
      activeRooms: roomsByTeam.get(t.id) ?? 0,
      inPool: inPoolSet.has(t.id),
      pendingOfferCount: pendingOffersByTeam.get(t.id) ?? 0,
    };
  });
}

/** Active coaches for a single team (used on `/teams/[slug]` header). */
export async function listCoachesForTeam(teamId: string): Promise<TeamCoachInfo[]> {
  if (!isUuid(teamId)) return [];
  const rows = await db
    .select({
      assignmentId: teamCoaches.id,
      coachId: teamCoaches.coachId,
      startedAt: teamCoaches.startedAt,
      name: users.name,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
    })
    .from(teamCoaches)
    .innerJoin(users, eq(users.id, teamCoaches.coachId))
    .where(and(eq(teamCoaches.teamId, teamId), isNull(teamCoaches.endedAt)))
    .orderBy(asc(teamCoaches.startedAt));
  return rows;
}

/** Active (non-archived) teams currently coached by `coachId`. */
export async function listTeamsCoachedByUser(coachId: string): Promise<CoachedTeamCard[]> {
  if (!isUuid(coachId)) return [];
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      visibility: teams.visibility,
      maxSize: teams.maxSize,
      archivedAt: teams.archivedAt,
    })
    .from(teamCoaches)
    .innerJoin(teams, eq(teams.id, teamCoaches.teamId))
    .where(and(eq(teamCoaches.coachId, coachId), isNull(teamCoaches.endedAt), isNull(teams.archivedAt)))
    .orderBy(desc(teams.updatedAt));
  return hydrateCoachedTeams(rows);
}

/** Active teams that `userId` belongs to, hydrated with their assigned coaches, pool status & assignment counts. */
export async function listMyTeamsWithCoaching(userId: string): Promise<CoachedTeamCard[]> {
  if (!isUuid(userId)) return [];
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      visibility: teams.visibility,
      maxSize: teams.maxSize,
      archivedAt: teams.archivedAt,
    })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(and(eq(teamMembers.userId, userId), isNull(teams.archivedAt)))
    .orderBy(desc(teams.updatedAt));
  return hydrateCoachedTeams(rows);
}

/** All active teams for the Team Coaching Manager dashboard. */
export async function listAllTeamsForCoachingManager(limit = 150): Promise<CoachedTeamCard[]> {
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      visibility: teams.visibility,
      maxSize: teams.maxSize,
      archivedAt: teams.archivedAt,
    })
    .from(teams)
    .where(isNull(teams.archivedAt))
    .orderBy(desc(teams.updatedAt))
    .limit(limit);
  return hydrateCoachedTeams(rows);
}

/**
 * Eligible team coaches for manager dropdowns:
 * Any active approved coach (`coaches.approvedAt IS NOT NULL AND leftAt IS NULL`)
 * OR Admins OR role holders with `team_coaching.coach`.
 */
export async function listEligibleTeamCoaches(): Promise<
  { id: string; name: string; cfHandle: string | null; cfRating: number | null; acceptsTeams: boolean }[]
> {
  const snapshot = await getPolicySnapshot();
  const eligibleRoleSlugs = snapshot.roles
    .filter((r) => r.isSuper || r.capabilities.includes("*") || r.capabilities.includes("team_coaching.coach"))
    .map((r) => r.slug);

  const approvedCoachCond = and(isNotNull(coaches.approvedAt), isNull(coaches.leftAt))!;
  const accessCond =
    eligibleRoleSlugs.length > 0
      ? or(approvedCoachCond, eq(users.isAdmin, true), inArray(userRoles.roleSlug, eligibleRoleSlugs))!
      : or(approvedCoachCond, eq(users.isAdmin, true))!;

  const rows = await db
    .selectDistinctOn([users.id], {
      id: users.id,
      name: users.name,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
      acceptsTeams: sql<boolean>`coalesce(${coaches.acceptsTeams}, false)`,
    })
    .from(users)
    .leftJoin(coaches, eq(coaches.userId, users.id))
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.banned, false), isNull(users.testExpiresAt), accessCond))
    .orderBy(users.id, asc(users.name));

  return rows.sort((a, b) => Number(b.acceptsTeams) - Number(a.acceptsTeams) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Team Coaching Pool, Stars & Offers (#509)
// ---------------------------------------------------------------------------

export async function teamPoolEntry(teamId: string) {
  if (!isUuid(teamId)) return null;
  const [row] = await db.select().from(teamCoachPool).where(eq(teamCoachPool.teamId, teamId));
  return row ?? null;
}

/** Open offers waiting for `teamId`, newest first, from active coaches still accepting teams. */
export async function teamOffersFor(teamId: string): Promise<TeamOfferItem[]> {
  if (!isUuid(teamId)) return [];
  return db
    .select({
      id: teamCoachOffers.id,
      coachId: teamCoachOffers.coachId,
      handle: users.cfHandle,
      name: users.name,
      rating: users.cfRating,
      bio: coaches.bio,
      message: teamCoachOffers.message,
      createdAt: teamCoachOffers.createdAt,
    })
    .from(teamCoachOffers)
    .innerJoin(users, eq(users.id, teamCoachOffers.coachId))
    .innerJoin(coaches, eq(coaches.userId, teamCoachOffers.coachId))
    .where(
      and(
        eq(teamCoachOffers.teamId, teamId),
        eq(teamCoachOffers.status, "pending"),
        isNull(coaches.leftAt),
        isNotNull(coaches.approvedAt),
        eq(coaches.acceptsTeams, true),
        visibleMember,
      ),
    )
    .orderBy(desc(teamCoachOffers.createdAt));
}

/** Pending team offers sent by `coachId` (`teamId -> offerId`). */
export async function sentTeamOffers(coachId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: teamCoachOffers.id, teamId: teamCoachOffers.teamId })
    .from(teamCoachOffers)
    .where(and(eq(teamCoachOffers.coachId, coachId), eq(teamCoachOffers.status, "pending")));
  return new Map(rows.map((r) => [r.teamId, r.id]));
}

/** Approved coaches accepting teams with at least 1 free slot (excluding current team members). */
export async function openTeamCoaches(teamId: string): Promise<OpenTeamCoachItem[]> {
  if (!isUuid(teamId)) return [];
  const [rows, load, stars, members] = await Promise.all([
    db
      .select({
        id: users.id,
        handle: users.cfHandle,
        name: users.name,
        rating: users.cfRating,
        capacity: coaches.capacity,
        bio: coaches.bio,
      })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(isNotNull(coaches.approvedAt), isNull(coaches.leftAt), eq(coaches.acceptsTeams, true), visibleMember))
      .orderBy(asc(users.cfHandleLower)),
    coachLoads(),
    db.select({ coachId: teamCoachStars.coachId }).from(teamCoachStars).where(eq(teamCoachStars.teamId, teamId)),
    db.select({ userId: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, teamId)),
  ]);
  const starred = new Set(stars.map((s) => s.coachId));
  const memberIds = new Set(members.map((m) => m.userId));
  return rows
    .filter((c) => !memberIds.has(c.id))
    .map((c) => {
      const l = load.get(c.id) ?? EMPTY_COACH_LOAD;
      return { ...c, handle: c.handle!, trainees: l.total, starred: starred.has(c.id) };
    })
    .filter((c) => c.trainees < c.capacity);
}

/** Teams currently waiting in the Team Coaching Pool, sorted starred-by-this-coach first. */
export async function teamPoolFor(coachId: string): Promise<TeamPoolCandidate[]> {
  const [poolRows, stars, sentMap, myMemberTeams] = await Promise.all([
    db
      .select({
        teamId: teams.id,
        slug: teams.slug,
        name: teams.name,
        contestLabel: teams.contestLabel,
        note: teamCoachPool.note,
        joinedAt: teamCoachPool.joinedAt,
      })
      .from(teamCoachPool)
      .innerJoin(teams, eq(teams.id, teamCoachPool.teamId))
      .where(isNull(teams.archivedAt))
      .orderBy(asc(teamCoachPool.joinedAt)),
    db.select({ teamId: teamCoachStars.teamId }).from(teamCoachStars).where(eq(teamCoachStars.coachId, coachId)),
    sentTeamOffers(coachId),
    db.select({ teamId: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.userId, coachId)),
  ]);

  if (poolRows.length === 0) return [];
  const myTeams = new Set(myMemberTeams.map((m) => m.teamId));
  const candidatePool = poolRows.filter((p) => !myTeams.has(p.teamId));
  if (candidatePool.length === 0) return [];

  const candidateTeamIds = candidatePool.map((p) => p.teamId);
  const activeCoachRows = await db
    .select({ teamId: teamCoaches.teamId })
    .from(teamCoaches)
    .where(and(inArray(teamCoaches.teamId, candidateTeamIds), isNull(teamCoaches.endedAt)));
  const alreadyCoached = new Set(activeCoachRows.map((r) => r.teamId));

  const eligible = candidatePool.filter((p) => !alreadyCoached.has(p.teamId));
  if (eligible.length === 0) return [];

  const eligibleIds = eligible.map((p) => p.teamId);
  // Only expose visible (non-hidden, non-banned, non-deleted) members in the external coaching pool.
  const memberRows = await db
    .select({
      teamId: teamMembers.teamId,
      userId: teamMembers.userId,
      name: users.name,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(and(inArray(teamMembers.teamId, eligibleIds), visibleMember))
    .orderBy(asc(teamMembers.joinedAt));

  const membersByTeam = new Map<string, { userId: string; name: string; cfHandle: string | null; cfRating: number | null }[]>();
  const eligibleMemberIds = new Set<string>();
  for (const m of memberRows) {
    const arr = membersByTeam.get(m.teamId) ?? [];
    arr.push(m);
    membersByTeam.set(m.teamId, arr);
    eligibleMemberIds.add(m.userId);
  }

  const solveRows =
    eligibleMemberIds.size > 0
      ? await db
          .select({
            userId: solves.userId,
            rating: solves.problemRating,
            tags: solves.tags,
            help: solves.help,
            solvedAt: solves.solvedAt,
          })
          .from(solves)
          .where(inArray(solves.userId, Array.from(eligibleMemberIds)))
      : [];

  const solvesByUser = new Map<string, typeof solveRows>();
  for (const s of solveRows) {
    const arr = solvesByUser.get(s.userId) ?? [];
    arr.push(s);
    solvesByUser.set(s.userId, arr);
  }

  const starredSet = new Set(stars.map((s) => s.teamId));

  return eligible
    .map((p) => {
      const ms = membersByTeam.get(p.teamId) ?? [];
      const rated = ms.map((m) => m.cfRating).filter((r): r is number => r !== null);
      const avgRating = rated.length ? Math.round(rated.reduce((a, b) => a + b, 0) / rated.length) : null;
      const combinedSolves = ms.flatMap((m) =>
        (solvesByUser.get(m.userId) ?? [])
          .filter((s) => s.rating !== null)
          .map((s) => ({ ...s, rating: s.rating! })),
      );
      return {
        teamId: p.teamId,
        slug: p.slug,
        name: p.name,
        contestLabel: p.contestLabel,
        note: p.note,
        joinedAt: p.joinedAt,
        members: ms.map(({ name, cfHandle, cfRating }) => ({ name, cfHandle, cfRating })),
        avgRating,
        weak: weakTopics(combinedSolves),
        starredMe: starredSet.has(p.teamId),
        offerId: sentMap.get(p.teamId) ?? null,
      };
    })
    .sort((a, b) => Number(b.starredMe) - Number(a.starredMe) || a.joinedAt.getTime() - b.joinedAt.getTime());
}

/** Lightweight team pool counts for coach KPI strip on non-pool tabs. */
export async function teamPoolCountsFor(coachId: string): Promise<{ total: number; starredMe: number }> {
  const [poolRows, stars, myMemberTeams, activeCoachRows] = await Promise.all([
    db
      .select({ teamId: teams.id })
      .from(teamCoachPool)
      .innerJoin(teams, eq(teams.id, teamCoachPool.teamId))
      .where(isNull(teams.archivedAt)),
    db.select({ teamId: teamCoachStars.teamId }).from(teamCoachStars).where(eq(teamCoachStars.coachId, coachId)),
    db.select({ teamId: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.userId, coachId)),
    db.select({ teamId: teamCoaches.teamId }).from(teamCoaches).where(isNull(teamCoaches.endedAt)),
  ]);
  const myTeams = new Set(myMemberTeams.map((m) => m.teamId));
  const alreadyCoached = new Set(activeCoachRows.map((r) => r.teamId));
  const starredSet = new Set(stars.map((s) => s.teamId));
  let total = 0;
  let starredMe = 0;
  for (const r of poolRows) {
    if (myTeams.has(r.teamId) || alreadyCoached.has(r.teamId)) continue;
    total++;
    if (starredSet.has(r.teamId)) starredMe++;
  }
  return { total, starredMe };
}

/** Manager view of all teams currently waiting in the Team Coaching Pool. */
export async function managerTeamPoolList() {
  const [rows, offers] = await Promise.all([
    db
      .select({
        teamId: teams.id,
        slug: teams.slug,
        name: teams.name,
        contestLabel: teams.contestLabel,
        note: teamCoachPool.note,
        joinedAt: teamCoachPool.joinedAt,
      })
      .from(teamCoachPool)
      .innerJoin(teams, eq(teams.id, teamCoachPool.teamId))
      .where(isNull(teams.archivedAt))
      .orderBy(asc(teamCoachPool.joinedAt)),
    db
      .select({ teamId: teamCoachOffers.teamId, coachHandle: users.cfHandle, coachName: users.name })
      .from(teamCoachOffers)
      .innerJoin(users, eq(users.id, teamCoachOffers.coachId))
      .where(and(eq(teamCoachOffers.status, "pending"), visibleMember))
      .orderBy(desc(teamCoachOffers.createdAt)),
  ]);
  const byTeam = new Map<string, string[]>();
  for (const o of offers) {
    const arr = byTeam.get(o.teamId) ?? [];
    arr.push(o.coachHandle ?? o.coachName);
    byTeam.set(o.teamId, arr);
  }
  return rows.map((r) => {
    const pendingCoaches = byTeam.get(r.teamId) ?? [];
    return {
      ...r,
      pendingOffers: pendingCoaches.length,
      pendingCoaches,
    };
  });
}

async function requireTeamCaptain(
  user: User,
  teamId: string,
): Promise<{ ok: true; slug: string; name: string } | { ok: false; error: string }> {
  if (!isUuid(teamId)) return { ok: false, error: "Team not found." };
  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { ok: false, error: "Team not found." };
  if (team.archivedAt) return { ok: false, error: "This team is archived." };
  const [mem] = await db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id)));
  if (mem?.role !== "captain") return { ok: false, error: "Only the team captain can manage the team coaching pool." };
  return { ok: true, slug: team.slug, name: team.name };
}

/** Captain joins (or updates note in) the Team Coaching Pool. */
export async function joinTeamPool(actor: User, teamId: string, note: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  const cap = await requireTeamCaptain(actor, teamId);
  if (!cap.ok) return { error: cap.error };
  const activeCoaches = await listCoachesForTeam(teamId);
  if (activeCoaches.length > 0) return { error: "This team already has a coach." };
  const cleanNote = note.trim().slice(0, 300) || null;
  const existing = await teamPoolEntry(teamId);
  await db
    .insert(teamCoachPool)
    .values({ teamId, note: cleanNote, joinedById: actor.id })
    .onConflictDoUpdate({ target: teamCoachPool.teamId, set: { note: cleanNote } });
  return { ok: existing ? "Saved pool note." : "Your team is in the coaching pool! Star coaches you'd like.", slug: cap.slug };
}

/** Captain removes their team from the pool (clears stars & declines pending offers). */
export async function leaveTeamPool(actor: User, teamId: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  const cap = await requireTeamCaptain(actor, teamId);
  if (!cap.ok) return { error: cap.error };
  await db.transaction(async (tx) => {
    await tx.delete(teamCoachPool).where(eq(teamCoachPool.teamId, teamId));
    await tx.delete(teamCoachStars).where(eq(teamCoachStars.teamId, teamId));
    await tx
      .update(teamCoachOffers)
      .set({ status: "declined", decidedAt: new Date() })
      .where(and(eq(teamCoachOffers.teamId, teamId), eq(teamCoachOffers.status, "pending")));
  });
  return { ok: "Left the team coaching pool.", slug: cap.slug };
}

/** Captain stars a team-accepting coach. */
export async function starTeamCoach(actor: User, teamId: string, coachId: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  const cap = await requireTeamCaptain(actor, teamId);
  if (!cap.ok) return { error: cap.error };
  if (!isUuid(coachId)) return { error: "Coach not found." };
  const res = await db.transaction(async (tx): Promise<TeamCoachingResult<{ slug?: string }>> => {
    await lockCoaching(tx);
    const [inPool] = await tx.select({ teamId: teamCoachPool.teamId }).from(teamCoachPool).where(eq(teamCoachPool.teamId, teamId));
    if (!inPool) return { error: "Join the team coaching pool first." };
    const [c] = await tx
      .select({ userId: coaches.userId })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(eq(coaches.userId, coachId), isNotNull(coaches.approvedAt), isNull(coaches.leftAt), eq(coaches.acceptsTeams, true), visibleMember));
    if (!c) return { error: "That coach isn't accepting teams right now." };
    const [onTeam] = await tx
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, coachId)));
    if (onTeam) return { error: "A team member cannot coach their own team." };
    await tx.insert(teamCoachStars).values({ teamId, coachId }).onConflictDoNothing();
    return { ok: "Starred.", slug: cap.slug };
  });
  return res;
}

export async function unstarTeamCoach(actor: User, teamId: string, coachId: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  const cap = await requireTeamCaptain(actor, teamId);
  if (!cap.ok) return { error: cap.error };
  if (!isUuid(coachId)) return { error: "Coach not found." };
  await db.delete(teamCoachStars).where(and(eq(teamCoachStars.teamId, teamId), eq(teamCoachStars.coachId, coachId)));
  return { ok: "Unstarred.", slug: cap.slug };
}

/** Approved coach (with `acceptsTeams = true` and a free slot) sends a coaching offer to a pooled team. */
export async function sendTeamOffer(coach: User, teamId: string, message: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(teamId)) return { error: "Team not found." };
  const cleanMsg = message.trim().slice(0, 300) || null;
  let captainIds: string[] = [];
  let teamName = "";
  let teamSlug = "";

  const res = await db.transaction(async (tx): Promise<TeamCoachingResult<{ slug?: string }>> => {
    await lockCoaching(tx);
    const [c] = await tx
      .select({ capacity: coaches.capacity, acceptsTeams: coaches.acceptsTeams })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(eq(coaches.userId, coach.id), isNotNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember));
    if (!c) return { error: "Only approved coaches can send team offers." };
    if (!c.acceptsTeams) return { error: "Enable 'Accepting teams' in Coach Settings first." };

    const load = (await coachLoads(tx, [coach.id])).get(coach.id) ?? EMPTY_COACH_LOAD;
    if (load.total >= c.capacity) return { error: "You have no free coaching slots." };

    const [pooled] = await tx
      .select({ teamId: teams.id, slug: teams.slug, name: teams.name })
      .from(teamCoachPool)
      .innerJoin(teams, eq(teams.id, teamCoachPool.teamId))
      .where(and(eq(teamCoachPool.teamId, teamId), isNull(teams.archivedAt)));
    if (!pooled) return { error: "That team is no longer looking for a coach." };

    const [alreadyCoached] = await tx
      .select({ id: teamCoaches.id })
      .from(teamCoaches)
      .where(and(eq(teamCoaches.teamId, teamId), isNull(teamCoaches.endedAt)));
    if (alreadyCoached) return { error: "That team already has a coach." };

    const members = await tx
      .select({ userId: teamMembers.userId, role: teamMembers.role })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId));
    if (members.some((m) => m.userId === coach.id)) {
      return { error: "You can't send a coaching offer to your own team." };
    }

    const [sent] = await tx
      .insert(teamCoachOffers)
      .values({ teamId, coachId: coach.id, message: cleanMsg })
      .onConflictDoNothing()
      .returning({ id: teamCoachOffers.id });
    if (!sent) return { error: "You already sent an offer to this team." };

    captainIds = members.filter((m) => m.role === "captain").map((m) => m.userId);
    teamName = pooled.name;
    teamSlug = pooled.slug;
    return { ok: `Offer sent to ${pooled.name}.`, slug: pooled.slug };
  });

  if ("ok" in res) {
    await Promise.all(
      captainIds.map((uid) =>
        notifyUser(uid, {
          category: "coaching",
          title: `Team coaching offer for ${teamName}`,
          body: `${coach.cfHandle ?? coach.name} offered to coach your team ${teamName}.`,
          url: `/coach/teams/${teamSlug}`,
          actorId: coach.id,
        }).catch(() => null),
      ),
    );
  }
  return res;
}

export async function withdrawTeamOffer(coachId: string, offerId: string) {
  if (!isUuid(offerId)) return;
  await db
    .update(teamCoachOffers)
    .set({ status: "withdrawn", decidedAt: new Date() })
    .where(and(eq(teamCoachOffers.id, offerId), eq(teamCoachOffers.coachId, coachId), eq(teamCoachOffers.status, "pending")));
}

export async function declineTeamOffer(actor: User, offerId: string): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(offerId)) return { error: "Offer not found." };
  const [offer] = await db
    .select({ id: teamCoachOffers.id, teamId: teamCoachOffers.teamId })
    .from(teamCoachOffers)
    .where(and(eq(teamCoachOffers.id, offerId), eq(teamCoachOffers.status, "pending")));
  if (!offer) return { error: "That offer is no longer open." };
  const cap = await requireTeamCaptain(actor, offer.teamId);
  if (!cap.ok) return { error: cap.error };
  const [updated] = await db
    .update(teamCoachOffers)
    .set({ status: "declined", decidedAt: new Date() })
    .where(and(eq(teamCoachOffers.id, offerId), eq(teamCoachOffers.status, "pending")))
    .returning({ id: teamCoachOffers.id });
  if (!updated) return { error: "That offer is no longer open." };
  return { ok: "Offer declined.", slug: cap.slug };
}

/**
 * Captain accepts a team coaching offer.
 * Opt-in 1:1 linking (`linkMembersOneOnOne`, default `false`) ensures teammates'
 * existing 1:1 pool/offers are never silently disrupted unless explicitly requested.
 */
export async function acceptTeamOffer(
  actor: User,
  offerId: string,
  opts?: { linkMembersOneOnOne?: boolean },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(offerId)) return { error: "Offer not found." };
  const linkMembersOneOnOne = Boolean(opts?.linkMembersOneOnOne);

  let acceptedCoachId: string | null = null;
  let acceptedTeamId: string | null = null;
  let acceptedTeamName = "";
  let acceptedSlug = "";
  let memberIds: string[] = [];

  const res = await db.transaction(async (tx): Promise<TeamCoachingResult<{ slug?: string }>> => {
    await lockCoaching(tx);
    const [offer] = await tx
      .select()
      .from(teamCoachOffers)
      .where(and(eq(teamCoachOffers.id, offerId), eq(teamCoachOffers.status, "pending")));
    if (!offer) return { error: "That offer is no longer open." };

    const [team] = await tx
      .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
      .from(teams)
      .where(eq(teams.id, offer.teamId));
    if (!team || team.archivedAt) return { error: "Team is no longer active." };

    const members = await tx
      .select({ userId: teamMembers.userId, role: teamMembers.role })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, team.id));
    const isCap = members.some((m) => m.userId === actor.id && m.role === "captain");
    if (!isCap) return { error: "Only the team captain can accept team coaching offers." };
    if (members.some((m) => m.userId === offer.coachId)) {
      return { error: "A team member cannot coach their own team." };
    }

    const [existingCoach] = await tx
      .select({ id: teamCoaches.id })
      .from(teamCoaches)
      .where(and(eq(teamCoaches.teamId, team.id), isNull(teamCoaches.endedAt)));
    if (existingCoach) return { error: "Your team already has a coach." };

    const [c] = await tx
      .select({ capacity: coaches.capacity, acceptsTeams: coaches.acceptsTeams, acceptsSolo: coaches.acceptsSolo })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(eq(coaches.userId, offer.coachId), isNotNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember));
    if (!c || !c.acceptsTeams) return { error: "That coach is no longer accepting teams." };

    const load = (await coachLoads(tx, [offer.coachId])).get(offer.coachId) ?? EMPTY_COACH_LOAD;
    if (load.total >= c.capacity) return { error: "That coach has no free slots left." };

    const now = new Date();
    await tx.update(teamCoachOffers).set({ status: "accepted", decidedAt: now }).where(eq(teamCoachOffers.id, offer.id));
    await tx
      .update(teamCoachOffers)
      .set({ status: "declined", decidedAt: now })
      .where(and(eq(teamCoachOffers.teamId, team.id), eq(teamCoachOffers.status, "pending")));
    await tx.delete(teamCoachPool).where(eq(teamCoachPool.teamId, team.id));
    await tx.delete(teamCoachStars).where(eq(teamCoachStars.teamId, team.id));
    await tx
      .insert(teamCoaches)
      .values({ teamId: team.id, coachId: offer.coachId, assignedById: actor.id })
      .onConflictDoNothing();

    acceptedCoachId = offer.coachId;
    acceptedTeamId = team.id;
    acceptedTeamName = team.name;
    acceptedSlug = team.slug;
    memberIds = members.map((m) => m.userId);

    let linkedCount = 0;
    if (linkMembersOneOnOne && c.acceptsSolo) {
      const sync = await linkStudentsToTeamCoachInTx(tx, offer.coachId, memberIds, now);
      linkedCount = sync.linked;
    }

    const suffix =
      linkedCount > 0 ? ` (${linkedCount} uncoached member${linkedCount === 1 ? "" : "s"} also linked 1:1)` : "";
    return { ok: `Coach matched for ${team.name}!${suffix}`, slug: team.slug };
  });

  if (!("ok" in res) || !acceptedCoachId || !acceptedTeamId) return res;

  await notifyUser(acceptedCoachId, {
    category: "coaching",
    title: `${acceptedTeamName} accepted your team coaching offer`,
    body: `${actor.name} accepted your coaching offer for ${acceptedTeamName}.`,
    url: `/coach/teams/${acceptedSlug}`,
    actorId: actor.id,
  }).catch(() => null);

  return { ok: res.ok, slug: acceptedSlug };
}

// ---------------------------------------------------------------------------
// Workspace Loader (/coach/teams/[slug])
// ---------------------------------------------------------------------------

/** Full team coaching workspace for `/coach/teams/[slug]`. */
export async function getTeamCoachingWorkspace(
  slug: string,
  viewer: User,
): Promise<TeamCoachingWorkspace | null> {
  const [team] = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      bio: teams.bio,
      visibility: teams.visibility,
      maxSize: teams.maxSize,
      archivedAt: teams.archivedAt,
    })
    .from(teams)
    .where(eq(teams.slug, slug));
  if (!team) return null;

  const [members, teamCoachList, isMgr, canManageSoloCoaching] = await Promise.all([
    db
      .select({
        userId: teamMembers.userId,
        name: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        role: teamMembers.role,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.teamId, team.id))
      .orderBy(asc(teamMembers.joinedAt)),
    listCoachesForTeam(team.id),
    canManageTeamCoaching(viewer),
    hasCapabilityByUserId(viewer, "coaching.manage"),
  ]);

  const myMembership = members.find((m) => m.userId === viewer.id) ?? null;
  const isMember = Boolean(myMembership);
  const isCaptain = myMembership?.role === "captain";
  const isCoach = teamCoachList.some((c) => c.coachId === viewer.id);
  if (!isMember && !isCoach && !isMgr) return null;

  const canEdit = isCoach || isMgr;
  const canEditTeamSelf = isMember || canEdit;
  const viewerRole: "coach" | "manager" | "member" = isCoach ? "coach" : isMgr ? "manager" : "member";
  const hasCoach = teamCoachList.length > 0;

  const [ideRooms, assignRows, goalRows, noteRows, pool, offers, availableCoaches, goalFormOptions] = await Promise.all([
    db
      .select({
        id: teamIdeRooms.id,
        roomId: teamIdeRooms.roomId,
        title: teamIdeRooms.title,
        createdAt: teamIdeRooms.createdAt,
      })
      .from(teamIdeRooms)
      .where(and(eq(teamIdeRooms.teamId, team.id), isNull(teamIdeRooms.archivedAt)))
      .orderBy(desc(teamIdeRooms.createdAt)),
    db
      .select({
        id: teamCoachAssignments.id,
        kind: teamCoachAssignments.kind,
        source: teamCoachAssignments.source,
        title: teamCoachAssignments.title,
        problemKey: teamCoachAssignments.problemKey,
        url: teamCoachAssignments.url,
        note: teamCoachAssignments.note,
        dueAt: teamCoachAssignments.dueAt,
        doneAt: teamCoachAssignments.doneAt,
        createdAt: teamCoachAssignments.createdAt,
        createdByName: users.name,
      })
      .from(teamCoachAssignments)
      .leftJoin(users, eq(users.id, teamCoachAssignments.createdById))
      .where(and(eq(teamCoachAssignments.teamId, team.id), isNull(teamCoachAssignments.removedAt)))
      .orderBy(desc(teamCoachAssignments.createdAt)),
    db
      .select({
        id: teamCoachGoals.id,
        kind: teamCoachGoals.kind,
        title: teamCoachGoals.title,
        target: teamCoachGoals.target,
        config: teamCoachGoals.config,
        teamRule: teamCoachGoals.teamRule,
        source: teamCoachGoals.source,
        dueAt: teamCoachGoals.dueAt,
        doneAt: teamCoachGoals.doneAt,
        createdAt: teamCoachGoals.createdAt,
      })
      .from(teamCoachGoals)
      .where(and(eq(teamCoachGoals.teamId, team.id), isNull(teamCoachGoals.deletedAt)))
      .orderBy(asc(teamCoachGoals.doneAt), desc(teamCoachGoals.createdAt)),
    db
      .select({
        id: teamCoachNotes.id,
        visibility: teamCoachNotes.visibility,
        source: teamCoachNotes.source,
        body: teamCoachNotes.body,
        authorId: teamCoachNotes.authorId,
        authorName: users.name,
        authorHandle: users.cfHandle,
        createdAt: teamCoachNotes.createdAt,
      })
      .from(teamCoachNotes)
      .leftJoin(users, eq(users.id, teamCoachNotes.authorId))
      .where(
        and(
          eq(teamCoachNotes.teamId, team.id),
          isNull(teamCoachNotes.deletedAt),
          canEdit ? sql`true` : eq(teamCoachNotes.visibility, "shared"),
        ),
      )
      .orderBy(desc(teamCoachNotes.createdAt)),
    !hasCoach ? teamPoolEntry(team.id) : Promise.resolve(null),
    !hasCoach && isMember ? teamOffersFor(team.id) : Promise.resolve([]),
    !hasCoach && isCaptain ? openTeamCoaches(team.id) : Promise.resolve([]),
    !team.archivedAt && (canEdit || canEditTeamSelf)
      ? getGoalFormOptions()
      : Promise.resolve({ hiitEditions: [], tracks: [] }),
  ]);

  const problemKeys = Array.from(
    new Set(assignRows.map((a) => a.problemKey).filter((k): k is string => Boolean(k))),
  );
  const memberIds = members.map((m) => m.userId);
  const now = new Date();

  const [solveRows, activeOneOnOne, goalProgressMap] = await Promise.all([
    problemKeys.length > 0 && memberIds.length > 0
      ? db
          .select({ userId: solves.userId, problemKey: solves.problemKey })
          .from(solves)
          .where(and(inArray(solves.userId, memberIds), inArray(solves.problemKey, problemKeys)))
      : Promise.resolve([]),
    memberIds.length
      ? db
          .select({
            traineeId: coachings.traineeId,
            coachId: coachings.coachId,
            coachName: users.name,
          })
          .from(coachings)
          .leftJoin(users, eq(users.id, coachings.coachId))
          .where(and(inArray(coachings.traineeId, memberIds), eq(coachings.mode, "paired"), isNull(coachings.endedAt)))
      : Promise.resolve([]),
    evaluateTeamGoalsBatch(members, goalRows, now),
  ]);

  const solvedByKey = new Map<string, Set<string>>();
  for (const s of solveRows) {
    const set = solvedByKey.get(s.problemKey) ?? new Set<string>();
    set.add(s.userId);
    solvedByKey.set(s.problemKey, set);
  }

  const nowMs = now.getTime();
  const assignments: TeamCoachAssignmentItem[] = assignRows.map((a) => {
    const solvers = a.problemKey ? solvedByKey.get(a.problemKey) : undefined;
    const solvedBy = solvers
      ? members
          .filter((m) => solvers.has(m.userId))
          .map((m) => ({ userId: m.userId, name: m.name, cfHandle: m.cfHandle }))
      : [];
    const state = computeTeamAssignmentState({
      doneAt: a.doneAt,
      dueAt: a.dueAt,
      solvedCount: solvedBy.length,
      nowMs,
    });
    return {
      ...a,
      solvedBy,
      state,
    };
  });

  const oneOnOneByMember = new Map(
    activeOneOnOne
      .filter((r): r is { traineeId: string; coachId: string | null; coachName: string | null } => Boolean(r.traineeId))
      .map((r) => [r.traineeId, { coachId: r.coachId, coachName: r.coachName }]),
  );

  const evaluatedGoals: TeamCoachGoalItem[] = goalRows.map((g) => ({
    ...g,
    progress: goalProgressMap.get(g.id) ?? {
      done: Boolean(g.doneAt),
      from: 0,
      now: g.doneAt ? 1 : 0,
      target: g.target ?? 1,
      fraction: g.doneAt ? 1 : 0,
      label: g.doneAt ? "Done" : "To do",
      detail: null,
      actionHref: null,
      actionLabel: null,
    },
  }));

  const sharedNotes = noteRows.filter((n) => n.visibility === "shared");
  const privateNotes = canEdit ? noteRows.filter((n) => n.visibility === "coach_only") : [];

  return {
    team,
    members: members.map((m) => ({
      ...m,
      oneOnOneCoachId: oneOnOneByMember.get(m.userId)?.coachId ?? null,
      oneOnOneCoachName: oneOnOneByMember.get(m.userId)?.coachName ?? null,
    })),
    coaches: teamCoachList,
    ideRooms,
    assignments,
    goals: evaluatedGoals,
    sharedNotes,
    privateNotes,
    viewerRole,
    isCaptain,
    canEdit,
    canEditTeamSelf,
    canManageSoloCoaching,
    poolEntry: pool ? { note: pool.note, joinedAt: pool.joinedAt } : null,
    pendingOffers: offers,
    openCoaches: availableCoaches,
    goalFormOptions,
  };
}

// ---------------------------------------------------------------------------
// Mutations (Coaches, Managers, and All Team Members for `source = "team"`)
// ---------------------------------------------------------------------------

async function requireTeamWorkspaceActor(
  user: User,
  teamId: string,
): Promise<
  | { ok: true; slug: string; name: string; role: "coach" | "manager" | "member" }
  | { ok: false; error: string }
> {
  if (!isUuid(teamId)) return { ok: false, error: "Team not found." };
  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { ok: false, error: "Team not found." };
  if (team.archivedAt) return { ok: false, error: "This team is archived and read-only." };
  const [isCoach, isMgr, [member]] = await Promise.all([
    isActiveCoachOfTeam(teamId, user.id),
    canManageTeamCoaching(user),
    db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id))),
  ]);
  if (isCoach) return { ok: true, slug: team.slug, name: team.name, role: "coach" };
  if (isMgr) return { ok: true, slug: team.slug, name: team.name, role: "manager" };
  if (member) return { ok: true, slug: team.slug, name: team.name, role: "member" };
  return { ok: false, error: "Only team members, assigned coaches, or managers can edit this workspace." };
}

/**
 * Atomically ensure `coachId` has an active approved row in `coaches` (with `acceptsTeams = true`).
 * Defaults `acceptsSolo = false` on auto-insert so team-only coaches aren't published into the 1:1 pool without opting in.
 */
async function ensureApprovedCoachRow(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  coachId: string,
  approvedById: string | null,
  defaultCapacity: number,
) {
  const now = new Date();
  await tx
    .insert(coaches)
    .values({
      userId: coachId,
      capacity: defaultCapacity,
      acceptsSolo: false,
      acceptsTeams: true,
      approvedAt: now,
      approvedBy: approvedById,
    })
    .onConflictDoUpdate({
      target: coaches.userId,
      set: {
        approvedAt: sql`coalesce(${coaches.approvedAt}, ${now})`,
        approvedBy: sql`coalesce(${coaches.approvedBy}, ${approvedById})`,
        acceptsTeams: true,
        leftAt: null,
      },
    });
}

/**
 * Opt-in helper (MUST run inside an existing `lockCoaching(tx)` transaction):
 * enrolls each solo-eligible team member (`!banned && !hidden && cfHandle`,
 * not already coached 1:1, NO pending 1:1 offers from other coaches, cycle-safe)
 * as a 1:1 student under `coachId`, performing zero-loss self-coaching handoff.
 */
async function linkStudentsToTeamCoachInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  coachId: string,
  memberUserIds: string[],
  now: Date,
): Promise<{ linked: number; skippedExistingCoach: number }> {
  const candidateIds = memberUserIds.filter((id) => id !== coachId);
  if (candidateIds.length === 0) return { linked: 0, skippedExistingCoach: 0 };

  const [eligibleRows, pendingOfferRows, activeAll] = await Promise.all([
    tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, candidateIds),
          eq(users.banned, false),
          eq(users.hidden, false),
          isNotNull(users.cfHandle),
        ),
      ),
    tx
      .select({ traineeId: coachOffers.traineeId })
      .from(coachOffers)
      .where(and(inArray(coachOffers.traineeId, candidateIds), eq(coachOffers.status, "pending"))),
    tx
      .select({ coachId: coachings.coachId, traineeId: coachings.traineeId })
      .from(coachings)
      .where(and(eq(coachings.mode, "paired"), isNull(coachings.endedAt))),
  ]);

  const { toLink, skippedExistingCoach } = selectMembersForOneOnOneLink({
    coachId,
    eligibleMemberIds: eligibleRows.map((r) => r.id),
    activePairs: activeAll,
    pendingSoloOfferTraineeIds: pendingOfferRows.map((r) => r.traineeId),
  });

  let linked = 0;
  for (const traineeId of toLink) {
    const [pair] = await tx
      .insert(coachings)
      .values({ coachId, traineeId, mode: "paired" })
      .onConflictDoNothing()
      .returning({ id: coachings.id });
    if (!pair) continue;

    // Zero-loss self-coaching handoff (avoids dual active paired + self rows).
    await handoffSelfCoachingToPaired(tx, traineeId, pair.id, now);
    await tx.delete(coachPool).where(eq(coachPool.userId, traineeId));
    await tx.delete(coachStars).where(eq(coachStars.traineeId, traineeId));
    linked += 1;
  }

  return { linked, skippedExistingCoach };
}

/**
 * Retained for backwards compatibility with `teams.ts` join hooks.
 * Per #509, 1:1 teammate linking is strictly opt-in so joining a coached team
 * never silently overrides a student's existing 1:1 pool or offers.
 */
export async function syncNewMemberToTeamCoach(_teamId: string, _userId: string): Promise<void> {
  // Intentionally a no-op: 1:1 linking is now explicit opt-in.
}

export async function assignCoachToTeam(
  actor: User,
  teamId: string,
  coachUserId: string,
  opts?: { linkMembersOneOnOne?: boolean },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!(await canManageTeamCoaching(actor))) {
    return { error: "Only Team Coaching Managers can assign coaches to teams." };
  }
  if (!isUuid(teamId) || !isUuid(coachUserId)) {
    return { error: "Select a valid team and coach." };
  }

  const [[team], [coach]] = await Promise.all([
    db
      .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
      .from(teams)
      .where(eq(teams.id, teamId)),
    db
      .select({ id: users.id, name: users.name, isAdmin: users.isAdmin, banned: users.banned })
      .from(users)
      .where(eq(users.id, coachUserId)),
  ]);
  if (!team) return { error: "Team not found." };
  if (team.archivedAt) return { error: "Cannot assign a coach to an archived team." };
  if (!coach || coach.banned) return { error: "Coach account not found." };

  const [hasCap, [cRow]] = await Promise.all([
    hasCapabilityByUserId({ id: coach.id, isAdmin: coach.isAdmin }, "team_coaching.coach"),
    db
      .select({ approvedAt: coaches.approvedAt, leftAt: coaches.leftAt })
      .from(coaches)
      .where(eq(coaches.userId, coach.id)),
  ]);
  const isApprovedCoach = Boolean(cRow?.approvedAt && !cRow.leftAt);
  if (!isApprovedCoach && !hasCap) {
    return { error: `${coach.name} must be an approved coach or hold Team Coach capability.` };
  }

  const { defaultCapacity } = await getCoachCapacityConfig();
  const txResult = await db.transaction(async (tx) => {
    await lockCoaching(tx);
    await ensureApprovedCoachRow(tx, coach.id, actor.id, defaultCapacity);
    const [row] = await tx
      .insert(teamCoaches)
      .values({
        teamId: team.id,
        coachId: coach.id,
        assignedById: actor.id,
      })
      .onConflictDoNothing()
      .returning({ id: teamCoaches.id });
    if (!row) return null;
    const now = new Date();
    // Clear team from pool & decline pending offers once assigned.
    await tx.delete(teamCoachPool).where(eq(teamCoachPool.teamId, team.id));
    await tx.delete(teamCoachStars).where(eq(teamCoachStars.teamId, team.id));
    await tx
      .update(teamCoachOffers)
      .set({ status: "declined", decidedAt: now })
      .where(and(eq(teamCoachOffers.teamId, team.id), eq(teamCoachOffers.status, "pending")));

    const memberRows = await tx
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, team.id));

    let sync: { linked: number; skippedExistingCoach: number } | null = null;
    if (opts?.linkMembersOneOnOne) {
      sync = await linkStudentsToTeamCoachInTx(
        tx,
        coach.id,
        memberRows.map((m) => m.userId),
        now,
      );
    }

    return { row, memberRows, sync };
  });

  if (!txResult) {
    return { error: `${coach.name} is already coaching ${team.name}.` };
  }

  const { row: inserted, memberRows, sync } = txResult;

  await Promise.all([
    notifyUser(coach.id, {
      category: "events",
      title: `Assigned as team coach: ${team.name}`,
      body: sync && sync.linked > 0
        ? `${actor.name} assigned you to coach team ${team.name} (${sync.linked} member${sync.linked === 1 ? "" : "s"} also linked 1:1).`
        : `${actor.name} assigned you to coach team ${team.name}.`,
      url: `/coach/teams/${team.slug}`,
      actorId: actor.id,
      dedupeKey: `team-coach-assign:${inserted.id}:coach`,
    }).catch(() => null),
    ...memberRows
      .filter((m) => m.userId !== coach.id)
      .map((m) =>
        notifyUser(m.userId, {
          category: "events",
          title: `Team coach assigned: ${coach.name}`,
          body: `${coach.name} is now coaching your team ${team.name}.`,
          url: `/coach/teams/${team.slug}`,
          actorId: actor.id,
          dedupeKey: `team-coach-assign:${inserted.id}:member:${m.userId}`,
        }).catch(() => null),
      ),
  ]);

  const details: string[] = [];
  if (opts?.linkMembersOneOnOne) {
    if (!sync) details.push("1:1 linking failed — pair members manually if needed");
    else {
      if (sync.linked > 0) details.push(`${sync.linked} member${sync.linked === 1 ? "" : "s"} linked 1:1`);
      if (sync.skippedExistingCoach > 0) details.push(`${sync.skippedExistingCoach} already had another 1:1 coach`);
    }
  }
  const suffix = details.length ? ` (${details.join("; ")})` : "";
  return { ok: `Assigned ${coach.name} to coach ${team.name}${suffix}.`, slug: team.slug };
}

export async function unassignCoachFromTeam(
  actor: User,
  teamId: string,
  coachId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const isSelfCoach = actor.id === coachId && (await isActiveCoachOfTeam(teamId, coachId));
  if (!isSelfCoach && !(await canManageTeamCoaching(actor))) {
    return { error: "Only the assigned coach or Team Coaching Managers can unassign team coaches." };
  }
  if (!isUuid(teamId) || !isUuid(coachId)) return { error: "Invalid team or coach." };

  const [team] = await db.select({ slug: teams.slug }).from(teams).where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };

  const [updated] = await db
    .update(teamCoaches)
    .set({ endedAt: new Date() })
    .where(and(eq(teamCoaches.teamId, teamId), eq(teamCoaches.coachId, coachId), isNull(teamCoaches.endedAt)))
    .returning({ id: teamCoaches.id });
  if (!updated) return { error: "Active coach assignment not found." };

  return { ok: "Coach unassigned from team.", slug: team.slug };
}

export async function addTeamCoachAssignment(
  actor: User,
  teamId: string,
  raw: {
    kind?: string | null;
    title?: string | null;
    problemOrUrl?: string | null;
    note?: string | null;
    dueDate?: string | null;
  },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const v = validateTeamAssignmentInput(raw);
  if (!v.ok) return { error: v.error };

  const source: TeamItemSource = auth.role === "member" ? "team" : "coach";

  await db.insert(teamCoachAssignments).values({
    teamId,
    createdById: actor.id,
    kind: v.data.kind,
    source,
    title: v.data.title,
    problemKey: v.data.problemKey,
    url: v.data.url,
    note: v.data.note,
    dueAt: v.data.dueAt,
  });

  return { ok: `Added "${v.data.title}" to the team practice set.`, slug: auth.slug };
}

/** Bulk paste Codeforces problem IDs or links (up to 30) onto a team's practice set. */
export async function addTeamAssignmentList(
  actor: User,
  teamId: string,
  text: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  const list = parseProblemList(text);
  if (!list.length) return { error: "Paste problem links or IDs." };
  if (list.length > MAX_PROBLEM_LIST) return { error: `Paste up to ${MAX_PROBLEM_LIST} at a time.` };

  const source: TeamItemSource = auth.role === "member" ? "team" : "coach";
  const added: string[] = [];
  const skipped: string[] = [];

  const values: (typeof teamCoachAssignments.$inferInsert)[] = [];
  for (const { input, problem } of list) {
    if (!problem) {
      skipped.push(input);
      continue;
    }
    const isLink = /^https?:\/\//i.test(problem.key);
    const url = isLink
      ? problem.key
      : problem.group
        ? `https://codeforces.com/group/${problem.group}/contest/${problem.key.split("-")[0]}/problem/${problem.key.split("-")[1]}`
        : problem.gym
          ? `https://codeforces.com/gym/${problem.key.split("-")[0]}/problem/${problem.key.split("-")[1]}`
          : `https://codeforces.com/problemset/problem/${problem.key.split("-")[0]}/${problem.key.split("-")[1]}`;
    values.push({
      teamId,
      createdById: actor.id,
      kind: isLink ? "link" : "problem",
      source,
      title: (problem.name || (isLink ? problem.fallbackName : `CF ${problem.key}`)).slice(0, 120),
      problemKey: isLink ? null : problem.key,
      url,
      note: null,
      dueAt: null,
    });
    added.push(problem.label);
  }

  if (values.length === 0) return { error: "No valid Codeforces problems or links found." };
  await db.insert(teamCoachAssignments).values(values);

  const why = skipped.length ? ` (skipped ${skipped.length} unrecognized)` : "";
  return { ok: `Added ${added.length} item${added.length === 1 ? "" : "s"}${why}.`, slug: auth.slug };
}

export async function toggleTeamAssignmentDone(
  actor: User,
  teamId: string,
  assignmentId: string,
  done: boolean,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(teamId) || !isUuid(assignmentId)) return { error: "Assignment not found." };
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  // Non-coach team members can toggle their own team-added items or non-CF gyms/links,
  // but coach-assigned Codeforces problems auto-tick on AC (only coaches/managers can manually override).
  const memberGuard =
    auth.role === "member"
      ? or(eq(teamCoachAssignments.source, "team"), ne(teamCoachAssignments.kind, "problem"))
      : sql`true`;

  const [updated] = await db
    .update(teamCoachAssignments)
    .set({ doneAt: done ? new Date() : null, doneById: done ? actor.id : null })
    .where(
      and(
        eq(teamCoachAssignments.id, assignmentId),
        eq(teamCoachAssignments.teamId, teamId),
        isNull(teamCoachAssignments.removedAt),
        memberGuard,
      ),
    )
    .returning({ id: teamCoachAssignments.id });
  if (!updated) {
    return {
      error:
        auth.role === "member"
          ? "Coach-assigned Codeforces problems tick off automatically once a teammate solves them."
          : "Assignment not found.",
    };
  }

  return { ok: done ? "Marked as done." : "Reopened assignment.", slug: auth.slug };
}

export async function removeTeamCoachAssignment(
  actor: User,
  teamId: string,
  assignmentId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(assignmentId)) return { error: "Assignment not found." };

  const sourceGuard = auth.role === "member" ? eq(teamCoachAssignments.source, "team") : sql`true`;
  const [removed] = await db
    .update(teamCoachAssignments)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(teamCoachAssignments.id, assignmentId),
        eq(teamCoachAssignments.teamId, teamId),
        isNull(teamCoachAssignments.removedAt),
        sourceGuard,
      ),
    )
    .returning({ id: teamCoachAssignments.id });
  if (!removed) {
    return {
      error: auth.role === "member" ? "Team members can only remove team-added items (not coach assignments)." : "Assignment not found.",
    };
  }

  return { ok: "Assignment removed.", slug: auth.slug };
}

export async function addTeamCoachGoal(
  actor: User,
  teamId: string,
  raw: GoalInputRaw & { dueDate?: string | null },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const resolved = await resolveGoalInputMetadata({ ...raw, kind: raw.kind || "custom" });
  const v = validateUnifiedGoalInput(resolved);
  if (!v.ok) return { error: v.error };

  let dueAt: Date | null = null;
  const dueStr = (raw.dueDate ?? "").trim();
  if (dueStr) {
    // Match solo goals: date-only inputs represent end-of-day in Asia/Amman (+03:00).
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dueStr) ? new Date(`${dueStr}T23:59:59+03:00`) : new Date(dueStr);
    if (Number.isNaN(parsed.getTime())) return { error: "Invalid due date." };
    dueAt = parsed;
  }

  const source: TeamItemSource = auth.role === "member" ? "team" : "coach";

  await db.insert(teamCoachGoals).values({
    teamId,
    createdById: actor.id,
    kind: v.data.kind,
    title: v.data.title,
    target: v.data.target,
    config: v.data.config,
    teamRule: v.data.teamRule,
    source,
    dueAt,
  });

  return { ok: "Team goal added.", slug: auth.slug };
}

export async function toggleTeamCoachGoal(
  actor: User,
  teamId: string,
  goalId: string,
  done: boolean,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(teamId) || !isUuid(goalId)) return { error: "Goal not found." };
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const sourceGuard = auth.role === "member" ? eq(teamCoachGoals.source, "team") : sql`true`;
  const [updated] = await db
    .update(teamCoachGoals)
    .set({ doneAt: done ? new Date() : null })
    .where(
      and(
        eq(teamCoachGoals.id, goalId),
        eq(teamCoachGoals.teamId, teamId),
        eq(teamCoachGoals.kind, "custom"),
        isNull(teamCoachGoals.deletedAt),
        sourceGuard,
      ),
    )
    .returning({ id: teamCoachGoals.id });
  if (!updated) return { error: "Only custom goals you can edit can be ticked manually." };

  return { ok: done ? "Goal completed." : "Goal reopened.", slug: auth.slug };
}

export async function deleteTeamCoachGoal(
  actor: User,
  teamId: string,
  goalId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(goalId)) return { error: "Goal not found." };

  const sourceGuard = auth.role === "member" ? eq(teamCoachGoals.source, "team") : sql`true`;
  const [deleted] = await db
    .update(teamCoachGoals)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(teamCoachGoals.id, goalId),
        eq(teamCoachGoals.teamId, teamId),
        isNull(teamCoachGoals.deletedAt),
        sourceGuard,
      ),
    )
    .returning({ id: teamCoachGoals.id });
  if (!deleted) {
    return {
      error: auth.role === "member" ? "Team members can only delete team-created goals." : "Goal not found.",
    };
  }

  return { ok: "Goal removed.", slug: auth.slug };
}

export async function addTeamCoachNote(
  actor: User,
  teamId: string,
  raw: { body?: string | null; visibility?: string | null },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const v = validateTeamNoteInput(raw);
  if (!v.ok) return { error: v.error };

  // Team members can only post shared team playbook/retro notes, never private coach notes.
  if (auth.role === "member" && v.data.visibility === "coach_only") {
    return { error: "Only coaches and managers can write private coach notes." };
  }
  const source: TeamItemSource = auth.role === "member" ? "team" : "coach";

  const [inserted] = await db
    .insert(teamCoachNotes)
    .values({
      teamId,
      authorId: actor.id,
      visibility: v.data.visibility,
      source,
      body: v.data.body,
    })
    .returning({ id: teamCoachNotes.id });

  if (v.data.visibility === "shared" && inserted) {
    const memberRows = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId));
    await Promise.all(
      memberRows
        .filter((m) => m.userId !== actor.id)
        .map((m) =>
          notifyUser(m.userId, {
            category: "events",
            title: source === "coach" ? `New coach feedback for ${auth.name}` : `New team note on ${auth.name}`,
            body: `${actor.name} posted a ${source === "coach" ? "session feedback note" : "team note"} for ${auth.name}.`,
            url: `/coach/teams/${auth.slug}?tab=notes`,
            actorId: actor.id,
            dedupeKey: `team-coach-note:${inserted.id}:${m.userId}`,
          }).catch(() => null),
        ),
    );
  }

  return {
    ok: v.data.visibility === "shared" ? "Note posted." : "Private coach note saved.",
    slug: auth.slug,
  };
}

export async function deleteTeamCoachNote(
  actor: User,
  teamId: string,
  noteId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamWorkspaceActor(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(noteId)) return { error: "Note not found." };

  const sourceGuard = auth.role === "member" ? and(eq(teamCoachNotes.source, "team"), eq(teamCoachNotes.visibility, "shared"))! : sql`true`;
  const [deleted] = await db
    .update(teamCoachNotes)
    .set({ deletedAt: new Date() })
    .where(and(eq(teamCoachNotes.id, noteId), eq(teamCoachNotes.teamId, teamId), isNull(teamCoachNotes.deletedAt), sourceGuard))
    .returning({ id: teamCoachNotes.id });
  if (!deleted) {
    return {
      error: auth.role === "member" ? "Team members can only delete team notes." : "Note not found.",
    };
  }

  return { ok: "Note deleted.", slug: auth.slug };
}
