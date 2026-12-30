import "server-only";
import crypto from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, isNotNull, or, sql } from "drizzle-orm";
import { db, teamCoaches, teamExternalMembers, teamIdeRooms, teamInvites, teamMembers, teams, users } from "@/db";
import type { User } from "./auth";
import { findMemberByHandleAlias } from "./cf-handles";
import { extractStudentIdFromEmail } from "./form-schema";
import type { ArenaTeamPrefillOption } from "./form-teams-projection";
import { notifyUser } from "./notify";
import { hasCapabilityByUserId } from "./policy";
import { syncNewMemberToTeamCoach } from "./team-coaching";
import {
  escapeLike,
  isUuid,
  normalizeJoinCode,
  parseIdeRoomTitle,
  parseTeamInput,
  slugifyTeamName,
  sortTeamMembers,
  TEAM_MAX_ACTIVE_ROOMS,
  TEAM_MAX_CONTEST_LABEL,
  type TeamExportRow,
  type TeamRole,
  type TeamVisibility,
} from "./team-rules";

export type TeamWho = Pick<User, "id" | "isAdmin">;
export type TeamActionResult<T = Record<string, never>> = ({ ok: string } & T) | { error: string };

/** Anyone whose policy grants `teams.manage` (admins by default, or custom roles). */
export async function canManageTeams(user: TeamWho | null | undefined): Promise<boolean> {
  if (!user) return false;
  return hasCapabilityByUserId(user, "teams.manage");
}

function randomCode(len = 8): string {
  // Unambiguous uppercase alphabet (no 0/O, 1/I/L).
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

function randomHex(len = 6): string {
  return crypto.randomBytes(Math.ceil(len / 2)).toString("hex").slice(0, len);
}

async function allocateUniqueSlug(name: string): Promise<string> {
  const base = slugifyTeamName(name);
  const [existing] = await db.select({ id: teams.id }).from(teams).where(eq(teams.slug, base));
  if (!existing) return base;
  for (let i = 0; i < 6; i++) {
    const candidate = `${base.slice(0, 36)}-${randomHex(4)}`;
    const [clash] = await db.select({ id: teams.id }).from(teams).where(eq(teams.slug, candidate));
    if (!clash) return candidate;
  }
  return `${base.slice(0, 30)}-${randomHex(8)}`;
}

async function allocateUniqueJoinCode(): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = randomCode(8);
    const [clash] = await db.select({ id: teams.id }).from(teams).where(eq(teams.joinCode, code));
    if (!clash) return code;
  }
  return randomCode(10);
}

export type PublicTeamMember = {
  userId: string;
  role: TeamRole;
  name: string;
  cfHandle: string | null;
  cfRating: number | null;
  batch: number | null;
  kind: string;
  joinedAt: Date;
};

export type FullTeamMember = PublicTeamMember & {
  email: string;
  studentId: string | null;
  discordLinked: boolean;
};

export type PublicExternalTeamMember = {
  id: string;
  role: TeamRole;
  name: string;
  cfHandle: string | null;
  addedAt: Date;
};

export type FullExternalTeamMember = PublicExternalTeamMember & {
  email: string | null;
  studentId: string | null;
};

export type TeamSummary = {
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  cfTeamName: string | null;
  bio: string | null;
  maxSize: number;
  visibility: TeamVisibility;
  archivedAt: Date | null;
  createdAt: Date;
  myRole?: TeamRole;
  members: PublicTeamMember[];
  externalMembers: PublicExternalTeamMember[];
};

export type PendingTeamInvite = {
  id: string;
  teamId: string;
  teamSlug: string;
  teamName: string;
  visibility: TeamVisibility;
  contestLabel: string | null;
  maxSize: number;
  memberCount: number;
  invitedByName: string | null;
  invitedByHandle: string | null;
  createdAt: Date;
};

export type TeamIdeRoomRow = {
  id: string;
  roomId: string;
  title: string;
  createdById: string | null;
  createdByName: string | null;
  archivedAt: Date | null;
  createdAt: Date;
};

export type TeamDetail = {
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  cfTeamName: string | null;
  bio: string | null;
  maxSize: number;
  visibility: TeamVisibility;
  archivedAt: Date | null;
  createdAt: Date;
  viewerRole: TeamRole | null;
  isManager: boolean;
  canSeePrivate: boolean;
  canManage: boolean;
  joinCode: string | null;
  members: (PublicTeamMember | FullTeamMember)[];
  externalMembers: (PublicExternalTeamMember | FullExternalTeamMember)[];
  pendingInvites: {
    id: string;
    inviteeId: string;
    inviteeName: string;
    inviteeHandle: string | null;
    inviteeEmail: string;
    createdAt: Date;
  }[];
  ideRooms: TeamIdeRoomRow[];
};

async function attachPublicMembers<T extends { id: string }>(
  teamRows: T[],
): Promise<Map<string, PublicTeamMember[]>> {
  const map = new Map<string, PublicTeamMember[]>();
  if (teamRows.length === 0) return map;
  const ids = teamRows.map((t) => t.id);
  const memberRows = await db
    .select({
      teamId: teamMembers.teamId,
      userId: users.id,
      role: teamMembers.role,
      name: users.name,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
      batch: users.batch,
      kind: users.kind,
      joinedAt: teamMembers.joinedAt,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(inArray(teamMembers.teamId, ids));

  for (const row of memberRows) {
    const list = map.get(row.teamId) ?? [];
    list.push({
      userId: row.userId,
      role: row.role,
      name: row.name,
      cfHandle: row.cfHandle,
      cfRating: row.cfRating,
      batch: row.batch,
      kind: row.kind,
      joinedAt: row.joinedAt,
    });
    map.set(row.teamId, list);
  }
  for (const [tid, list] of map) {
    map.set(tid, sortTeamMembers(list));
  }
  return map;
}

async function attachPublicExternalMembers<T extends { id: string }>(
  teamRows: T[],
): Promise<Map<string, PublicExternalTeamMember[]>> {
  const map = new Map<string, PublicExternalTeamMember[]>();
  if (teamRows.length === 0) return map;
  const ids = teamRows.map((t) => t.id);
  const rows = await db
    .select({
      id: teamExternalMembers.id,
      teamId: teamExternalMembers.teamId,
      role: teamExternalMembers.role,
      name: teamExternalMembers.name,
      cfHandle: teamExternalMembers.cfHandle,
      addedAt: teamExternalMembers.addedAt,
    })
    .from(teamExternalMembers)
    .where(inArray(teamExternalMembers.teamId, ids));

  for (const row of rows) {
    const list = map.get(row.teamId) ?? [];
    list.push({
      id: row.id,
      role: row.role,
      name: row.name,
      cfHandle: row.cfHandle,
      addedAt: row.addedAt,
    });
    map.set(row.teamId, list);
  }
  for (const [tid, list] of map) {
    map.set(tid, sortTeamMembers(list));
  }
  return map;
}

/** Count of pending team invites for a user (used for nav badge). */
export async function countPendingTeamInvites(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teamInvites)
    .innerJoin(teams, eq(teams.id, teamInvites.teamId))
    .where(and(eq(teamInvites.inviteeId, userId), eq(teamInvites.status, "pending"), isNull(teams.archivedAt)));
  return row?.n ?? 0;
}

/** Teams the signed-in user belongs to (active first, then archived). */
export async function listMyTeams(userId: string): Promise<TeamSummary[]> {
  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      cfTeamName: teams.cfTeamName,
      bio: teams.bio,
      maxSize: teams.maxSize,
      visibility: teams.visibility,
      archivedAt: teams.archivedAt,
      createdAt: teams.createdAt,
      myRole: teamMembers.role,
    })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, userId))
    .orderBy(sql`${teams.archivedAt} is not null`, desc(teams.updatedAt));

  const [byTeam, extByTeam] = await Promise.all([
    attachPublicMembers(rows),
    attachPublicExternalMembers(rows),
  ]);
  return rows.map((r) => ({
    ...r,
    members: byTeam.get(r.id) ?? [],
    externalMembers: extByTeam.get(r.id) ?? [],
  }));
}

