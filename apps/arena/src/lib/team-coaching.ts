import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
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
  teamIdeRooms,
  teamMembers,
  teams,
  userRoles,
  users,
} from "@/db";
import type { User } from "./auth";
import { getCoachCapacityConfig } from "./coaching";
import { notifyUser } from "./notify";
import { getPolicySnapshot, hasCapabilityByUserId } from "./policy";
import {
  computeTeamAssignmentState,
  validateTeamAssignmentInput,
  validateTeamGoalInput,
  validateTeamNoteInput,
  type TeamAssignmentKind,
  type TeamAssignmentState,
  type TeamNoteVisibility,
} from "./team-coaching-rules";
import { isUuid, type TeamVisibility } from "./team-rules";

export type TeamCoachingWho = Pick<User, "id" | "isAdmin">;
export type TeamCoachingResult<T = Record<string, never>> = ({ ok: string } & T) | { error: string };

export async function canCoachTeams(user: TeamCoachingWho | null | undefined): Promise<boolean> {
  if (!user) return false;
  return hasCapabilityByUserId(user, "team_coaching.coach");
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
}

export interface TeamCoachAssignmentItem {
  id: string;
  kind: TeamAssignmentKind;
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
  title: string;
  dueAt: Date | null;
  doneAt: Date | null;
  createdAt: Date;
}

export interface TeamCoachNoteItem {
  id: string;
  visibility: TeamNoteVisibility;
  body: string;
  authorId: string | null;
  authorName: string | null;
  authorHandle: string | null;
  createdAt: Date;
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
  canEdit: boolean;
  canManageSoloCoaching: boolean;
}