/** Public active teams for the /teams directory. */
export async function listPublicTeams(query?: string): Promise<TeamSummary[]> {
  const q = query?.trim();
  const conds = [eq(teams.visibility, "public"), isNull(teams.archivedAt)];
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conds.push(or(ilike(teams.name, pattern), ilike(teams.contestLabel, pattern), ilike(teams.cfTeamName, pattern))!);
  }

  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      cfTeamName: teams.cfTeamName,
      bio: teams.bio,
      maxSize: teams.maxSize,
      visibility: teams.visibility,
      archivedAt: teams.archivedAt,
      createdAt: teams.createdAt,
    })
    .from(teams)
    .where(and(...conds))
    .orderBy(desc(teams.createdAt))
    .limit(100);

  const [byTeam, extByTeam] = await Promise.all([
    attachPublicMembers(rows),
    attachPublicExternalMembers(rows),
  ]);
  return rows.map((r) => ({
    ...r,
    members: byTeam.get(r.id) ?? [],
    externalMembers: extByTeam.get(r.id) ?? [],
  }));
}

/** Pending invites received by a user for active teams. */
export async function listPendingInvitesForUser(userId: string): Promise<PendingTeamInvite[]> {
  const rows = await db
    .select({
      id: teamInvites.id,
      teamId: teams.id,
      teamSlug: teams.slug,
      teamName: teams.name,
      visibility: teams.visibility,
      contestLabel: teams.contestLabel,
      maxSize: teams.maxSize,
      invitedByName: users.name,
      invitedByHandle: users.cfHandle,
      createdAt: teamInvites.createdAt,
    })
    .from(teamInvites)
    .innerJoin(teams, eq(teams.id, teamInvites.teamId))
    .leftJoin(users, eq(users.id, teamInvites.invitedById))
    .where(and(eq(teamInvites.inviteeId, userId), eq(teamInvites.status, "pending"), isNull(teams.archivedAt)))
    .orderBy(desc(teamInvites.createdAt));

  if (rows.length === 0) return [];
  const teamIds = [...new Set(rows.map((r) => r.teamId))];
  const [counts, extCounts] = await Promise.all([
    db
      .select({ teamId: teamMembers.teamId, n: sql<number>`count(*)::int` })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, teamIds))
      .groupBy(teamMembers.teamId),
    db
      .select({ teamId: teamExternalMembers.teamId, n: sql<number>`count(*)::int` })
      .from(teamExternalMembers)
      .where(inArray(teamExternalMembers.teamId, teamIds))
      .groupBy(teamExternalMembers.teamId),
  ]);
  const countMap = new Map(counts.map((c) => [c.teamId, c.n]));
  const extCountMap = new Map(extCounts.map((c) => [c.teamId, c.n]));

  return rows.map((r) => ({
    ...r,
    memberCount: (countMap.get(r.teamId) ?? 0) + (extCountMap.get(r.teamId) ?? 0),
  }));
}

/** Load a single team with strict visibility and privacy enforcement. */
export async function getTeamDetail(slug: string, viewer: TeamWho | null): Promise<TeamDetail | null> {
  const [team] = await db.select().from(teams).where(eq(teams.slug, slug));
  if (!team) return null;

  const isManager = await canManageTeams(viewer);
  const memberRows = await db
    .select({
      userId: users.id,
      role: teamMembers.role,
      name: users.name,
      email: users.email,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
      batch: users.batch,
      studentId: users.studentId,
      kind: users.kind,
      discordId: users.discordId,
      joinedAt: teamMembers.joinedAt,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, team.id));

  const myRow = viewer ? memberRows.find((m) => m.userId === viewer.id) : null;
  const viewerRole: TeamRole | null = myRow?.role ?? null;
  const isMember = Boolean(viewerRole);

  const [isCoach, isCoachingManager] = viewer
    ? await Promise.all([
        db
          .select({ id: teamCoaches.id })
          .from(teamCoaches)
          .where(and(eq(teamCoaches.teamId, team.id), eq(teamCoaches.coachId, viewer.id), isNull(teamCoaches.endedAt)))
          .then((r) => r.length > 0),
        hasCapabilityByUserId(viewer, "team_coaching.manage"),
      ])
    : [false, false];

  const canAccessIdeRooms = isMember || isManager || isCoach || isCoachingManager;

  // Private teams are invisible to non-members (unless viewer is an assigned coach or manager).
  if (team.visibility === "private" && !canAccessIdeRooms) {
    return null;
  }

  // PII (emails, student IDs, joinCode, pendingInvites) stays strictly scoped to team members & teams.manage.
  const canSeePrivate = isMember || isManager;
  const canManage = viewerRole === "captain" || isManager;

  const sortedMembers = sortTeamMembers(
    memberRows.map((m) =>
      canSeePrivate
        ? ({
            userId: m.userId,
            role: m.role,
            name: m.name,
            email: m.email,
            studentId: m.studentId ?? extractStudentIdFromEmail(m.email),
            cfHandle: m.cfHandle,
            cfRating: m.cfRating,
            batch: m.batch,
            kind: m.kind,
            discordLinked: Boolean(m.discordId),
            joinedAt: m.joinedAt,
          } satisfies FullTeamMember)
        : ({
            userId: m.userId,
            role: m.role,
            name: m.name,
            cfHandle: m.cfHandle,
            cfRating: m.cfRating,
            batch: m.batch,
            kind: m.kind,
            joinedAt: m.joinedAt,
          } satisfies PublicTeamMember),
    ),
  );

  const [externalRows, pendingInvites, ideRooms] = await Promise.all([
    db
      .select({
        id: teamExternalMembers.id,
        role: teamExternalMembers.role,
        name: teamExternalMembers.name,
        email: teamExternalMembers.email,
        studentId: teamExternalMembers.studentId,
        cfHandle: teamExternalMembers.cfHandle,
        addedAt: teamExternalMembers.addedAt,
      })
      .from(teamExternalMembers)
      .where(eq(teamExternalMembers.teamId, team.id)),
    canSeePrivate
      ? db
          .select({
            id: teamInvites.id,
            inviteeId: users.id,
            inviteeName: users.name,
            inviteeHandle: users.cfHandle,
            inviteeEmail: users.email,
            createdAt: teamInvites.createdAt,
          })
          .from(teamInvites)
          .innerJoin(users, eq(users.id, teamInvites.inviteeId))
          .where(and(eq(teamInvites.teamId, team.id), eq(teamInvites.status, "pending")))
          .orderBy(desc(teamInvites.createdAt))
      : Promise.resolve([]),
    canAccessIdeRooms
      ? db
          .select({
            id: teamIdeRooms.id,
            roomId: teamIdeRooms.roomId,
            title: teamIdeRooms.title,
            createdById: teamIdeRooms.createdById,
            createdByName: users.name,
            archivedAt: teamIdeRooms.archivedAt,
            createdAt: teamIdeRooms.createdAt,
          })
          .from(teamIdeRooms)
          .leftJoin(users, eq(users.id, teamIdeRooms.createdById))
          .where(and(eq(teamIdeRooms.teamId, team.id), isNull(teamIdeRooms.archivedAt)))
          .orderBy(desc(teamIdeRooms.createdAt))
      : Promise.resolve([]),
  ]);

  const sortedExternalMembers = sortTeamMembers(
    externalRows.map((m) =>
      canSeePrivate
        ? ({
            id: m.id,
            role: m.role,
            name: m.name,
            email: m.email,
            studentId: m.studentId ?? extractStudentIdFromEmail(m.email),
            cfHandle: m.cfHandle,
            addedAt: m.addedAt,
          } satisfies FullExternalTeamMember)
        : ({
            id: m.id,
            role: m.role,
            name: m.name,
            cfHandle: m.cfHandle,
            addedAt: m.addedAt,
          } satisfies PublicExternalTeamMember),
    ),
  );

  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    contestLabel: team.contestLabel,
    cfTeamName: team.cfTeamName,
    bio: team.bio,
    maxSize: team.maxSize,
    visibility: team.visibility,
    archivedAt: team.archivedAt,
    createdAt: team.createdAt,
    viewerRole,
    isManager,
    canSeePrivate,
    canManage,
    joinCode: canSeePrivate ? team.joinCode : null,
    members: sortedMembers,
    externalMembers: sortedExternalMembers,
    pendingInvites,
    ideRooms,
  };
}

/** Preview a team by join code (for /teams/join/[code] landing page; no private details leaked). */
export async function getTeamByJoinCode(rawCode: string) {
  const code = normalizeJoinCode(rawCode);
  if (!code) return null;
  const [team] = await db.select().from(teams).where(eq(teams.joinCode, code));
  if (!team) return null;
  const [members, externalMembers] = await Promise.all([
    db
      .select({
        userId: users.id,
        role: teamMembers.role,
        name: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        batch: users.batch,
        kind: users.kind,
        joinedAt: teamMembers.joinedAt,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.teamId, team.id)),
    db
      .select({
        id: teamExternalMembers.id,
        role: teamExternalMembers.role,
        name: teamExternalMembers.name,
        cfHandle: teamExternalMembers.cfHandle,
        addedAt: teamExternalMembers.addedAt,
      })
      .from(teamExternalMembers)
      .where(eq(teamExternalMembers.teamId, team.id)),
  ]);
  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    contestLabel: team.contestLabel,
    bio: team.bio,
    maxSize: team.maxSize,
    visibility: team.visibility,
    archivedAt: team.archivedAt,
    members: sortTeamMembers(members),
    externalMembers: sortTeamMembers(externalMembers),
  };
}

/** Manager view & CSV export dataset (includes private/archived teams & full member details). */
export async function listTeamsForManager(opts?: {
  status?: "active" | "archived" | "all";
  contestLabel?: string;
  query?: string;
  limit?: number;
}): Promise<TeamExportRow[]> {
  const status = opts?.status ?? "active";
  const contestLabel = opts?.contestLabel?.trim();
  const q = opts?.query?.trim();
  const limit = Math.min(Math.max(opts?.limit ?? 500, 1), 2000);
  const conds = [];
  if (status === "active") conds.push(isNull(teams.archivedAt));
  if (status === "archived") conds.push(isNotNull(teams.archivedAt));
  if (contestLabel === "__none__") {
    conds.push(or(isNull(teams.contestLabel), eq(teams.contestLabel, ""))!);
  } else if (contestLabel) {
    conds.push(eq(teams.contestLabel, contestLabel));
  }
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conds.push(or(ilike(teams.name, pattern), ilike(teams.contestLabel, pattern), ilike(teams.cfTeamName, pattern))!);
  }

  const teamRows = await db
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
    .limit(limit);

  if (teamRows.length === 0) return [];
  const ids = teamRows.map((t) => t.id);
  const [memberRows, externalRows] = await Promise.all([
    db
      .select({
        teamId: teamMembers.teamId,
        role: teamMembers.role,
        name: users.name,
        email: users.email,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
        batch: users.batch,
        studentId: users.studentId,
        discordId: users.discordId,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(inArray(teamMembers.teamId, ids)),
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
      .where(inArray(teamExternalMembers.teamId, ids)),
  ]);

  const byTeam = new Map<string, TeamExportRow["members"]>();
  for (const m of memberRows) {
    const list = byTeam.get(m.teamId) ?? [];
    list.push({
      role: m.role,
      name: m.name,
      email: m.email,
      cfHandle: m.cfHandle,
      cfRating: m.cfRating,
      batch: m.batch,
      studentId: m.studentId,
      discordLinked: Boolean(m.discordId),
    });
    byTeam.set(m.teamId, list);
  }
  for (const ext of externalRows) {
    const list = byTeam.get(ext.teamId) ?? [];
    list.push({
      role: ext.role,
      name: ext.name,
      email: ext.email ?? "",
      cfHandle: ext.cfHandle,
      cfRating: null,
      batch: null,
      studentId: ext.studentId ?? extractStudentIdFromEmail(ext.email),
      discordLinked: false,
      isExternal: true,
    });
    byTeam.set(ext.teamId, list);
  }

  return teamRows.map((t) => ({
    name: t.name,
    slug: t.slug,
    contestLabel: t.contestLabel,
    cfTeamName: t.cfTeamName,
    visibility: t.visibility,
    archivedAt: t.archivedAt,
    maxSize: t.maxSize,
    createdAt: t.createdAt,
    members: sortTeamMembers(byTeam.get(t.id) ?? []),
  }));
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createTeam(
  user: User,
  raw: {
    name?: string | null;
    contestLabel?: string | null;
    cfTeamName?: string | null;
    bio?: string | null;
    maxSize?: string | number | null;
    visibility?: string | null;
  },
): Promise<TeamActionResult<{ slug: string }>> {
  const parsed = parseTeamInput(raw);
  if (!parsed.ok) return { error: parsed.error };

  const slug = await allocateUniqueSlug(parsed.data.name);
  const joinCode = await allocateUniqueJoinCode();

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(teams)
      .values({
        slug,
        name: parsed.data.name,
        contestLabel: parsed.data.contestLabel,
        cfTeamName: parsed.data.cfTeamName,
        bio: parsed.data.bio,
        maxSize: parsed.data.maxSize,
        visibility: parsed.data.visibility,
        joinCode,
        createdBy: user.id,
      })
      .returning({ id: teams.id });

    await tx.insert(teamMembers).values({
      teamId: created.id,
      userId: user.id,
      role: "captain",
    });
  });

  return { ok: "Team created.", slug };
}

async function requireTeamManagerOrCaptain(
  user: TeamWho,
  teamId: string,
): Promise<{ error: string } | { team: typeof teams.$inferSelect; isManager: boolean; isCaptain: boolean }> {
  if (!isUuid(teamId)) return { error: "Team not found." };
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };
  const [membership] = await db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id)));
  const isManager = await canManageTeams(user);
  if (membership?.role !== "captain" && !isManager) {
    return { error: "Only the team captain or a teams manager can do that." };
  }
  return { team, isManager, isCaptain: membership?.role === "captain" };
}

export async function updateTeam(
  user: TeamWho,
  teamId: string,
  raw: {
    name?: string | null;
    contestLabel?: string | null;
    cfTeamName?: string | null;
    bio?: string | null;
    maxSize?: string | number | null;
    visibility?: string | null;
  },
): Promise<TeamActionResult<{ slug: string }>> {
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };
  const parsed = parseTeamInput(raw);
  if (!parsed.ok) return { error: parsed.error };

  const preservedCfTeamName = raw.cfTeamName === undefined ? check.team.cfTeamName : parsed.data.cfTeamName;

  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.id, teamId)).for("update");
    if (!locked) return { error: "Team not found." };

    const [[{ n: arenaCount }], [{ n: extCount }]] = await Promise.all([
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, teamId)),
    ]);
    const currentCount = arenaCount + extCount;
    if (parsed.data.maxSize < currentCount) {
      return { error: `Team already has ${currentCount} members — remove someone before lowering the cap.` };
    }

    await tx
      .update(teams)
      .set({
        name: parsed.data.name,
        contestLabel: parsed.data.contestLabel,
        cfTeamName: preservedCfTeamName,
        bio: parsed.data.bio,
        maxSize: parsed.data.maxSize,
        visibility: parsed.data.visibility,
        updatedAt: new Date(),
      })
      .where(eq(teams.id, teamId));

    return { ok: "Team details saved.", slug: locked.slug };
  });
}