/** Hydrate a set of teams with members, coaches, assignment counts, and active IDE room counts in 4 bulk queries. */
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

  const [memberRows, coachRows, assignRows, roomRows] = await Promise.all([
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
  for (const r of roomRows) {
    roomsByTeam.set(r.teamId, (roomsByTeam.get(r.teamId) ?? 0) + 1);
  }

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
    const bucket = countsByTeam.get(a.teamId) ?? { open: 0, overdue: 0, done: 0 };
    bucket[state] += 1;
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

/** Teams currently coached by `coachId`. */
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
    .where(and(eq(teamCoaches.coachId, coachId), isNull(teamCoaches.endedAt)))
    .orderBy(asc(teams.archivedAt), desc(teams.updatedAt));
  return hydrateCoachedTeams(rows);
}

/** Active teams that `userId` belongs to, hydrated with their assigned coaches & assignment counts. */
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
 * Eligible team coaches for manager dropdowns (non-banned, non-test users who
 * are Admins or hold a role granting `team_coaching.coach`). Uses a single SQL
 * query backed by the cached policy snapshot (zero N+1 queries).
 */
export async function listEligibleTeamCoaches(): Promise<
  { id: string; name: string; cfHandle: string | null; cfRating: number | null }[]
> {
  const snapshot = await getPolicySnapshot();
  const eligibleRoleSlugs = snapshot.roles
    .filter((r) => r.isSuper || r.capabilities.includes("*") || r.capabilities.includes("team_coaching.coach"))
    .map((r) => r.slug);

  const accessCond =
    eligibleRoleSlugs.length > 0
      ? or(eq(users.isAdmin, true), inArray(userRoles.roleSlug, eligibleRoleSlugs))!
      : eq(users.isAdmin, true);

  const rows = await db
    .selectDistinctOn([users.id], {
      id: users.id,
      name: users.name,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
    })
    .from(users)
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.banned, false), isNull(users.testExpiresAt), accessCond))
    .orderBy(users.id, asc(users.name));

  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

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

  const [members, coaches, isMgr, canManageSoloCoaching] = await Promise.all([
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

  const isMember = members.some((m) => m.userId === viewer.id);
  const isCoach = coaches.some((c) => c.coachId === viewer.id);
  if (!isMember && !isCoach && !isMgr) return null;

  const canEdit = isCoach || isMgr;
  const viewerRole: "coach" | "manager" | "member" = isCoach ? "coach" : isMgr ? "manager" : "member";

  const [ideRooms, assignRows, goalRows, noteRows] = await Promise.all([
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
        title: teamCoachGoals.title,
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
  ]);

  const problemKeys = Array.from(
    new Set(assignRows.map((a) => a.problemKey).filter((k): k is string => Boolean(k))),
  );
  const memberIds = members.map((m) => m.userId);
  const solvedByKey = new Map<string, Set<string>>();
  if (problemKeys.length > 0 && memberIds.length > 0) {
    const solveRows = await db
      .select({ userId: solves.userId, problemKey: solves.problemKey })
      .from(solves)
      .where(and(inArray(solves.userId, memberIds), inArray(solves.problemKey, problemKeys)));
    for (const s of solveRows) {
      const set = solvedByKey.get(s.problemKey) ?? new Set<string>();
      set.add(s.userId);
      solvedByKey.set(s.problemKey, set);
    }
  }

  const nowMs = Date.now();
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

  const activeOneOnOne = memberIds.length
    ? await db
        .select({
          traineeId: coachings.traineeId,
          coachId: coachings.coachId,
          coachName: users.name,
        })
        .from(coachings)
        .leftJoin(users, eq(users.id, coachings.coachId))
        .where(and(inArray(coachings.traineeId, memberIds), isNull(coachings.endedAt)))
    : [];
  const oneOnOneByMember = new Map(
    activeOneOnOne
      .filter((r): r is { traineeId: string; coachId: string | null; coachName: string | null } => Boolean(r.traineeId))
      .map((r) => [r.traineeId, { coachId: r.coachId, coachName: r.coachName }]),
  );

  const sharedNotes = noteRows.filter((n) => n.visibility === "shared");
  const privateNotes = canEdit ? noteRows.filter((n) => n.visibility === "coach_only") : [];

  return {
    team,
    members: members.map((m) => ({
      ...m,
      oneOnOneCoachId: oneOnOneByMember.get(m.userId)?.coachId ?? null,
      oneOnOneCoachName: oneOnOneByMember.get(m.userId)?.coachName ?? null,
    })),
    coaches,
    ideRooms,
    assignments,
    goals: goalRows,
    sharedNotes,
    privateNotes,
    viewerRole,
    canEdit,
    canManageSoloCoaching,
  };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

async function requireTeamCoachEdit(
  user: User,
  teamId: string,
): Promise<{ ok: true; slug: string; name: string } | { ok: false; error: string }> {
  if (!isUuid(teamId)) return { ok: false, error: "Team not found." };
  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { ok: false, error: "Team not found." };
  if (team.archivedAt) return { ok: false, error: "This team is archived and read-only." };
  const [isCoach, isMgr] = await Promise.all([
    isActiveCoachOfTeam(teamId, user.id),
    canManageTeamCoaching(user),
  ]);
  if (!isCoach && !isMgr) {
    return { ok: false, error: "Only an assigned team coach or team coaching manager can edit this workspace." };
  }
  return { ok: true, slug: team.slug, name: team.name };
}

/**
 * Atomically ensure `coachId` has an active approved row in `coaches` so they
 * immediately see their team members as individual students on `/coach`.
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
      approvedAt: now,
      approvedBy: approvedById,
    })
    .onConflictDoUpdate({
      target: coaches.userId,
      set: {
        approvedAt: sql`coalesce(${coaches.approvedAt}, ${now})`,
        approvedBy: sql`coalesce(${coaches.approvedBy}, ${approvedById})`,
        leftAt: null,
      },
    });
}

/**
 * Automatically enroll each solo-eligible team member (`!banned && !hidden && cfHandle`)
 * as a 1:1 student (`coachings`) under `coachId`. Serializes on the same
 * `pg_advisory_xact_lock(hashtext('coaching'))` lock as solo coaching to prevent
 * coaching-tree cycles and races with `stopCoaching` / `acceptOffer`.
 */
async function linkStudentsToTeamCoach(
  coachId: string,
  memberUserIds: string[],
  approvedById: string | null,
): Promise<{ linked: number; skippedExistingCoach: number }> {
  const candidateIds = memberUserIds.filter((id) => id !== coachId);
  if (candidateIds.length === 0) return { linked: 0, skippedExistingCoach: 0 };

  // Read config before opening the transaction so we never query `db` while `tx` holds the pool/lock.
  const { defaultCapacity } = await getCoachCapacityConfig();

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('coaching'))`);
    await ensureApprovedCoachRow(tx, coachId, approvedById, defaultCapacity);

    // Only enroll members eligible for solo coaching (verified CF handle, not hidden, not banned).
    const eligibleRows = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, candidateIds),
          eq(users.banned, false),
          eq(users.hidden, false),
          isNotNull(users.cfHandle),
        ),
      );
    const targets = eligibleRows.map((r) => r.id);
    if (targets.length === 0) return { linked: 0, skippedExistingCoach: 0 };

    const activeAll = await tx
      .select({ coachId: coachings.coachId, traineeId: coachings.traineeId })
      .from(coachings)
      .where(isNull(coachings.endedAt));

    const activeCoachOf = new Map<string, string>();
    for (const p of activeAll) {
      if (p.traineeId && p.coachId) activeCoachOf.set(p.traineeId, p.coachId);
    }

    const ancestorsOfCoach = new Set<string>([coachId]);
    let cur: string | undefined = coachId;
    while (cur && activeCoachOf.has(cur)) {
      const next: string = activeCoachOf.get(cur)!;
      if (ancestorsOfCoach.has(next)) break;
      ancestorsOfCoach.add(next);
      cur = next;
    }

    let linked = 0;
    let skippedExistingCoach = 0;
    const now = new Date();

    for (const traineeId of targets) {
      const existingCoach = activeCoachOf.get(traineeId);
      if (existingCoach) {
        if (existingCoach !== coachId) skippedExistingCoach += 1;
        continue;
      }
      if (ancestorsOfCoach.has(traineeId)) continue;

      const [pair] = await tx
        .insert(coachings)
        .values({ coachId, traineeId })
        .onConflictDoNothing()
        .returning({ id: coachings.id });
      if (!pair) continue;

      await tx.delete(coachPool).where(eq(coachPool.userId, traineeId));
      await tx.delete(coachStars).where(eq(coachStars.traineeId, traineeId));
      await tx
        .update(coachOffers)
        .set({ status: "declined", decidedAt: now })
        .where(and(eq(coachOffers.traineeId, traineeId), eq(coachOffers.status, "pending")));

      activeCoachOf.set(traineeId, coachId);
      linked += 1;
    }

    return { linked, skippedExistingCoach };
  });
}

/**
 * Called when a new student joins a team: if the team already has an active coach,
 * automatically enroll the student as a 1:1 trainee under that coach (unless they
 * already have another 1:1 coach).
 */
export async function syncNewMemberToTeamCoach(teamId: string, userId: string): Promise<void> {
  if (!isUuid(teamId) || !isUuid(userId)) return;
  const [primaryCoach] = await db
    .select({ coachId: teamCoaches.coachId, assignedById: teamCoaches.assignedById })
    .from(teamCoaches)
    .where(and(eq(teamCoaches.teamId, teamId), isNull(teamCoaches.endedAt)))
    .orderBy(asc(teamCoaches.startedAt))
    .limit(1);
  if (!primaryCoach || primaryCoach.coachId === userId) return;
  try {
    await linkStudentsToTeamCoach(primaryCoach.coachId, [userId], primaryCoach.assignedById);
  } catch (err) {
    console.error("[team-coaching] syncNewMemberToTeamCoach failed:", err);
  }
}

export async function assignCoachToTeam(
  actor: User,
  teamId: string,
  coachUserId: string,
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

  const eligible = await hasCapabilityByUserId({ id: coach.id, isAdmin: coach.isAdmin }, "team_coaching.coach");
  if (!eligible) {
    return { error: `${coach.name} does not have the Team Coach capability.` };
  }

  const [inserted] = await db
    .insert(teamCoaches)
    .values({
      teamId: team.id,
      coachId: coach.id,
      assignedById: actor.id,
    })
    .onConflictDoNothing()
    .returning({ id: teamCoaches.id });

  if (!inserted) {
    return { error: `${coach.name} is already coaching ${team.name}.` };
  }

  // Automatically add each eligible team member as a 1:1 student under this coach.
  const memberRows = await db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, team.id));

  let sync: { linked: number; skippedExistingCoach: number } | null = null;
  try {
    sync = await linkStudentsToTeamCoach(
      coach.id,
      memberRows.map((m) => m.userId),
      actor.id,
    );
  } catch (err) {
    console.error("[team-coaching] linkStudentsToTeamCoach failed:", err);
  }

  await Promise.all([
    notifyUser(coach.id, {
      category: "events",
      title: `Assigned as team coach: ${team.name}`,
      body: sync
        ? `${actor.name} assigned you to coach team ${team.name}. Eligible team members without an existing 1:1 coach were added under your Coaching Dashboard.`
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
  if (!sync) {
    details.push("automatic 1:1 student linking failed — pair members manually if needed");
  } else {
    if (sync.linked > 0) details.push(`${sync.linked} member${sync.linked === 1 ? "" : "s"} linked as 1:1 student${sync.linked === 1 ? "" : "s"}`);
    if (sync.skippedExistingCoach > 0) details.push(`${sync.skippedExistingCoach} already had another 1:1 coach`);
  }
  const suffix = details.length ? ` (${details.join("; ")})` : "";
  return { ok: `Assigned ${coach.name} to coach ${team.name}${suffix}.`, slug: team.slug };
}

export async function unassignCoachFromTeam(
  actor: User,
  teamId: string,
  coachId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!(await canManageTeamCoaching(actor))) {
    return { error: "Only Team Coaching Managers can unassign team coaches." };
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
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const v = validateTeamAssignmentInput(raw);
  if (!v.ok) return { error: v.error };

  await db.insert(teamCoachAssignments).values({
    teamId,
    createdById: actor.id,
    kind: v.data.kind,
    title: v.data.title,
    problemKey: v.data.problemKey,
    url: v.data.url,
    note: v.data.note,
    dueAt: v.data.dueAt,
  });

  return { ok: `Added "${v.data.title}" to the team practice set.`, slug: auth.slug };
}

export async function toggleTeamAssignmentDone(
  actor: User,
  teamId: string,
  assignmentId: string,
  done: boolean,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  if (!isUuid(teamId) || !isUuid(assignmentId)) return { error: "Assignment not found." };

  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };
  if (team.archivedAt) return { error: "This team is archived and read-only." };

  const [[member], isCoach, isMgr] = await Promise.all([
    db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, actor.id))),
    isActiveCoachOfTeam(teamId, actor.id),
    canManageTeamCoaching(actor),
  ]);
  if (!member && !isCoach && !isMgr) return { error: "Not authorized." };

  const [updated] = await db
    .update(teamCoachAssignments)
    .set({ doneAt: done ? new Date() : null, doneById: done ? actor.id : null })
    .where(and(eq(teamCoachAssignments.id, assignmentId), eq(teamCoachAssignments.teamId, teamId), isNull(teamCoachAssignments.removedAt)))
    .returning({ id: teamCoachAssignments.id });
  if (!updated) return { error: "Assignment not found." };

  return { ok: done ? "Marked as done." : "Reopened assignment.", slug: team.slug };
}

export async function removeTeamCoachAssignment(
  actor: User,
  teamId: string,
  assignmentId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(assignmentId)) return { error: "Assignment not found." };

  const [removed] = await db
    .update(teamCoachAssignments)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(teamCoachAssignments.id, assignmentId),
        eq(teamCoachAssignments.teamId, teamId),
        isNull(teamCoachAssignments.removedAt),
      ),
    )
    .returning({ id: teamCoachAssignments.id });
  if (!removed) return { error: "Assignment not found." };

  return { ok: "Assignment removed.", slug: auth.slug };
}

export async function addTeamCoachGoal(
  actor: User,
  teamId: string,
  raw: { title?: string | null; dueDate?: string | null },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const v = validateTeamGoalInput(raw);
  if (!v.ok) return { error: v.error };

  await db.insert(teamCoachGoals).values({
    teamId,
    createdById: actor.id,
    title: v.data.title,
    dueAt: v.data.dueAt,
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
  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };
  if (team.archivedAt) return { error: "This team is archived and read-only." };

  const [[member], isCoach, isMgr] = await Promise.all([
    db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, actor.id))),
    isActiveCoachOfTeam(teamId, actor.id),
    canManageTeamCoaching(actor),
  ]);
  if (!member && !isCoach && !isMgr) return { error: "Not authorized." };

  const [updated] = await db
    .update(teamCoachGoals)
    .set({ doneAt: done ? new Date() : null })
    .where(and(eq(teamCoachGoals.id, goalId), eq(teamCoachGoals.teamId, teamId), isNull(teamCoachGoals.deletedAt)))
    .returning({ id: teamCoachGoals.id });
  if (!updated) return { error: "Goal not found." };

  return { ok: done ? "Goal completed." : "Goal reopened.", slug: team.slug };
}

export async function deleteTeamCoachGoal(
  actor: User,
  teamId: string,
  goalId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(goalId)) return { error: "Goal not found." };

  const [deleted] = await db
    .update(teamCoachGoals)
    .set({ deletedAt: new Date() })
    .where(and(eq(teamCoachGoals.id, goalId), eq(teamCoachGoals.teamId, teamId), isNull(teamCoachGoals.deletedAt)))
    .returning({ id: teamCoachGoals.id });
  if (!deleted) return { error: "Goal not found." };

  return { ok: "Goal removed.", slug: auth.slug };
}

export async function addTeamCoachNote(
  actor: User,
  teamId: string,
  raw: { body?: string | null; visibility?: string | null },
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };

  const v = validateTeamNoteInput(raw);
  if (!v.ok) return { error: v.error };

  const [inserted] = await db
    .insert(teamCoachNotes)
    .values({
      teamId,
      authorId: actor.id,
      visibility: v.data.visibility,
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
            title: `New coach feedback for ${auth.name}`,
            body: `${actor.name} posted session feedback for ${auth.name}.`,
            url: `/coach/teams/${auth.slug}`,
            actorId: actor.id,
            dedupeKey: `team-coach-note:${inserted.id}:${m.userId}`,
          }).catch(() => null),
        ),
    );
  }

  return {
    ok: v.data.visibility === "shared" ? "Session feedback shared with the team." : "Private coach note saved.",
    slug: auth.slug,
  };
}

export async function deleteTeamCoachNote(
  actor: User,
  teamId: string,
  noteId: string,
): Promise<TeamCoachingResult<{ slug?: string }>> {
  const auth = await requireTeamCoachEdit(actor, teamId);
  if (!auth.ok) return { error: auth.error };
  if (!isUuid(noteId)) return { error: "Note not found." };

  const [deleted] = await db
    .update(teamCoachNotes)
    .set({ deletedAt: new Date() })
    .where(and(eq(teamCoachNotes.id, noteId), eq(teamCoachNotes.teamId, teamId), isNull(teamCoachNotes.deletedAt)))
    .returning({ id: teamCoachNotes.id });
  if (!deleted) return { error: "Note not found." };

  return { ok: "Note deleted.", slug: auth.slug };
}