export async function setTeamArchived(
  user: TeamWho,
  teamId: string,
  archived: boolean,
): Promise<TeamActionResult<{ slug: string }>> {
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };

  await db
    .update(teams)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(eq(teams.id, teamId));

  return { ok: archived ? "Team archived." : "Team restored.", slug: check.team.slug };
}

function normalizeContestLabel(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; error: string } {
  const trimmed = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > TEAM_MAX_CONTEST_LABEL) {
    return { ok: false, error: `Contest label must be ${TEAM_MAX_CONTEST_LABEL} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}

const MAX_BULK_TEAMS = 500;

function parseBulkTeamIds(rawIds: string[]): { ok: true; ids: string[] } | { ok: false; error: string } {
  const ids = [...new Set(rawIds.map((id) => id.trim()).filter((id) => isUuid(id)))];
  if (ids.length === 0) return { ok: false, error: "Select at least one team first." };
  if (ids.length > MAX_BULK_TEAMS) {
    return { ok: false, error: `Select at most ${MAX_BULK_TEAMS} teams per bulk action.` };
  }
  return { ok: true, ids };
}

/** Manager-only inline update of a team's contest label. */
export async function setTeamContestLabel(
  user: TeamWho,
  teamId: string,
  rawLabel: string | null | undefined,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!(await canManageTeams(user))) return { error: "Only team managers can edit contest labels here." };
  if (!isUuid(teamId)) return { error: "Invalid team ID." };
  const parsed = normalizeContestLabel(rawLabel);
  if (!parsed.ok) return { error: parsed.error };

  const [updated] = await db
    .update(teams)
    .set({ contestLabel: parsed.value, updatedAt: new Date() })
    .where(eq(teams.id, teamId))
    .returning({ slug: teams.slug });
  if (!updated) return { error: "Team not found." };

  return {
    ok: parsed.value ? `Contest label set to "${parsed.value}".` : "Contest label cleared.",
    slug: updated.slug,
  };
}

/** Manager-only bulk archive / restore for selected teams. */
export async function bulkSetTeamsArchived(
  user: TeamWho,
  rawIds: string[],
  archived: boolean,
): Promise<TeamActionResult<{ count: number; slugs: string[] }>> {
  if (!(await canManageTeams(user))) return { error: "Only team managers can run bulk actions." };
  const parsedIds = parseBulkTeamIds(rawIds);
  if (!parsedIds.ok) return { error: parsedIds.error };

  const updated = await db
    .update(teams)
    .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
    .where(inArray(teams.id, parsedIds.ids))
    .returning({ slug: teams.slug });

  return {
    ok: `${updated.length} team${updated.length === 1 ? "" : "s"} ${archived ? "archived" : "restored"}.`,
    count: updated.length,
    slugs: updated.map((r) => r.slug),
  };
}

/** Manager-only bulk contest label assignment/clearing for selected teams. */
export async function bulkSetTeamsContestLabel(
  user: TeamWho,
  rawIds: string[],
  rawLabel: string | null | undefined,
): Promise<TeamActionResult<{ count: number; slugs: string[] }>> {
  if (!(await canManageTeams(user))) return { error: "Only team managers can run bulk actions." };
  const parsedIds = parseBulkTeamIds(rawIds);
  if (!parsedIds.ok) return { error: parsedIds.error };
  const parsed = normalizeContestLabel(rawLabel);
  if (!parsed.ok) return { error: parsed.error };

  const updated = await db
    .update(teams)
    .set({ contestLabel: parsed.value, updatedAt: new Date() })
    .where(inArray(teams.id, parsedIds.ids))
    .returning({ slug: teams.slug });

  return {
    ok: parsed.value
      ? `Set contest label "${parsed.value}" on ${updated.length} team${updated.length === 1 ? "" : "s"}.`
      : `Cleared contest label on ${updated.length} team${updated.length === 1 ? "" : "s"}.`,
    count: updated.length,
    slugs: updated.map((r) => r.slug),
  };
}

export async function setTeamJoinCode(
  user: TeamWho,
  teamId: string,
  mode: "rotate" | "disable",
): Promise<TeamActionResult<{ slug: string }>> {
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };
  const joinCode = mode === "disable" ? null : await allocateUniqueJoinCode();
  await db.update(teams).set({ joinCode, updatedAt: new Date() }).where(eq(teams.id, teamId));
  return {
    ok: mode === "disable" ? "Join link disabled." : "New join link generated.",
    slug: check.team.slug,
  };
}

export async function joinTeamByCode(
  user: User,
  rawCode: string,
): Promise<TeamActionResult<{ slug: string }>> {
  const code = normalizeJoinCode(rawCode);
  if (!code) return { error: "Enter a valid join code." };

  const result = await db.transaction(async (tx) => {
    const [team] = await tx
      .select({
        id: teams.id,
        slug: teams.slug,
        name: teams.name,
        maxSize: teams.maxSize,
        archivedAt: teams.archivedAt,
      })
      .from(teams)
      .where(eq(teams.joinCode, code))
      .for("update");
    if (!team) return { error: "No team matches that join code." } as const;
    if (team.archivedAt) return { error: "This team is archived and no longer accepting members." } as const;

    const [members, [{ n: extCount }]] = await Promise.all([
      tx
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, team.id)),
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, team.id)),
    ]);
    if (members.some((m) => m.userId === user.id)) {
      return { ok: "You're already on this team.", slug: team.slug } as const;
    }
    if (members.length + extCount >= team.maxSize) {
      return { error: `This team is full (${team.maxSize}/${team.maxSize}).` } as const;
    }

    await tx.insert(teamMembers).values({ teamId: team.id, userId: user.id, role: "member" });
    await tx
      .update(teamInvites)
      .set({ status: "accepted", decidedAt: new Date() })
      .where(and(eq(teamInvites.teamId, team.id), eq(teamInvites.inviteeId, user.id), eq(teamInvites.status, "pending")));
    await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, team.id));

    return { ok: `Joined ${team.name}!`, slug: team.slug, joinedTeamId: team.id } as const;
  });

  if ("error" in result) return result;
  if ("joinedTeamId" in result && result.joinedTeamId) {
    await syncNewMemberToTeamCoach(result.joinedTeamId, user.id);
  }
  return { ok: result.ok, slug: result.slug };
}

export async function inviteMemberToTeam(
  user: User,
  teamId: string,
  identifier: string,
): Promise<TeamActionResult<{ slug: string }>> {
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };
  if (check.team.archivedAt) return { error: "Restore the team before inviting new members." };

  const q = identifier.trim();
  if (!q) return { error: "Enter a Codeforces handle or PSUT email." };

  const lower = q.toLowerCase();
  let [target] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.banned, false), or(eq(users.cfHandleLower, lower), eq(users.email, lower))));
  if (!target && !lower.includes("@")) {
    const alias = await findMemberByHandleAlias(lower);
    if (alias && !alias.banned && !alias.hidden) {
      target = { id: alias.id, name: alias.name };
    }
  }
  if (!target) {
    return { error: `No Arena member found matching "${q}". Try their exact Codeforces handle or university email.` };
  }

  const [members, [{ n: extCount }]] = await Promise.all([
    db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(teamExternalMembers)
      .where(eq(teamExternalMembers.teamId, teamId)),
  ]);
  if (members.some((m) => m.userId === target.id)) {
    return { error: `${target.name} is already on this team.` };
  }
  if (members.length + extCount >= check.team.maxSize) {
    return { error: `Team is full (${check.team.maxSize}/${check.team.maxSize}).` };
  }

  const [inserted] = await db
    .insert(teamInvites)
    .values({
      teamId,
      inviteeId: target.id,
      invitedById: user.id,
      status: "pending",
    })
    .onConflictDoNothing()
    .returning({ id: teamInvites.id });

  if (!inserted) {
    return { error: `${target.name} already has a pending invite to this team.` };
  }

  const delivery = await notifyUser(target.id, {
    category: "events",
    title: `Team invite: ${check.team.name}`,
    body: `${user.name} invited you to join ${check.team.name}${check.team.contestLabel ? ` (${check.team.contestLabel})` : ""}.`,
    url: "/teams",
    actorId: user.id,
    dedupeKey: `team-invite:${inserted.id}`,
  }).catch(() => null);

  const delivered: string[] = [];
  if (delivery?.inApp) delivered.push("in-app");
  if (delivery?.discord) delivered.push("Discord");
  if (delivery?.email) delivered.push("email");
  const channels = delivered.length ? ` (${delivered.join(", ")} notified)` : "";
  return { ok: `Invite sent to ${target.name}${channels}.`, slug: check.team.slug };
}

export async function respondToTeamInvite(
  user: User,
  inviteId: string,
  accept: boolean,
): Promise<TeamActionResult<{ slug?: string }>> {
  if (!isUuid(inviteId)) return { error: "Invite not found or already handled." };

  const result = await db.transaction(async (tx) => {
    const [inv] = await tx
      .select({ id: teamInvites.id, teamId: teamInvites.teamId })
      .from(teamInvites)
      .where(and(eq(teamInvites.id, inviteId), eq(teamInvites.inviteeId, user.id), eq(teamInvites.status, "pending")));
    if (!inv) return { error: "Invite not found or already handled." };

    const [team] = await tx
      .select({
        id: teams.id,
        slug: teams.slug,
        name: teams.name,
        maxSize: teams.maxSize,
        archivedAt: teams.archivedAt,
      })
      .from(teams)
      .where(eq(teams.id, inv.teamId))
      .for("update");
    if (!team) return { error: "Team no longer exists." };

    if (!accept) {
      await tx.update(teamInvites).set({ status: "declined", decidedAt: new Date() }).where(eq(teamInvites.id, inviteId));
      return { ok: `Declined invite to ${team.name}.` };
    }

    if (team.archivedAt) return { error: "This team was archived." };
    const [members, [{ n: extCount }]] = await Promise.all([
      tx
        .select({ userId: teamMembers.userId })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, team.id)),
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, team.id)),
    ]);
    if (members.some((m) => m.userId === user.id)) {
      await tx.update(teamInvites).set({ status: "accepted", decidedAt: new Date() }).where(eq(teamInvites.id, inviteId));
      return { ok: `Already on ${team.name}.`, slug: team.slug };
    }
    if (members.length + extCount >= team.maxSize) {
      return { error: `${team.name} is already full (${team.maxSize}/${team.maxSize}).` };
    }

    await tx.insert(teamMembers).values({ teamId: team.id, userId: user.id, role: "member" });
    await tx.update(teamInvites).set({ status: "accepted", decidedAt: new Date() }).where(eq(teamInvites.id, inviteId));
    await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, team.id));

    return { ok: `Joined ${team.name}!`, slug: team.slug, joinedTeamId: team.id };
  });

  if ("joinedTeamId" in result && result.joinedTeamId) {
    await syncNewMemberToTeamCoach(result.joinedTeamId, user.id);
    return { ok: result.ok, slug: result.slug };
  }
  return result;
}

export async function cancelTeamInvite(
  user: TeamWho,
  teamId: string,
  inviteId: string,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!isUuid(inviteId)) return { error: "Invite not found." };
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };
  await db
    .update(teamInvites)
    .set({ status: "cancelled", decidedAt: new Date() })
    .where(and(eq(teamInvites.id, inviteId), eq(teamInvites.teamId, teamId), eq(teamInvites.status, "pending")));
  return { ok: "Invite cancelled.", slug: check.team.slug };
}

export async function removeTeamMember(
  user: TeamWho,
  teamId: string,
  targetUserId: string,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!isUuid(targetUserId)) return { error: "Member not found on this team." };
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };

  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.id, teamId)).for("update");
    if (!locked) return { error: "Team not found." };

    const [members, extMembers] = await Promise.all([
      tx
        .select({ userId: teamMembers.userId, role: teamMembers.role })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      tx
        .select({ id: teamExternalMembers.id, role: teamExternalMembers.role })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, teamId))
        .orderBy(asc(teamExternalMembers.addedAt)),
    ]);
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) return { error: "Member not found on this team." };
    if (target.role === "captain" && members.length > 1) {
      return { error: "Transfer captaincy to another member before removing the captain." };
    }

    await tx.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, targetUserId)));
    const shouldArchive = members.length <= 1 && extMembers.length === 0;
    if (members.length <= 1 && extMembers.length > 0 && !extMembers.some((e) => e.role === "captain")) {
      await tx
        .update(teamExternalMembers)
        .set({ role: "captain" })
        .where(eq(teamExternalMembers.id, extMembers[0].id));
    }
    if (shouldArchive) {
      await tx.update(teams).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(teams.id, teamId));
    } else {
      await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, teamId));
    }
    return { ok: "Member removed.", slug: locked.slug };
  });
}

export async function leaveTeam(
  user: User,
  teamId: string,
): Promise<TeamActionResult<{ slug: string; archived: boolean }>> {
  if (!isUuid(teamId)) return { error: "Team not found." };

  return db.transaction(async (tx) => {
    const [team] = await tx
      .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
      .from(teams)
      .where(eq(teams.id, teamId))
      .for("update");
    if (!team) return { error: "Team not found." };

    const [members, extMembers] = await Promise.all([
      tx
        .select({ userId: teamMembers.userId, role: teamMembers.role })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      tx
        .select({ id: teamExternalMembers.id, role: teamExternalMembers.role })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, teamId))
        .orderBy(asc(teamExternalMembers.addedAt)),
    ]);
    const me = members.find((m) => m.userId === user.id);
    if (!me) return { error: "You are not on this team." };
    if (me.role === "captain" && members.length > 1) {
      return { error: "Transfer captaincy to a teammate before leaving." };
    }

    const shouldArchive = members.length <= 1 && extMembers.length === 0;
    await tx.delete(teamMembers).where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id)));
    if (members.length <= 1 && extMembers.length > 0 && !extMembers.some((e) => e.role === "captain")) {
      await tx
        .update(teamExternalMembers)
        .set({ role: "captain" })
        .where(eq(teamExternalMembers.id, extMembers[0].id));
    }
    await tx
      .update(teams)
      .set({ archivedAt: shouldArchive ? new Date() : team.archivedAt, updatedAt: new Date() })
      .where(eq(teams.id, teamId));

    return {
      ok: shouldArchive ? `Left ${team.name} (team archived).` : `Left ${team.name}.`,
      slug: team.slug,
      archived: shouldArchive,
    };
  });
}

export async function transferCaptaincy(
  user: TeamWho,
  teamId: string,
  newCaptainId: string,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!isUuid(newCaptainId)) return { error: "Target user is not on this team." };
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };

  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.id, teamId)).for("update");
    if (!locked) return { error: "Team not found." };

    const [target] = await tx
      .select({ role: teamMembers.role })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, newCaptainId)));
    if (!target) return { error: "Target user is not on this team." };
    if (target.role === "captain") return { ok: "Already the captain.", slug: locked.slug };

    await tx
      .update(teamMembers)
      .set({ role: "member" })
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "captain")));
    await tx
      .update(teamMembers)
      .set({ role: "captain" })
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, newCaptainId)));
    await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, teamId));

    return { ok: "Captaincy transferred.", slug: locked.slug };
  });
}

const IDE_SERVER_URL = (process.env.IDE_INTERNAL_URL?.trim() || process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com").replace(/\/+$/, "");

async function provisionIdeRoomOnServer(opts: {
  title: string;
  ownerName: string;
  ownerHandle?: string | null;
}): Promise<{ ok: true; roomId: string; roomSecret: string } | { ok: false; error: string }> {
  const roomSecret = crypto.randomBytes(24).toString("base64url");
  try {
    const res = await fetch(`${IDE_SERVER_URL}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: opts.title.slice(0, 60),
        ownerName: opts.ownerName.slice(0, 32) || "Captain",
        joinMode: "open",
        defaultRole: "editor",
        password: roomSecret,
        ...(opts.ownerHandle ? { ownerArena: { handle: opts.ownerHandle } } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      return { ok: false, error: data?.error || `PXL IDE returned HTTP ${res.status}.` };
    }
    const created = (await res.json()) as { id?: string };
    if (!created.id) return { ok: false, error: "PXL IDE did not return a room ID." };
    return { ok: true, roomId: created.id, roomSecret };
  } catch {
    return { ok: false, error: "Could not reach the PXL IDE room server. Make sure PXL IDE is running." };
  }
}

async function ideRoomExistsOnServer(roomId: string): Promise<boolean> {
  try {
    const res = await fetch(`${IDE_SERVER_URL}/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "GET",
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createTeamIdeRoom(
  user: User,
  teamId: string,
  rawTitle: string,
): Promise<TeamActionResult<{ slug: string; roomId: string }>> {
  if (!isUuid(teamId)) return { error: "Team not found." };
  const [team] = await db
    .select({ id: teams.id, slug: teams.slug, name: teams.name, archivedAt: teams.archivedAt })
    .from(teams)
    .where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };
  if (team.archivedAt) return { error: "Restore the team before creating new IDE rooms." };

  const [[membership], [coachRow], isManager, isCoachingManager] = await Promise.all([
    db
      .select({ role: teamMembers.role })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id))),
    db
      .select({ id: teamCoaches.id })
      .from(teamCoaches)
      .where(and(eq(teamCoaches.teamId, teamId), eq(teamCoaches.coachId, user.id), isNull(teamCoaches.endedAt))),
    canManageTeams(user),
    hasCapabilityByUserId(user, "team_coaching.manage"),
  ]);
  if (!membership && !coachRow && !isManager && !isCoachingManager) {
    return { error: "Only team members or assigned coaches can create IDE rooms for this team." };
  }

  const parsed = parseIdeRoomTitle(rawTitle);
  if (!parsed.ok) return { error: parsed.error };

  const [{ n: activeCount }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teamIdeRooms)
    .where(and(eq(teamIdeRooms.teamId, teamId), isNull(teamIdeRooms.archivedAt)));
  if (activeCount >= TEAM_MAX_ACTIVE_ROOMS) {
    return { error: `Teams can have up to ${TEAM_MAX_ACTIVE_ROOMS} active IDE rooms. Archive an older room first.` };
  }

  const provisioned = await provisionIdeRoomOnServer({
    title: `${team.name} · ${parsed.title}`,
    ownerName: user.name,
    ownerHandle: user.cfHandle,
  });
  if (!provisioned.ok) {
    return { error: provisioned.error };
  }

  await db.insert(teamIdeRooms).values({
    teamId,
    roomId: provisioned.roomId,
    roomSecret: provisioned.roomSecret,
    title: parsed.title,
    createdById: user.id,
  });

  return { ok: `Created team-only room "${parsed.title}".`, slug: team.slug, roomId: provisioned.roomId };
}

/**
 * Verify team membership (or active team coach / manager role) for a team IDE room
 * launch and ensure the room still exists on the PXL IDE server with a team-only
 * passcode (re-provisioning atomically with a row lock if needed).
 */
export async function resolveTeamIdeRoomForLaunch(
  user: User,
  roomId: string,
): Promise<{ allowed: true; roomId: string; roomSecret: string | null } | { allowed: false }> {
  const [record] = await db
    .select({
      id: teamIdeRooms.id,
      teamId: teamIdeRooms.teamId,
      roomId: teamIdeRooms.roomId,
      roomSecret: teamIdeRooms.roomSecret,
      title: teamIdeRooms.title,
      archivedAt: teamIdeRooms.archivedAt,
      teamName: teams.name,
    })
    .from(teamIdeRooms)
    .innerJoin(teams, eq(teams.id, teamIdeRooms.teamId))
    .where(eq(teamIdeRooms.roomId, roomId))
    .limit(1);

  // Not a team-owned room: pass through to PXL IDE's own room ACL.
  if (!record) return { allowed: true, roomId, roomSecret: null };
  if (record.archivedAt) return { allowed: false };

  const [[membership], [coachRow], isManager, isCoachingManager] = await Promise.all([
    db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, record.teamId), eq(teamMembers.userId, user.id))),
    db
      .select({ id: teamCoaches.id })
      .from(teamCoaches)
      .where(and(eq(teamCoaches.teamId, record.teamId), eq(teamCoaches.coachId, user.id), isNull(teamCoaches.endedAt))),
    canManageTeams(user),
    hasCapabilityByUserId(user, "team_coaching.manage"),
  ]);
  if (!membership && !coachRow && !isManager && !isCoachingManager) return { allowed: false };

  // Fast path: room already has a secret and exists on the IDE server.
  if (record.roomSecret && (await ideRoomExistsOnServer(record.roomId))) {
    return { allowed: true, roomId: record.roomId, roomSecret: record.roomSecret };
  }

  // Serialize re-provisioning with a row lock so concurrent launches don't split-brain.
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        id: teamIdeRooms.id,
        roomId: teamIdeRooms.roomId,
        roomSecret: teamIdeRooms.roomSecret,
        archivedAt: teamIdeRooms.archivedAt,
      })
      .from(teamIdeRooms)
      .where(eq(teamIdeRooms.id, record.id))
      .for("update");
    if (!locked || locked.archivedAt) return { allowed: false } as const;

    if (locked.roomSecret && (await ideRoomExistsOnServer(locked.roomId))) {
      return { allowed: true, roomId: locked.roomId, roomSecret: locked.roomSecret } as const;
    }

    const provisioned = await provisionIdeRoomOnServer({
      title: `${record.teamName} · ${record.title}`,
      ownerName: user.name,
      ownerHandle: user.cfHandle,
    });
    if (!provisioned.ok) {
      return locked.roomSecret
        ? ({ allowed: true, roomId: locked.roomId, roomSecret: locked.roomSecret } as const)
        : ({ allowed: false } as const);
    }

    await tx
      .update(teamIdeRooms)
      .set({ roomId: provisioned.roomId, roomSecret: provisioned.roomSecret })
      .where(eq(teamIdeRooms.id, locked.id));
    return { allowed: true, roomId: provisioned.roomId, roomSecret: provisioned.roomSecret } as const;
  });
}

export async function archiveTeamIdeRoom(
  user: TeamWho,
  teamId: string,
  ideRoomId: string,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!isUuid(teamId) || !isUuid(ideRoomId)) return { error: "Room not found." };
  const [team] = await db.select({ id: teams.id, slug: teams.slug }).from(teams).where(eq(teams.id, teamId));
  if (!team) return { error: "Team not found." };
  const [room] = await db
    .select({ id: teamIdeRooms.id, createdById: teamIdeRooms.createdById })
    .from(teamIdeRooms)
    .where(and(eq(teamIdeRooms.id, ideRoomId), eq(teamIdeRooms.teamId, teamId), isNull(teamIdeRooms.archivedAt)));
  if (!room) return { error: "Room not found." };

  const [[membership], [coachRow], isManager, isCoachingManager] = await Promise.all([
    db
      .select({ role: teamMembers.role })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id))),
    db
      .select({ id: teamCoaches.id })
      .from(teamCoaches)
      .where(and(eq(teamCoaches.teamId, teamId), eq(teamCoaches.coachId, user.id), isNull(teamCoaches.endedAt))),
    canManageTeams(user),
    hasCapabilityByUserId(user, "team_coaching.manage"),
  ]);
  const isActiveParticipant = Boolean(membership || coachRow);
  const canArchive =
    isManager ||
    isCoachingManager ||
    Boolean(coachRow) ||
    membership?.role === "captain" ||
    (isActiveParticipant && room.createdById === user.id);
  if (!canArchive) {
    return { error: "Only an active room creator, team captain, assigned coach, or manager can archive this room." };
  }

  await db.update(teamIdeRooms).set({ archivedAt: new Date() }).where(eq(teamIdeRooms.id, ideRoomId));
  return { ok: "Room archived.", slug: team.slug };
}

/**
 * Public verified-handle directory for captain invite autocomplete.
 * Never returns emails or student IDs (captains who know a teammate's email can
 * type it directly into the invite input).
 */
export async function listActiveMembersForInvite(teamId: string) {
  if (!isUuid(teamId)) return [];
  const currentMembers = await db
    .select({ userId: teamMembers.userId })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId));
  const excludeIds = currentMembers.map((m) => m.userId);

  const conds = [
    eq(users.banned, false),
    eq(users.hidden, false),
    isNull(users.testExpiresAt),
    isNotNull(users.cfHandle),
  ];
  if (excludeIds.length > 0) {
    conds.push(sql`${users.id} not in (${sql.join(excludeIds.map((id) => sql`${id}`), sql`, `)})`);
  }

  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      cfHandle: users.cfHandle,
      batch: users.batch,
    })
    .from(users)
    .where(and(...conds))
    .orderBy(asc(users.name))
    .limit(250);

  return rows.filter((r): r is { id: string; name: string; cfHandle: string; batch: number | null } => Boolean(r.cfHandle));
}

// ---------------------------------------------------------------------------
// Phase 3: Forms Prefill, Form-Lock -> Arena Team Sync & Profile Teams
// ---------------------------------------------------------------------------

/**
 * Active Arena teams that `userId` belongs to, hydrated with member emails &
 * auto-extracted student IDs for one-click prefill on `/forms/[slug]`.
 * Only ever called for the signed-in viewer's own teams.
 */
export async function listMyTeamsForFormPrefill(userId: string): Promise<ArenaTeamPrefillOption[]> {
  if (!isUuid(userId)) return [];
  const teamRows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
    })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(and(eq(teamMembers.userId, userId), isNull(teams.archivedAt)))
    .orderBy(desc(teams.updatedAt))
    .limit(20);

  if (teamRows.length === 0) return [];
  const teamIds = teamRows.map((t) => t.id);

  const [memberRows, extRows] = await Promise.all([
    db
      .select({
        teamId: teamMembers.teamId,
        userId: users.id,
        role: teamMembers.role,
        name: users.name,
        email: users.email,
        studentId: users.studentId,
        cfHandle: users.cfHandle,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(and(inArray(teamMembers.teamId, teamIds), eq(users.banned, false)))
      .orderBy(asc(teamMembers.joinedAt)),
    db
      .select({
        id: teamExternalMembers.id,
        teamId: teamExternalMembers.teamId,
        role: teamExternalMembers.role,
        name: teamExternalMembers.name,
        email: teamExternalMembers.email,
        studentId: teamExternalMembers.studentId,
        cfHandle: teamExternalMembers.cfHandle,
      })
      .from(teamExternalMembers)
      .where(inArray(teamExternalMembers.teamId, teamIds))
      .orderBy(asc(teamExternalMembers.addedAt)),
  ]);

  const byTeam = new Map<string, ArenaTeamPrefillOption["members"]>();
  for (const m of memberRows) {
    const list = byTeam.get(m.teamId) ?? [];
    list.push({
      userId: m.userId,
      name: m.name,
      email: m.email,
      studentId: m.studentId ?? extractStudentIdFromEmail(m.email),
      cfHandle: m.cfHandle,
      role: m.role,
    });
    byTeam.set(m.teamId, list);
  }
  for (const ext of extRows) {
    const list = byTeam.get(ext.teamId) ?? [];
    list.push({
      userId: `ext:${ext.id}`,
      name: ext.name,
      email: ext.email ?? "",
      studentId: ext.studentId ?? extractStudentIdFromEmail(ext.email),
      cfHandle: ext.cfHandle,
      role: ext.role,
    });
    byTeam.set(ext.teamId, list);
  }

  return teamRows.map((t) => ({
    ...t,
    members: byTeam.get(t.id) ?? [],
  }));
}

export interface ProfileTeamItem {
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  visibility: TeamVisibility;
  maxSize: number;
  memberCount: number;
  role: TeamRole;
}

/**
 * Active Arena teams displayed on a member's profile (`/u/[handle]`).
 * Private teams are only included when the viewer is the profile owner, holds `teams.manage`,
 * or is a fellow member of that private team.
 */
export async function listProfileTeams(
  targetUserId: string,
  viewer: TeamWho | null | undefined,
): Promise<ProfileTeamItem[]> {
  if (!isUuid(targetUserId)) return [];
  const canSeeAllPrivate = Boolean(viewer && (viewer.id === targetUserId || (await canManageTeams(viewer))));

  const conds = [eq(teamMembers.userId, targetUserId), isNull(teams.archivedAt)];
  if (!canSeeAllPrivate) {
    if (viewer && isUuid(viewer.id)) {
      conds.push(
        or(
          eq(teams.visibility, "public"),
          sql`exists (select 1 from team_members tm_viewer where tm_viewer.team_id = ${teams.id} and tm_viewer.user_id = ${viewer.id})`,
        )!,
      );
    } else {
      conds.push(eq(teams.visibility, "public"));
    }
  }

  const rows = await db
    .select({
      id: teams.id,
      slug: teams.slug,
      name: teams.name,
      contestLabel: teams.contestLabel,
      visibility: teams.visibility,
      maxSize: teams.maxSize,
      role: teamMembers.role,
    })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(and(...conds))
    .orderBy(desc(teams.updatedAt))
    .limit(12);

  if (rows.length === 0) return [];
  const teamIds = rows.map((r) => r.id);
  const [counts, extCounts] = await Promise.all([
    db
      .select({ teamId: teamMembers.teamId, n: sql<number>`count(*)::int` })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, teamIds))
      .groupBy(teamMembers.teamId),
    db
      .select({ teamId: teamExternalMembers.teamId, n: sql<number>`count(*)::int` })
      .from(teamExternalMembers)
      .where(inArray(teamExternalMembers.teamId, teamIds))
      .groupBy(teamExternalMembers.teamId),
  ]);
  const countMap = new Map(counts.map((c) => [c.teamId, c.n]));
  const extCountMap = new Map(extCounts.map((c) => [c.teamId, c.n]));

  return rows.map((r) => ({
    ...r,
    memberCount: (countMap.get(r.id) ?? 1) + (extCountMap.get(r.id) ?? 0),
  }));
}

export type ExternalTeamMemberInput = {
  name: string;
  email: string | null;
  studentId: string | null;
  cfHandle: string | null;
  role?: TeamRole;
};

/**
 * Automatically create an Arena Team (`teams` + `team_members` + `team_external_members`)
 * inside a DB transaction (used by Connect team lock and automatic form-close team sync),
 * so teams formed in a form immediately appear on `/teams` and on every teammate's profile.
 */
export async function createArenaTeamFromFormLock(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    name: string;
    contestLabel: string | null;
    bio: string | null;
    memberUserIds: string[];
    externalMembers?: readonly ExternalTeamMemberInput[];
    maxSize?: number;
    sourceFormId?: string | null;
    sourceResponseId?: string | null;
    createdBy: string | null;
  },
): Promise<{ id: string; slug: string } | null> {
  const uniqueIds = Array.from(new Set(params.memberUserIds.filter((id) => isUuid(id))));
  const externalList = (params.externalMembers ?? [])
    .filter((m) => m.name.trim().length > 0)
    .slice(0, Math.max(0, 5 - uniqueIds.length));
  const totalCount = uniqueIds.length + externalList.length;
  if (totalCount === 0 || totalCount > 5) return null;

  const cleanName = params.name.trim().slice(0, 60) || "Arena Team";
  const cleanContest = params.contestLabel?.trim().slice(0, 48) || null;
  const cleanBio = params.bio?.trim().slice(0, 300) || null;
  const maxSize = Math.max(2, Math.min(5, Math.max(totalCount, params.maxSize ?? totalCount)));
  const sourceFormId = params.sourceFormId && isUuid(params.sourceFormId) ? params.sourceFormId : null;
  const sourceResponseId = params.sourceResponseId && isUuid(params.sourceResponseId) ? params.sourceResponseId : null;

  // Guard against duplicate creation for the same form response inside the transaction.
  if (sourceResponseId) {
    const [existing] = await tx
      .select({ id: teams.id, slug: teams.slug })
      .from(teams)
      .where(eq(teams.sourceResponseId, sourceResponseId));
    if (existing) return null;
  }

  // Allocate a unique slug race-safely via ON CONFLICT DO NOTHING retry inside the transaction.
  const base = slugifyTeamName(cleanName);
  let created: { id: string; slug: string } | undefined;
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = attempt === 0 ? base : `${base.slice(0, 34)}-${randomHex(6)}`;
    const [row] = await tx
      .insert(teams)
      .values({
        slug: candidate,
        name: cleanName,
        contestLabel: cleanContest,
        bio: cleanBio,
        maxSize,
        visibility: "public",
        joinCode: null,
        sourceFormId,
        sourceResponseId,
        createdBy: params.createdBy && isUuid(params.createdBy) ? params.createdBy : null,
      })
      .onConflictDoNothing({ target: teams.slug })
      .returning({ id: teams.id, slug: teams.slug });
    if (row) {
      created = row;
      break;
    }
  }
  if (!created) return null;

  if (uniqueIds.length > 0) {
    await tx
      .insert(teamMembers)
      .values(
        uniqueIds.map((userId, idx) => ({
          teamId: created.id,
          userId,
          role: (idx === 0 ? "captain" : "member") as TeamRole,
        })),
      )
      .onConflictDoNothing();
  }

  if (externalList.length > 0) {
    await tx.insert(teamExternalMembers).values(
      externalList.map((ext, idx) => ({
        teamId: created.id,
        name: ext.name.trim().slice(0, 80),
        email: ext.email?.trim().toLowerCase().slice(0, 160) || null,
        studentId: ext.studentId?.trim().slice(0, 20) || null,
        cfHandle: ext.cfHandle?.trim().slice(0, 48) || null,
        role: (ext.role ?? (uniqueIds.length === 0 && idx === 0 ? "captain" : "member")) as TeamRole,
      })),
    );
  }

  return created;
}

/** Remove an external (non-Arena) roster entry from a team. */
export async function removeExternalTeamMember(
  user: TeamWho,
  teamId: string,
  externalMemberId: string,
): Promise<TeamActionResult<{ slug: string }>> {
  if (!isUuid(externalMemberId)) return { error: "External member not found on this team." };
  const check = await requireTeamManagerOrCaptain(user, teamId);
  if ("error" in check) return { error: check.error };

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: teams.id, slug: teams.slug })
      .from(teams)
      .where(eq(teams.id, teamId))
      .for("update");
    if (!locked) return { error: "Team not found." };

    const [removed] = await tx
      .delete(teamExternalMembers)
      .where(and(eq(teamExternalMembers.id, externalMemberId), eq(teamExternalMembers.teamId, teamId)))
      .returning({ id: teamExternalMembers.id, name: teamExternalMembers.name, role: teamExternalMembers.role });

    if (!removed) return { error: "External member not found on this team." };

    const [[{ n: arenaCount }], remainingExt] = await Promise.all([
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId)),
      tx
        .select({ id: teamExternalMembers.id, role: teamExternalMembers.role })
        .from(teamExternalMembers)
        .where(eq(teamExternalMembers.teamId, teamId))
        .orderBy(asc(teamExternalMembers.addedAt)),
    ]);

    if (arenaCount === 0 && remainingExt.length === 0) {
      await tx.update(teams).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(teams.id, teamId));
    } else {
      if (arenaCount === 0 && remainingExt.length > 0 && !remainingExt.some((e) => e.role === "captain")) {
        await tx
          .update(teamExternalMembers)
          .set({ role: "captain" })
          .where(eq(teamExternalMembers.id, remainingExt[0].id));
      }
      await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, teamId));
    }

    return { ok: `Removed ${removed.name} from the roster.`, slug: locked.slug };
  });
}

/**
 * Promote any `team_external_members` entries matching a user's verified email or
 * PSUT student ID into real `team_members` rows when they sign in to Arena.
 */
export async function claimExternalTeamMemberships(user: {
  id: string;
  email: string;
  studentId?: string | null;
}): Promise<number> {
  if (!isUuid(user.id)) return 0;
  const cleanEmail = user.email.trim().toLowerCase();
  const cleanSid = user.studentId?.trim() || extractStudentIdFromEmail(cleanEmail);
  const matchConds = [eq(teamExternalMembers.email, cleanEmail)];
  if (cleanSid) matchConds.push(eq(teamExternalMembers.studentId, cleanSid));

  const matches = await db
    .select({
      id: teamExternalMembers.id,
      teamId: teamExternalMembers.teamId,
    })
    .from(teamExternalMembers)
    .innerJoin(teams, eq(teams.id, teamExternalMembers.teamId))
    .where(and(isNull(teams.archivedAt), or(...matchConds)!));

  if (matches.length === 0) return 0;

  let promoted = 0;
  const promotedTeamIds: string[] = [];

  await db.transaction(async (tx) => {
    for (const m of matches) {
      const [lockedTeam] = await tx
        .select({ id: teams.id, archivedAt: teams.archivedAt })
        .from(teams)
        .where(eq(teams.id, m.teamId))
        .for("update");
      if (!lockedTeam || lockedTeam.archivedAt) continue;

      // Atomically claim the external row first so concurrent logins or removals cannot double-promote.
      const [claimed] = await tx
        .delete(teamExternalMembers)
        .where(and(eq(teamExternalMembers.id, m.id), eq(teamExternalMembers.teamId, m.teamId)))
        .returning({ id: teamExternalMembers.id, role: teamExternalMembers.role });
      if (!claimed) continue;

      const existingMembers = await tx
        .select({ userId: teamMembers.userId, role: teamMembers.role })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, m.teamId));

      const hasCaptain = existingMembers.some((e) => e.role === "captain");
      const role: TeamRole = !hasCaptain && claimed.role === "captain" ? "captain" : "member";

      if (!existingMembers.some((e) => e.userId === user.id)) {
        await tx
          .insert(teamMembers)
          .values({ teamId: m.teamId, userId: user.id, role })
          .onConflictDoNothing();
        promoted++;
        promotedTeamIds.push(m.teamId);
      }

      await tx.update(teams).set({ updatedAt: new Date() }).where(eq(teams.id, m.teamId));
    }
  });

  for (const tid of promotedTeamIds) {
    await syncNewMemberToTeamCoach(tid, user.id).catch(() => {});
  }

  return promoted;
}
