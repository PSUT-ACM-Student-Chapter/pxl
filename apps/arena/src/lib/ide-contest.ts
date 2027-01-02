import "server-only";
import { randomInt } from "node:crypto";
import type { IdeContestScope } from "@pxl/ide-protocol/contest";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  duels,
  icpcContests,
  icpcTeamMembers,
  icpcTeams,
  ideContestArchives,
  ideContestEvents,
  ideContestParticipants,
  ideContestSessions,
  ideContestSnapshots,
  minidivPlayers,
  minidivs,
  tournamentPlayers,
  tracks,
  trackStudents,
  users,
} from "@/db";
import type { User } from "./auth";
import { bustTag, cached } from "./cache";
import { hmac, safeEqual } from "./crypto";
import { bumpIcpcCacheGen, getGlobalTtlCache, getIcpcConfigGen } from "./icpc-runtime-cache";
import { upsertIcpcTeamFiles } from "./icpc-code-archive";
import { sanitizeTeamFilesBatch } from "./icpc-code-policy";
import {
  classifyEvent,
  compressAuditArchive,
  decompressAuditArchive,
  evaluateParticipantAudit,
  findSimilarFinalCodes,
  isRealContestFile,
  normalizeIdeRestrictions,
  type ArchivedParticipant,
  type ArchivedSnapshot,
  type IdeContestEventInput,
  type IdeContestEventMeta,
  type IdeContestEventType,
  type IdeContestRestrictions,
  type IdeContestSnapshotInput,
  type IdeContestVerdict,
  type ParticipantAuditSummary,
  type ScoredEvent,
  type SimilarityPair,
  type SnapshotReason,
} from "./ide-contest-rules";
import type { IdeCapability } from "@pxl/policy";
import { evaluateIdePolicyForUser } from "./ide-policy";
import { currentSemester, isCurrentHead } from "./semesters";
import { manageableTracks } from "./tracks";

// ---------------------------------------------------------------------------
// Permissions:
// - Admins, developers, committee members, current heads of training, and
//   roles granting `ide.contest_host` can manage and audit ALL Contest Mode
//   sessions (including global).
// - Track trainers can manage/audit sessions they created or scoped to their tracks.
// - Regular players CANNOT view audits (including their own).
// ---------------------------------------------------------------------------

type ContestRoleUser = Pick<User, "id" | "isAdmin" | "isDeveloper" | "isCommittee"> &
  Partial<Pick<User, "email" | "cfHandle" | "kind" | "batch">>;

async function hasIdeContestHostCap(user: ContestRoleUser): Promise<boolean> {
  const pol = await evaluateIdePolicyForUser({
    id: user.id,
    email: user.email ?? "",
    cfHandle: user.cfHandle ?? null,
    kind: user.kind ?? "student",
    batch: user.batch ?? null,
    isAdmin: user.isAdmin,
    isDeveloper: user.isDeveloper,
    isCommittee: user.isCommittee,
  });
  return pol.can("ide.contest_host");
}

export async function canManageGlobalIdeContest(user: ContestRoleUser | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin || user.isDeveloper || user.isCommittee) return true;
  if (await hasIdeContestHostCap(user)) return true;
  return isCurrentHead(user.id);
}

export async function canManageIdeContest(user: ContestRoleUser | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin || user.isDeveloper || user.isCommittee) return true;
  if (await hasIdeContestHostCap(user)) return true;
  const sem = await currentSemester();
  // manageableTracks already returns all tracks for a current head of training.
  const managed = await manageableTracks(user, sem);
  return managed.length > 0;
}

export async function canAccessContestSession(
  user: ContestRoleUser,
  session: { createdById: string | null; scope: string; targetTrackSlug: string | null },
): Promise<boolean> {
  if (await canManageGlobalIdeContest(user)) return true;
  if (session.createdById === user.id && (await canManageIdeContest(user))) return true;
  if (session.scope === "track" && session.targetTrackSlug) {
    const sem = await currentSemester();
    const managed = await manageableTracks(user, sem);
    return managed.includes(session.targetTrackSlug);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Signed Arena -> IDE Identity Token
// Format: base64url(payloadJson).hmac(payloadB64)
// ---------------------------------------------------------------------------

export const IDE_TOKEN_TTL_MS = 12 * 3600_000;
export const IDE_COOKIE_TOKEN_TTL_MS = 2 * 3600_000;

type IdeIdentityPayload = {
  uid: string;
  v: number;
  exp: number;
  caps?: IdeCapability[];
};

export function mintIdeTokenWithExpiry(
  user: Pick<User, "id" | "sessionVersion">,
  claims?: { caps?: readonly IdeCapability[]; ttlMs?: number },
  now = Date.now(),
): { token: string; expiresAt: string; expiresAtMs: number } {
  const caps = claims?.caps?.length ? Array.from(new Set(claims.caps)) : undefined;
  const ttlMs =
    typeof claims?.ttlMs === "number" && Number.isFinite(claims.ttlMs) && claims.ttlMs > 0
      ? Math.min(Math.floor(claims.ttlMs), IDE_TOKEN_TTL_MS)
      : IDE_TOKEN_TTL_MS;
  const exp = now + ttlMs;
  const payload: IdeIdentityPayload = {
    uid: user.id,
    v: user.sessionVersion,
    exp,
    ...(caps ? { caps } : {}),
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmac(`ide-token:${b64}`);
  return { token: `${b64}.${sig}`, expiresAt: new Date(exp).toISOString(), expiresAtMs: exp };
}

export function mintIdeToken(
  user: Pick<User, "id" | "sessionVersion">,
  claims?: { caps?: readonly IdeCapability[]; ttlMs?: number },
): string {
  return mintIdeTokenWithExpiry(user, claims).token;
}

type IdeTokenUser = Pick<
  User,
  | "id"
  | "name"
  | "email"
  | "cfHandle"
  | "kind"
  | "batch"
  | "isAdmin"
  | "isDeveloper"
  | "isCommittee"
  | "banned"
  | "sessionVersion"
  | "testExpiresAt"
>;

const IDE_TOKEN_USER_CACHE_TTL_MS = 20_000;
const ideTokenUserCache = getGlobalTtlCache<IdeTokenUser | null>("ide:token-user", 4_000);

export function invalidateIdeTokenUserCache(userId?: string): void {
  if (userId) {
    ideTokenUserCache.delete(userId);
  } else {
    ideTokenUserCache.clear();
  }
}

export async function verifyIdeToken(token: string | null | undefined) {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot >= token.length - 1) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!safeEqual(sig, hmac(`ide-token:${b64}`))) return null;
  let parsed: IdeIdentityPayload;
  try {
    parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as IdeIdentityPayload;
  } catch {
    return null;
  }
  if (!parsed?.uid || !Number.isFinite(parsed.exp) || parsed.exp < Date.now()) return null;
  const user = await ideTokenUserCache.getOrLoad(parsed.uid, IDE_TOKEN_USER_CACHE_TTL_MS, async () => {
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        cfHandle: users.cfHandle,
        kind: users.kind,
        batch: users.batch,
        isAdmin: users.isAdmin,
        isDeveloper: users.isDeveloper,
        isCommittee: users.isCommittee,
        banned: users.banned,
        sessionVersion: users.sessionVersion,
        testExpiresAt: users.testExpiresAt,
      })
      .from(users)
      .where(eq(users.id, parsed.uid))
      .limit(1);
    return row ?? null;
  });
  if (!user || user.banned || user.sessionVersion !== parsed.v) return null;
  if (user.testExpiresAt && user.testExpiresAt <= new Date()) return null;
  return user;
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  return auth.slice(7).trim() || null;
}

// ---------------------------------------------------------------------------
// Cached active sessions (avoids DB writes/reads on every Arena page load).
// ---------------------------------------------------------------------------

export type { IdeContestScope };

type CachedSession = {
  id: string;
  title: string;
  scope: IdeContestScope;
  targetUserIds: string[];
  targetTrackSlug: string | null;
  targetSemesterId: string | null;
  targetMinidivId: string | null;
  targetDuelId: string | null;
  targetTournamentId: string | null;
  targetIcpcContestId: string | null;
  strictMode: boolean;
  restrictions: IdeContestRestrictions;
  joinCode: string;
  startsAt: string;
  endsAt: string;
};

const loadActiveSessionsCached = cached(
  async (): Promise<CachedSession[]> => {
    const rows = await db
      .select({
        id: ideContestSessions.id,
        title: ideContestSessions.title,
        scope: ideContestSessions.scope,
        targetUserIds: ideContestSessions.targetUserIds,
        targetTrackSlug: ideContestSessions.targetTrackSlug,
        targetSemesterId: ideContestSessions.targetSemesterId,
        targetMinidivId: ideContestSessions.targetMinidivId,
        targetDuelId: ideContestSessions.targetDuelId,
        targetTournamentId: ideContestSessions.targetTournamentId,
        targetIcpcContestId: ideContestSessions.targetIcpcContestId,
        strictMode: ideContestSessions.strictMode,
        restrictions: ideContestSessions.restrictions,
        joinCode: ideContestSessions.joinCode,
        startsAt: ideContestSessions.startsAt,
        endsAt: ideContestSessions.endsAt,
      })
      .from(ideContestSessions)
      .where(and(eq(ideContestSessions.status, "active"), gt(ideContestSessions.endsAt, new Date())))
      .orderBy(desc(ideContestSessions.createdAt));

    return rows.map((r) => ({
      ...r,
      restrictions: normalizeIdeRestrictions(r.restrictions),
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
    }));
  },
  ["arena:ide-contests:active"],
  { revalidate: 30, tags: ["ide-contests"] },
);

async function liveActiveSessions(): Promise<CachedSession[]> {
  const all = await loadActiveSessionsCached();
  const now = Date.now();
  return all.filter((s) => Date.parse(s.startsAt) <= now && Date.parse(s.endsAt) > now);
}

// ---------------------------------------------------------------------------
// Session lifecycle: create, end, extend, settle (cron/mutations only), archive.
// ---------------------------------------------------------------------------

function makeJoinCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** Mark any active sessions whose endsAt has passed as "ended" (called by cron & manager views). */
export async function settleExpiredContestSessions() {
  const updated = await db
    .update(ideContestSessions)
    .set({ status: "ended" })
    .where(and(eq(ideContestSessions.status, "active"), lte(ideContestSessions.endsAt, new Date())))
    .returning({ id: ideContestSessions.id });
  if (updated.length > 0) bustTag("ide-contests");
}

export async function createContestSession(input: {
  title: string;
  createdById: string | null;
  scope: IdeContestScope;
  targetUserIds?: string[];
  targetTrackSlug?: string | null;
  targetMinidivId?: string | null;
  targetDuelId?: string | null;
  targetTournamentId?: string | null;
  targetIcpcContestId?: string | null;
  strictMode?: boolean;
  restrictions?: Partial<IdeContestRestrictions>;
  durationMinutes: number;
  startsAt?: Date;
  retentionDays?: number;
}) {
  const title = input.title.trim().slice(0, 80);
  if (!title) throw new Error("Session title is required.");
  const durationMin = Math.min(Math.max(Math.round(input.durationMinutes), 10), 1440);
  const retentionDays = Math.min(Math.max(Math.round(input.retentionDays ?? 14), 1), 90);
  const startsAt = input.startsAt ?? new Date();
  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
  const restrictions = normalizeIdeRestrictions(input.restrictions);

  let targetSemesterId: string | null = null;
  if (input.scope === "track" && input.targetTrackSlug) {
    const sem = await currentSemester();
    targetSemesterId = sem.id;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const joinCode = makeJoinCode();
    try {
      const [created] = await db
        .insert(ideContestSessions)
        .values({
          title,
          createdById: input.createdById,
          scope: input.scope,
          targetUserIds: input.scope === "users" ? Array.from(new Set(input.targetUserIds ?? [])) : [],
          targetTrackSlug: input.scope === "track" ? (input.targetTrackSlug ?? null) : null,
          targetSemesterId,
          targetMinidivId: input.scope === "minidiv" ? (input.targetMinidivId ?? null) : null,
          targetDuelId: input.scope === "duel" ? (input.targetDuelId ?? null) : null,
          targetTournamentId: input.scope === "tournament" ? (input.targetTournamentId ?? null) : null,
          targetIcpcContestId: input.scope === "icpc" ? (input.targetIcpcContestId ?? null) : null,
          strictMode: Boolean(input.strictMode),
          restrictions,
          joinCode,
          status: "active",
          startsAt,
          endsAt,
          retentionDays,
        })
        .returning();
      bustTag("ide-contests");
      return created;
    } catch (e) {
      if (attempt === 4) throw e;
    }
  }
  throw new Error("Could not allocate a unique join code.");
}

export async function endContestSession(sessionId: string) {
  const [updated] = await db
    .update(ideContestSessions)
    .set({ status: "ended", endsAt: new Date() })
    .where(and(eq(ideContestSessions.id, sessionId), eq(ideContestSessions.status, "active")))
    .returning();
  if (updated) bustTag("ide-contests");
  return updated ?? null;
}

export async function extendContestSession(sessionId: string, addMinutes = 30) {
  const [existing] = await db.select().from(ideContestSessions).where(eq(ideContestSessions.id, sessionId));
  if (!existing || existing.status === "archived") return null;
  const base = Math.max(Date.now(), existing.endsAt.getTime());
  const nextEnd = new Date(base + Math.min(Math.max(addMinutes, 5), 240) * 60_000);
  const [updated] = await db
    .update(ideContestSessions)
    .set({ status: "active", endsAt: nextEnd })
    .where(eq(ideContestSessions.id, sessionId))
    .returning();
  if (updated) bustTag("ide-contests");
  return updated ?? null;
}

/**
 * Atomically compress an ended session's participants + events into a single
 * gzipped archive row inside a transaction (FOR UPDATE lock prevents concurrent
 * archival from overwriting the archive with 0 events).
 */
export async function archiveContestSession(sessionId: string) {
  const outcome = await db.transaction(async (tx) => {
    const locked = await tx.execute(
      sql`select id, title, status, ends_at from ide_contest_sessions where id = ${sessionId}::uuid for update`,
    );
    const row = locked[0] as { id: string; title: string; status: string; ends_at: string } | undefined;
    if (!row || row.status === "archived") return null;

    const participantRows = await tx
      .select({
        participant: ideContestParticipants,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
          cfHandle: users.cfHandle,
        },
        team: {
          id: icpcTeams.id,
          name: icpcTeams.name,
          loginUsername: icpcTeams.loginUsername,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
        },
      })
      .from(ideContestParticipants)
      .leftJoin(users, eq(users.id, ideContestParticipants.userId))
      .leftJoin(icpcTeams, eq(icpcTeams.id, ideContestParticipants.icpcTeamId))
      .where(eq(ideContestParticipants.sessionId, sessionId))
      .orderBy(desc(ideContestParticipants.suspicionScore), asc(ideContestParticipants.joinedAt));

    const eventRows = await tx
      .select()
      .from(ideContestEvents)
      .where(eq(ideContestEvents.sessionId, sessionId))
      .orderBy(desc(ideContestEvents.createdAt));

    const snapshotRows = await tx
      .select()
      .from(ideContestSnapshots)
      .where(eq(ideContestSnapshots.sessionId, sessionId))
      .orderBy(asc(ideContestSnapshots.createdAt));

    const eventsByParticipant = new Map<string, ScoredEvent[]>();
    for (const ev of eventRows) {
      const list = eventsByParticipant.get(ev.participantId) ?? [];
      list.push({
        type: ev.type as IdeContestEventType,
        severity: ev.severity,
        points: ev.points,
        meta: ev.meta ?? {},
        at: ev.createdAt.toISOString(),
      });
      eventsByParticipant.set(ev.participantId, list);
    }

    const snapshotsByParticipant = new Map<string, ArchivedSnapshot[]>();
    for (const snap of snapshotRows) {
      const list = snapshotsByParticipant.get(snap.participantId) ?? [];
      list.push({
        id: snap.id,
        fileName: snap.fileName,
        language: snap.language,
        code: snap.code,
        charCount: snap.charCount,
        reason: snap.reason as SnapshotReason,
        at: snap.createdAt.toISOString(),
      });
      snapshotsByParticipant.set(snap.participantId, list);
    }

    let redCount = 0;
    let yellowCount = 0;
    let greenCount = 0;

    const archivedParticipants: ArchivedParticipant[] = participantRows
      .filter(({ user, team }) => Boolean(user || team))
      .map(({ participant, user, team }) => {
        const evs = eventsByParticipant.get(participant.id) ?? [];
        const snaps = snapshotsByParticipant.get(participant.id) ?? [];
        const summary =
          participant.summary ??
          evaluateParticipantAudit(
            evs.map((e) => ({ type: e.type, at: e.at, meta: e.meta })),
            { deviceCount: participant.deviceCount },
          );
        if (participant.verdict === "red") redCount++;
        else if (participant.verdict === "yellow") yellowCount++;
        else greenCount++;
        const deskSuffix = team && (team.lab || team.seat) ? ` (${[team.lab, team.seat].filter(Boolean).join(" / ")})` : "";
        return {
          userId: user?.id ?? team?.id ?? participant.id,
          handle: user ? user.cfHandle : (team?.loginUsername ?? null),
          name: user ? user.name : `${team?.name ?? "Lab Team"}${deskSuffix}`,
          email: user ? user.email : `lab-team:${team?.loginUsername ?? participant.id}`,
          deviceCount: participant.deviceCount,
          hasRealContestFile: participant.hasRealContestFile,
          joinedAt: participant.joinedAt.toISOString(),
          lastSeenAt: participant.lastSeenAt.toISOString(),
          score: participant.suspicionScore,
          verdict: participant.verdict,
          summary,
          reviewStatus: participant.reviewStatus,
          reviewNote: participant.reviewNote,
          events: evs,
          snapshots: snaps,
        };
      });

    const archivedAt = new Date();
    const { payloadGzip, rawBytes, compressedBytes } = compressAuditArchive({
      v: 1,
      sessionId: row.id,
      title: row.title,
      archivedAt: archivedAt.toISOString(),
      participants: archivedParticipants,
    });

    await tx
      .insert(ideContestArchives)
      .values({
        sessionId: row.id,
        archivedAt,
        participantCount: archivedParticipants.length,
        eventCount: eventRows.length,
        redCount,
        yellowCount,
        greenCount,
        rawBytes,
        compressedBytes,
        payloadGzip,
      })
      .onConflictDoNothing();
    await tx.delete(ideContestEvents).where(eq(ideContestEvents.sessionId, row.id));
    await tx.delete(ideContestSnapshots).where(eq(ideContestSnapshots.sessionId, row.id));
    await tx
      .update(ideContestSessions)
      .set({ status: "archived", archivedAt, endsAt: row.status === "active" ? archivedAt : new Date(row.ends_at) })
      .where(eq(ideContestSessions.id, row.id));

    return { sessionId: row.id, rawBytes, compressedBytes, eventCount: eventRows.length };
  });

  if (outcome) bustTag("ide-contests");
  return outcome;
}

/** Auto-settle ended sessions and archive any whose retention window has elapsed (called by cron). */
export async function archiveExpiredContestSessions(): Promise<{ archived: number }> {
  await settleExpiredContestSessions();
  const due = await db
    .select({ id: ideContestSessions.id })
    .from(ideContestSessions)
    .where(
      and(
        eq(ideContestSessions.status, "ended"),
        sql`${ideContestSessions.endsAt} + make_interval(days => ${ideContestSessions.retentionDays}) <= now()`,
      ),
    )
    .limit(20);
  let archived = 0;
  for (const row of due) {
    if (await archiveContestSession(row.id)) archived++;
  }
  return { archived };
}

// ---------------------------------------------------------------------------
// Targeted matching using cached active sessions (0 DB queries when idle!).
// ---------------------------------------------------------------------------

async function isUserEligibleForSession(userId: string, s: CachedSession): Promise<boolean> {
  if (s.scope === "global") return true;
  if (s.scope === "users") return s.targetUserIds.includes(userId);
  if (s.scope === "minidiv" && s.targetMinidivId) {
    const [row] = await db
      .select({ userId: minidivPlayers.userId })
      .from(minidivPlayers)
      .where(and(eq(minidivPlayers.minidivId, s.targetMinidivId), eq(minidivPlayers.userId, userId)))
      .limit(1);
    return Boolean(row);
  }
  if (s.scope === "duel" && s.targetDuelId) {
    const [row] = await db
      .select({ id: duels.id })
      .from(duels)
      .where(and(eq(duels.id, s.targetDuelId), or(eq(duels.challengerId, userId), eq(duels.opponentId, userId))))
      .limit(1);
    return Boolean(row);
  }
  if (s.scope === "tournament" && s.targetTournamentId) {
    const [row] = await db
      .select({ userId: tournamentPlayers.userId })
      .from(tournamentPlayers)
      .where(and(eq(tournamentPlayers.tournamentId, s.targetTournamentId), eq(tournamentPlayers.userId, userId)))
      .limit(1);
    return Boolean(row);
  }
  if (s.scope === "icpc" && s.targetIcpcContestId) {
    const [row] = await db
      .select({ userId: icpcTeamMembers.userId })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, s.targetIcpcContestId), eq(icpcTeamMembers.userId, userId)))
      .limit(1);
    return Boolean(row);
  }
  if (s.scope === "track" && s.targetTrackSlug && s.targetSemesterId) {
    const [row] = await db
      .select({ userId: trackStudents.userId })
      .from(trackStudents)
      .where(
        and(
          eq(trackStudents.trackSlug, s.targetTrackSlug),
          eq(trackStudents.semesterId, s.targetSemesterId),
          eq(trackStudents.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }
  return false;
}

export async function findActiveContestForUser(userId: string, joinCode?: string | null): Promise<CachedSession | null> {
  const active = await liveActiveSessions();
  if (!active.length) return null;

  const cleanCode = joinCode?.trim().toUpperCase();
  if (cleanCode) {
    const byCode = active.find((s) => s.joinCode === cleanCode);
    if (byCode) {
      // Persist explicit code join so subsequent event flushes recognize the user as a participant.
      await db
        .insert(ideContestParticipants)
        .values({ sessionId: byCode.id, userId })
        .onConflictDoNothing();
      return byCode;
    }
  }

  const joinedRows = await db
    .select({ sessionId: ideContestParticipants.sessionId })
    .from(ideContestParticipants)
    .where(and(eq(ideContestParticipants.userId, userId), inArray(ideContestParticipants.sessionId, active.map((s) => s.id))));
  const joinedSet = new Set(joinedRows.map((r) => r.sessionId));
  const alreadyJoined = active.find((s) => joinedSet.has(s.id));
  if (alreadyJoined) return alreadyJoined;

  const directUser = active.find((s) => s.scope === "users" && s.targetUserIds.includes(userId));
  if (directUser) return directUser;

  const icpcSessions = active.filter((s) => s.scope === "icpc" && s.targetIcpcContestId);
  if (icpcSessions.length) {
    const cIds = icpcSessions.map((s) => s.targetIcpcContestId!);
    const memberOf = await db
      .select({ contestId: icpcTeams.contestId })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeamMembers.userId, userId), inArray(icpcTeams.contestId, cIds)));
    const cSet = new Set(memberOf.map((m) => m.contestId));
    const match = icpcSessions.find((s) => cSet.has(s.targetIcpcContestId!));
    if (match) return match;
  }

  const duelSessions = active.filter((s) => s.scope === "duel" && s.targetDuelId);
  if (duelSessions.length) {
    const dIds = duelSessions.map((s) => s.targetDuelId!);
    const memberOf = await db
      .select({ id: duels.id })
      .from(duels)
      .where(and(inArray(duels.id, dIds), or(eq(duels.challengerId, userId), eq(duels.opponentId, userId))));
    const dSet = new Set(memberOf.map((m) => m.id));
    const match = duelSessions.find((s) => dSet.has(s.targetDuelId!));
    if (match) return match;
  }

  const minidivSessions = active.filter((s) => s.scope === "minidiv" && s.targetMinidivId);
  if (minidivSessions.length) {
    const mdIds = minidivSessions.map((s) => s.targetMinidivId!);
    const memberOf = await db
      .select({ minidivId: minidivPlayers.minidivId })
      .from(minidivPlayers)
      .where(and(eq(minidivPlayers.userId, userId), inArray(minidivPlayers.minidivId, mdIds)));
    const mdSet = new Set(memberOf.map((m) => m.minidivId));
    const match = minidivSessions.find((s) => mdSet.has(s.targetMinidivId!));
    if (match) return match;
  }

  const tournamentSessions = active.filter((s) => s.scope === "tournament" && s.targetTournamentId);
  if (tournamentSessions.length) {
    const tIds = tournamentSessions.map((s) => s.targetTournamentId!);
    const memberOf = await db
      .select({ tournamentId: tournamentPlayers.tournamentId })
      .from(tournamentPlayers)
      .where(and(eq(tournamentPlayers.userId, userId), inArray(tournamentPlayers.tournamentId, tIds)));
    const tSet = new Set(memberOf.map((m) => m.tournamentId));
    const match = tournamentSessions.find((s) => tSet.has(s.targetTournamentId!));
    if (match) return match;
  }

  const trackSessions = active.filter((s) => s.scope === "track" && s.targetTrackSlug && s.targetSemesterId);
  if (trackSessions.length) {
    const enrolled = await db
      .select({ trackSlug: trackStudents.trackSlug, semesterId: trackStudents.semesterId })
      .from(trackStudents)
      .where(eq(trackStudents.userId, userId));
    const match = trackSessions.find((s) =>
      enrolled.some((e) => e.trackSlug === s.targetTrackSlug && e.semesterId === s.targetSemesterId),
    );
    if (match) return match;
  }

  return active.find((s) => s.scope === "global") ?? null;
}

/** True ONLY when a global Contest Mode session is live (targeted sessions never lock out public visitors). */
export async function hasActiveGlobalContest(): Promise<boolean> {
  const active = await liveActiveSessions();
  return active.some((s) => s.scope === "global");
}

export async function activeContestCount(): Promise<number> {
  const active = await liveActiveSessions();
  return active.length;
}

// ---------------------------------------------------------------------------
// Ingest batched anti-cheat events + code snapshots atomically with row lock.
// ---------------------------------------------------------------------------

const MAX_SNAPSHOTS_PER_PARTICIPANT = 60;
const MAX_SNAPSHOT_CODE_CHARS = 32_768;

const ICPC_TEAM_IDENTITY_TTL_MS = 30_000;
const icpcTeamIdentityCache = getGlobalTtlCache<{
  id: string;
  name: string;
  loginUsername: string;
} | null>("ide:icpc-team-identity", 2_000);

const ICPC_PARTICIPANT_ENSURED_TTL_MS = 10 * 60_000;
const icpcParticipantEnsuredCache = getGlobalTtlCache<true>("ide:icpc-participant-ensured", 5_000);

/** Short-TTL singleflight cache for lab-login ICPC team identity on hot IDE polling routes. */
export async function getCachedIcpcTeamIdentity(contestId: string, teamId: string) {
  const key = `${contestId}:${teamId}:c${getIcpcConfigGen()}`;
  return icpcTeamIdentityCache.getOrLoad(key, ICPC_TEAM_IDENTITY_TTL_MS, async () => {
    const [team] = await db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        loginUsername: icpcTeams.loginUsername,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contestId)))
      .limit(1);
    return team ?? null;
  });
}

/**
 * Resolve (and auto-ensure if the ICPC contest is running) the active IDE Contest Mode
 * session for a standalone lab-login ICPC team (no Arena user sign-in required).
 */
export async function findActiveContestForIcpcTeam(
  contestId: string,
  teamId: string,
): Promise<CachedSession | null> {
  const team = await getCachedIcpcTeamIdentity(contestId, teamId);
  if (!team) return null;

  const active = await liveActiveSessions();
  let matched = active.find((s) => s.targetIcpcContestId === contestId) ?? null;

  if (!matched) {
    const [contest] = await db
      .select({
        id: icpcContests.id,
        title: icpcContests.title,
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        idePolicy: icpcContests.idePolicy,
        ideRestrictions: icpcContests.ideRestrictions,
        ideContestSessionId: icpcContests.ideContestSessionId,
        createdBy: icpcContests.createdBy,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1);
    const nowMs = Date.now();
    const isRunning =
      contest &&
      (contest.status === "running" || (contest.status === "scheduled" && contest.startsAt.getTime() <= nowMs)) &&
      contest.endsAt.getTime() > nowMs;
    if (isRunning) {
      try {
        await ensureIcpcContestModeSession(contest, contest.createdBy);
        const refreshed = await liveActiveSessions();
        matched = refreshed.find((s) => s.targetIcpcContestId === contestId) ?? null;
      } catch (err) {
        console.error("[ide-contest] ensureIcpcContestModeSession for lab team failed:", err);
      }
    }
  }

  if (!matched) return null;

  const ensuredKey = `${matched.id}:${team.id}`;
  await icpcParticipantEnsuredCache.getOrLoad(ensuredKey, ICPC_PARTICIPANT_ENSURED_TTL_MS, async () => {
    await db
      .insert(ideContestParticipants)
      .values({
        sessionId: matched.id,
        userId: null,
        icpcTeamId: team.id,
      })
      .onConflictDoNothing();
    return true as const;
  });

  return matched;
}

export async function recordContestEvents(input: {
  sessionId: string;
  userId?: string | null;
  icpcTeamId?: string | null;
  clientInstanceId: string;
  ipHash: string;
  events: IdeContestEventInput[];
  snapshots?: IdeContestSnapshotInput[];
}) {
  const userId = input.userId ?? null;
  const icpcTeamId = input.icpcTeamId ?? null;
  if (!userId && !icpcTeamId) {
    return { ok: false as const, active: false, error: "Participant identity missing." };
  }

  const active = await liveActiveSessions();
  const cachedSession = active.find((s) => s.id === input.sessionId);
  if (!cachedSession) {
    const [existing] = await db
      .select({ id: ideContestSessions.id, endsAt: ideContestSessions.endsAt })
      .from(ideContestSessions)
      .where(eq(ideContestSessions.id, input.sessionId));
    if (!existing) return { ok: false as const, active: false, error: "Session not found." };
    return { ok: true as const, active: false, endsAt: existing.endsAt.toISOString() };
  }

  const now = new Date();
  const sessionStartMs = Date.parse(cachedSession.startsAt);
  const cleanClientId = input.clientInstanceId.slice(0, 64) || "default";
  const incomingSnapshots = (input.snapshots ?? []).slice(0, 5);

  if (icpcTeamId && !userId) {
    // Lab-login ICPC team: verify team belongs to this session's linked ICPC contest.
    if (!cachedSession.targetIcpcContestId) {
      return { ok: false as const, active: false, error: "Session is not an ICPC contest session." };
    }
    const [team] = await db
      .select({ id: icpcTeams.id })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, icpcTeamId), eq(icpcTeams.contestId, cachedSession.targetIcpcContestId)))
      .limit(1);
    if (!team) {
      return { ok: false as const, active: false, error: "Team is not enrolled in this ICPC contest." };
    }
  } else if (userId) {
    // Verify eligibility: either already a participant (e.g. via join code) or targeted by scope.
    const [alreadyParticipant] = await db
      .select({ id: ideContestParticipants.id })
      .from(ideContestParticipants)
      .where(and(eq(ideContestParticipants.sessionId, cachedSession.id), eq(ideContestParticipants.userId, userId)))
      .limit(1);
    if (!alreadyParticipant && !(await isUserEligibleForSession(userId, cachedSession))) {
      return { ok: false as const, active: false, error: "Not enrolled in this session." };
    }
  }

  const auditWork = await db.transaction(async (tx) => {
    await tx
      .insert(ideContestParticipants)
      .values({
        sessionId: cachedSession.id,
        userId,
        icpcTeamId: userId ? null : icpcTeamId,
        clientInstanceIds: [cleanClientId],
        ipHashes: [input.ipHash],
        deviceCount: 1,
        joinedAt: now,
        lastSeenAt: now,
      })
      .onConflictDoNothing();

    // Lock participant row to prevent lost updates on concurrent flushes.
    const lockedRows = userId
      ? await tx.execute(
          sql`select id, client_instance_ids, ip_hashes, has_real_contest_file from ide_contest_participants where session_id = ${cachedSession.id}::uuid and user_id = ${userId}::uuid for update`,
        )
      : await tx.execute(
          sql`select id, client_instance_ids, ip_hashes, has_real_contest_file from ide_contest_participants where session_id = ${cachedSession.id}::uuid and icpc_team_id = ${icpcTeamId!}::uuid for update`,
        );
    const locked = lockedRows[0] as
      | { id: string; client_instance_ids: string[]; ip_hashes: string[]; has_real_contest_file: boolean }
      | undefined;
    if (!locked) return null;

    const prevClients = locked.client_instance_ids ?? [];
    const prevIps = locked.ip_hashes ?? [];
    const nextClients = prevClients.includes(cleanClientId) ? prevClients : [...prevClients, cleanClientId].slice(-10);
    const nextIps = prevIps.includes(input.ipHash) ? prevIps : [...prevIps, input.ipHash].slice(-10);
    // Count distinct browser instances (not campus Wi-Fi/hotspot IP changes) to avoid false positives.
    const deviceCount = Math.max(nextClients.length, 1);

    let hasRealFile = Boolean(locked.has_real_contest_file);
    if (incomingSnapshots.length > 0) {
      const [{ count: existingSnapCount }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(ideContestSnapshots)
        .where(eq(ideContestSnapshots.participantId, locked.id));
      const remaining = Math.max(0, MAX_SNAPSHOTS_PER_PARTICIPANT - existingSnapCount);
      const batch = incomingSnapshots.slice(0, remaining);
      if (batch.length > 0) {
        const snapRows = batch.map((snap) => {
          const code = snap.code.slice(0, MAX_SNAPSHOT_CODE_CHARS);
          if (!hasRealFile && isRealContestFile(code)) hasRealFile = true;
          const parsedMs = snap.at ? Date.parse(snap.at) : Number.NaN;
          const clampedAt =
            Number.isFinite(parsedMs) && parsedMs >= sessionStartMs - 60_000 && parsedMs <= now.getTime() + 5_000
              ? new Date(parsedMs)
              : now;
          const reason: SnapshotReason =
            snap.reason === "run" || snap.reason === "paste" || snap.reason === "final" ? snap.reason : "periodic";
          return {
            sessionId: cachedSession.id,
            participantId: locked.id,
            userId,
            icpcTeamId: userId ? null : icpcTeamId,
            fileName: snap.fileName.trim().slice(0, 60) || "main.cpp",
            language: snap.language.trim().slice(0, 16) || "cpp",
            code,
            charCount: code.length,
            reason,
            createdAt: clampedAt,
          };
        });
        await tx.insert(ideContestSnapshots).values(snapRows);
      } else {
        // Still check strict-mode eligibility even if snapshot cap was reached.
        for (const snap of incomingSnapshots) {
          if (!hasRealFile && isRealContestFile(snap.code)) {
            hasRealFile = true;
            break;
          }
        }
      }
    }

    if (
      input.events.length === 0 &&
      nextClients.length === prevClients.length &&
      nextIps.length === prevIps.length &&
      hasRealFile === Boolean(locked.has_real_contest_file)
    ) {
      await tx.update(ideContestParticipants).set({ lastSeenAt: now }).where(eq(ideContestParticipants.id, locked.id));
      return null;
    }

    if (input.events.length > 0) {
      const toInsert = input.events.slice(0, 50).map((ev) => {
        const sanitizedMeta: IdeContestEventMeta = {
          ...(typeof ev.meta?.chars === "number" ? { chars: Math.min(Math.max(0, Math.round(ev.meta.chars)), 100_000) } : {}),
          ...(typeof ev.meta?.lines === "number" ? { lines: Math.min(Math.max(0, Math.round(ev.meta.lines)), 10_000) } : {}),
          ...(typeof ev.meta?.snippet === "string" ? { snippet: ev.meta.snippet.slice(0, 240) } : {}),
          ...(typeof ev.meta?.blurGapMs === "number" ? { blurGapMs: Math.min(Math.max(0, Math.round(ev.meta.blurGapMs)), 3_600_000) } : {}),
          ...(typeof ev.meta?.awayMs === "number" ? { awayMs: Math.min(Math.max(0, Math.round(ev.meta.awayMs)), 86_400_000) } : {}),
          ...(typeof ev.meta?.fileName === "string" ? { fileName: ev.meta.fileName.slice(0, 60) } : {}),
          ...(typeof ev.meta?.language === "string" ? { language: ev.meta.language.slice(0, 16) } : {}),
          ...(typeof ev.meta?.templateName === "string" ? { templateName: ev.meta.templateName.slice(0, 60) } : {}),
          ...(typeof ev.meta?.reason === "string" ? { reason: ev.meta.reason.slice(0, 120) } : {}),
        };
        const { severity, points } = classifyEvent({ type: ev.type, meta: sanitizedMeta });
        // Clamp client timestamp to [sessionStart, now + 5s] so timelines cannot be falsified.
        const parsedMs = ev.at ? Date.parse(ev.at) : Number.NaN;
        const clampedAt =
          Number.isFinite(parsedMs) && parsedMs >= sessionStartMs - 60_000 && parsedMs <= now.getTime() + 5_000
            ? new Date(parsedMs)
            : now;
        return {
          sessionId: cachedSession.id,
          participantId: locked.id,
          userId,
          icpcTeamId: userId ? null : icpcTeamId,
          type: ev.type,
          severity,
          points,
          meta: sanitizedMeta,
          createdAt: clampedAt,
        };
      });
      await tx.insert(ideContestEvents).values(toInsert);
    }

    await tx
      .update(ideContestParticipants)
      .set({
        clientInstanceIds: nextClients,
        ipHashes: nextIps,
        deviceCount,
        hasRealContestFile: hasRealFile,
        lastSeenAt: now,
      })
      .where(eq(ideContestParticipants.id, locked.id));

    return { participantId: locked.id, deviceCount };
  });

  // Recompute suspicion score outside the row-locked ingestion transaction so DB pool
  // connections are released immediately after event writes.
  if (auditWork) {
    try {
      const recentEvents = await db
        .select({ type: ideContestEvents.type, meta: ideContestEvents.meta, createdAt: ideContestEvents.createdAt })
        .from(ideContestEvents)
        .where(eq(ideContestEvents.participantId, auditWork.participantId))
        .orderBy(desc(ideContestEvents.createdAt))
        .limit(500);

      const summary = evaluateParticipantAudit(
        recentEvents.map((e) => ({ type: e.type as IdeContestEventType, meta: e.meta ?? {}, at: e.createdAt.toISOString() })),
        { deviceCount: auditWork.deviceCount },
      );

      await db
        .update(ideContestParticipants)
        .set({
          suspicionScore: summary.score,
          verdict: summary.verdict,
          summary,
        })
        .where(eq(ideContestParticipants.id, auditWork.participantId));
    } catch (err) {
      console.warn(
        "[ide-contest] post-tx audit recompute failed:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Also upsert latest ICPC workspace files in place so final team code survives past MAX_SNAPSHOTS_PER_PARTICIPANT.
  if (cachedSession.scope === "icpc" && cachedSession.targetIcpcContestId && incomingSnapshots.length > 0) {
    const contestId = cachedSession.targetIcpcContestId;
    try {
      let resolvedTeamId = icpcTeamId;
      if (!resolvedTeamId && userId) {
        const [membership] = await db
          .select({ teamId: icpcTeamMembers.teamId })
          .from(icpcTeamMembers)
          .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
          .where(and(eq(icpcTeams.contestId, contestId), eq(icpcTeamMembers.userId, userId)))
          .limit(1);
        resolvedTeamId = membership?.teamId ?? null;
      }
      if (resolvedTeamId) {
        const sanitized = sanitizeTeamFilesBatch(
          incomingSnapshots.map((s) => ({
            filePath: s.fileName,
            language: s.language,
            code: s.code,
          })),
        );
        if (sanitized.ok && sanitized.files.length > 0) {
          await upsertIcpcTeamFiles(contestId, resolvedTeamId, sanitized.files);
        }
      }
    } catch {
      // Best-effort; never fail contest event ingestion.
    }
  }

  return { ok: true as const, active: true, endsAt: cachedSession.endsAt };
}

// ---------------------------------------------------------------------------
// Manager dashboard queries: scoped by role, consistent desc timelines,
// bounded event payloads.
// ---------------------------------------------------------------------------

export async function listContestSessions(viewer: ContestRoleUser) {
  const isGlobalMgr = await canManageGlobalIdeContest(viewer);
  let allowedTrackSlugs: string[] = [];
  if (!isGlobalMgr) {
    const sem = await currentSemester();
    allowedTrackSlugs = await manageableTracks(viewer, sem);
  }

  const sessions = await db
    .select({
      session: ideContestSessions,
      creatorName: users.name,
      creatorHandle: users.cfHandle,
      archive: {
        participantCount: ideContestArchives.participantCount,
        eventCount: ideContestArchives.eventCount,
        redCount: ideContestArchives.redCount,
        yellowCount: ideContestArchives.yellowCount,
        greenCount: ideContestArchives.greenCount,
        rawBytes: ideContestArchives.rawBytes,
        compressedBytes: ideContestArchives.compressedBytes,
      },
    })
    .from(ideContestSessions)
    .leftJoin(users, eq(users.id, ideContestSessions.createdById))
    .leftJoin(ideContestArchives, eq(ideContestArchives.sessionId, ideContestSessions.id))
    .where(
      isGlobalMgr
        ? undefined
        : or(
            eq(ideContestSessions.createdById, viewer.id),
            allowedTrackSlugs.length
              ? and(eq(ideContestSessions.scope, "track"), inArray(ideContestSessions.targetTrackSlug, allowedTrackSlugs))
              : undefined,
          ),
    )
    .orderBy(desc(ideContestSessions.createdAt))
    .limit(60);

  const nonArchivedIds = sessions.filter((s) => s.session.status !== "archived").map((s) => s.session.id);
  const liveCounts = new Map<string, { total: number; red: number; yellow: number; green: number }>();
  if (nonArchivedIds.length) {
    const rows = await db
      .select({
        sessionId: ideContestParticipants.sessionId,
        total: sql<number>`count(*)::int`,
        red: sql<number>`count(*) filter (where ${ideContestParticipants.verdict} = 'red')::int`,
        yellow: sql<number>`count(*) filter (where ${ideContestParticipants.verdict} = 'yellow')::int`,
        green: sql<number>`count(*) filter (where ${ideContestParticipants.verdict} = 'green')::int`,
      })
      .from(ideContestParticipants)
      .where(inArray(ideContestParticipants.sessionId, nonArchivedIds))
      .groupBy(ideContestParticipants.sessionId);
    for (const r of rows) liveCounts.set(r.sessionId, { total: r.total, red: r.red, yellow: r.yellow, green: r.green });
  }

  const now = Date.now();
  return sessions.map((row) => {
    const effectiveStatus =
      row.session.status === "active" && row.session.endsAt.getTime() <= now ? ("ended" as const) : row.session.status;
    const isArchived = effectiveStatus === "archived" && row.archive != null;
    const stats = isArchived
      ? {
          total: row.archive?.participantCount ?? 0,
          red: row.archive?.redCount ?? 0,
          yellow: row.archive?.yellowCount ?? 0,
          green: row.archive?.greenCount ?? 0,
        }
      : (liveCounts.get(row.session.id) ?? { total: 0, red: 0, yellow: 0, green: 0 });
    return {
      ...row.session,
      status: effectiveStatus,
      creatorLabel: row.creatorHandle ?? row.creatorName ?? "Manager",
      stats,
      archiveMeta: isArchived
        ? {
            rawBytes: row.archive?.rawBytes ?? 0,
            compressedBytes: row.archive?.compressedBytes ?? 0,
            eventCount: row.archive?.eventCount ?? 0,
          }
        : null,
    };
  });
}

export type AuditDetailParticipant = {
  id: string;
  userId: string;
  handle: string | null;
  name: string;
  email: string;
  deviceCount: number;
  hasRealContestFile: boolean;
  joinedAt: string;
  lastSeenAt: string;
  score: number;
  verdict: IdeContestVerdict;
  summary: ParticipantAuditSummary;
  reviewStatus: "pending" | "cleared" | "confirmed";
  reviewNote: string | null;
  events: ScoredEvent[];
  snapshots: ArchivedSnapshot[];
};

function computeSimilarityFromParticipants(participants: AuditDetailParticipant[]): SimilarityPair[] {
  const finalEntries: { userId: string; handle: string | null; name: string; fileName: string; language: string; code: string }[] = [];
  for (const p of participants) {
    if (!p.snapshots.length) continue;
    // Take each participant's latest non-trivial snapshot per file (preferring the last captured file).
    const byFile = new Map<string, ArchivedSnapshot>();
    for (const s of p.snapshots) byFile.set(s.fileName, s);
    // Pick the longest/latest file snapshot so multi-problem sessions compare real solutions.
    const latestPerFile = Array.from(byFile.values()).sort((a, b) => b.at.localeCompare(a.at));
    for (const snap of latestPerFile.slice(0, 4)) {
      finalEntries.push({
        userId: p.userId,
        handle: p.handle,
        name: p.name,
        fileName: snap.fileName,
        language: snap.language,
        code: snap.code,
      });
    }
  }
  return findSimilarFinalCodes(finalEntries, 60);
}

export async function getContestAuditDetail(sessionId: string) {
  const [session] = await db.select().from(ideContestSessions).where(eq(ideContestSessions.id, sessionId));
  if (!session) return null;

  const effectiveStatus =
    session.status === "active" && session.endsAt.getTime() <= Date.now() ? ("ended" as const) : session.status;
  const normalizedSession = { ...session, status: effectiveStatus };

  if (effectiveStatus === "archived") {
    const [arch] = await db.select().from(ideContestArchives).where(eq(ideContestArchives.sessionId, sessionId));
    if (arch) {
      const bundle = decompressAuditArchive(arch.payloadGzip);
      const participants: AuditDetailParticipant[] = (bundle?.participants ?? []).map((p) => ({
        id: `${sessionId}:${p.userId}`,
        ...p,
        hasRealContestFile: Boolean(p.hasRealContestFile),
        snapshots: p.snapshots ?? [],
      }));
      const similarityPairs = computeSimilarityFromParticipants(participants);
      return {
        session: normalizedSession,
        archived: true as const,
        archiveMeta: {
          archivedAt: arch.archivedAt.toISOString(),
          rawBytes: arch.rawBytes,
          compressedBytes: arch.compressedBytes,
          eventCount: arch.eventCount,
        },
        participants,
        similarityPairs,
        missingUsers: [] as { id: string; handle: string | null; name: string; email: string }[],
      };
    }
  }

  const [pRows, eRows, sRows] = await Promise.all([
    db
      .select({
        participant: ideContestParticipants,
        user: { id: users.id, name: users.name, email: users.email, cfHandle: users.cfHandle },
        team: {
          id: icpcTeams.id,
          name: icpcTeams.name,
          loginUsername: icpcTeams.loginUsername,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
        },
      })
      .from(ideContestParticipants)
      .leftJoin(users, eq(users.id, ideContestParticipants.userId))
      .leftJoin(icpcTeams, eq(icpcTeams.id, ideContestParticipants.icpcTeamId))
      .where(eq(ideContestParticipants.sessionId, sessionId))
      .orderBy(desc(ideContestParticipants.suspicionScore), asc(ideContestParticipants.joinedAt)),
    db
      .select()
      .from(ideContestEvents)
      .where(eq(ideContestEvents.sessionId, sessionId))
      .orderBy(desc(ideContestEvents.createdAt))
      .limit(5000),
    db
      .select()
      .from(ideContestSnapshots)
      .where(eq(ideContestSnapshots.sessionId, sessionId))
      .orderBy(asc(ideContestSnapshots.createdAt))
      .limit(3000),
  ]);

  const eventsByP = new Map<string, ScoredEvent[]>();
  for (const e of eRows) {
    const list = eventsByP.get(e.participantId) ?? [];
    list.push({
      type: e.type as IdeContestEventType,
      severity: e.severity,
      points: e.points,
      meta: e.meta ?? {},
      at: e.createdAt.toISOString(),
    });
    eventsByP.set(e.participantId, list);
  }

  const snapsByP = new Map<string, ArchivedSnapshot[]>();
  for (const s of sRows) {
    const list = snapsByP.get(s.participantId) ?? [];
    list.push({
      id: s.id,
      fileName: s.fileName,
      language: s.language,
      code: s.code,
      charCount: s.charCount,
      reason: s.reason as SnapshotReason,
      at: s.createdAt.toISOString(),
    });
    snapsByP.set(s.participantId, list);
  }

  const participants: AuditDetailParticipant[] = pRows
    .filter(({ user, team }) => Boolean(user || team))
    .map(({ participant, user, team }) => {
      const evs = eventsByP.get(participant.id) ?? [];
      const snaps = snapsByP.get(participant.id) ?? [];
      const summary =
        participant.summary ??
        evaluateParticipantAudit(
          evs.map((e) => ({ type: e.type, meta: e.meta, at: e.at })),
          { deviceCount: participant.deviceCount },
        );
      const deskSuffix = team && (team.lab || team.seat) ? ` (${[team.lab, team.seat].filter(Boolean).join(" / ")})` : "";
      return {
        id: participant.id,
        userId: user?.id ?? team?.id ?? participant.id,
        handle: user ? user.cfHandle : (team?.loginUsername ?? null),
        name: user ? user.name : `${team?.name ?? "Lab Team"}${deskSuffix}`,
        email: user ? user.email : `lab-team:${team?.loginUsername ?? participant.id}`,
        deviceCount: participant.deviceCount,
        hasRealContestFile: participant.hasRealContestFile,
        joinedAt: participant.joinedAt.toISOString(),
        lastSeenAt: participant.lastSeenAt.toISOString(),
        score: participant.suspicionScore,
        verdict: participant.verdict,
        summary,
        reviewStatus: participant.reviewStatus,
        reviewNote: participant.reviewNote,
        events: evs,
        snapshots: snaps,
      };
    });

  const similarityPairs = computeSimilarityFromParticipants(participants);

  const presentIds = new Set(participants.map((p) => p.userId));
  let missingUsers: { id: string; handle: string | null; name: string; email: string }[] = [];
  if (session.scope === "users" && session.targetUserIds.length > 0) {
    const missingIds = session.targetUserIds.filter((uid) => !presentIds.has(uid));
    if (missingIds.length > 0) {
      missingUsers = await db
        .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, missingIds))
        .orderBy(asc(users.name));
    }
  } else if (session.scope === "track" && session.targetTrackSlug && session.targetSemesterId) {
    const enrolled = await db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
      .from(trackStudents)
      .innerJoin(users, eq(users.id, trackStudents.userId))
      .where(and(eq(trackStudents.trackSlug, session.targetTrackSlug), eq(trackStudents.semesterId, session.targetSemesterId)))
      .orderBy(asc(users.name));
    missingUsers = enrolled.filter((u) => !presentIds.has(u.id));
  } else if (session.scope === "minidiv" && session.targetMinidivId) {
    const players = await db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
      .from(minidivPlayers)
      .innerJoin(users, eq(users.id, minidivPlayers.userId))
      .where(eq(minidivPlayers.minidivId, session.targetMinidivId))
      .orderBy(asc(users.name));
    missingUsers = players.filter((u) => !presentIds.has(u.id));
  } else if (session.scope === "duel" && session.targetDuelId) {
    const [d] = await db
      .select({ challengerId: duels.challengerId, opponentId: duels.opponentId })
      .from(duels)
      .where(eq(duels.id, session.targetDuelId));
    if (d) {
      const missingIds = [d.challengerId, d.opponentId].filter((uid) => !presentIds.has(uid));
      if (missingIds.length) {
        missingUsers = await db
          .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, missingIds))
          .orderBy(asc(users.name));
      }
    }
  } else if (session.scope === "tournament" && session.targetTournamentId) {
    const players = await db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
      .from(tournamentPlayers)
      .innerJoin(users, eq(users.id, tournamentPlayers.userId))
      .where(eq(tournamentPlayers.tournamentId, session.targetTournamentId))
      .orderBy(asc(users.name));
    missingUsers = players.filter((u) => !presentIds.has(u.id));
  } else if (session.scope === "icpc" && session.targetIcpcContestId) {
    const members = await db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, email: users.email })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .innerJoin(users, eq(users.id, icpcTeamMembers.userId))
      .where(eq(icpcTeams.contestId, session.targetIcpcContestId))
      .orderBy(asc(users.name));
    const seen = new Set<string>();
    missingUsers = members.filter((u) => {
      if (presentIds.has(u.id) || seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    });
  }

  return {
    session: normalizedSession,
    archived: false as const,
    archiveMeta: null,
    participants,
    similarityPairs,
    missingUsers,
  };
}

/** Find the latest Contest Mode session linked to a Mini Div, Duel, Tournament, or ICPC Contest. */
export async function findSessionForTarget(target: {
  minidivId?: string;
  duelId?: string;
  tournamentId?: string;
  icpcContestId?: string;
}) {
  const cond = target.minidivId
    ? eq(ideContestSessions.targetMinidivId, target.minidivId)
    : target.duelId
      ? eq(ideContestSessions.targetDuelId, target.duelId)
      : target.tournamentId
        ? eq(ideContestSessions.targetTournamentId, target.tournamentId)
        : target.icpcContestId
          ? eq(ideContestSessions.targetIcpcContestId, target.icpcContestId)
          : null;
  if (!cond) return null;
  const [row] = await db
    .select({
      id: ideContestSessions.id,
      status: ideContestSessions.status,
      strictMode: ideContestSessions.strictMode,
      joinCode: ideContestSessions.joinCode,
      endsAt: ideContestSessions.endsAt,
    })
    .from(ideContestSessions)
    .where(cond)
    .orderBy(desc(ideContestSessions.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Strict-mode verification lookup for Mini Div and Duel scoring:
 * returns which players have a real contest file recorded in PXL IDE.
 */
export async function getStrictModeContext(target: { minidivId?: string; duelId?: string }) {
  const session = await findSessionForTarget(target);
  if (!session || !session.strictMode) {
    return { sessionId: session?.id ?? null, strictMode: false, verifiedUserIds: new Set<string>() };
  }
  const rows = await db
    .select({ userId: ideContestParticipants.userId })
    .from(ideContestParticipants)
    .where(
      and(
        eq(ideContestParticipants.sessionId, session.id),
        eq(ideContestParticipants.hasRealContestFile, true),
        isNotNull(ideContestParticipants.userId),
      ),
    );
  return {
    sessionId: session.id,
    strictMode: true,
    verifiedUserIds: new Set(rows.flatMap((r) => (r.userId ? [r.userId] : []))),
  };
}

/** Keep a linked Contest Mode session's window in sync when a Mini Div is force-started early. */
export async function syncContestWindowForTarget(target: { minidivId: string }, startsAt: Date, durationMinutes: number) {
  const endsAt = new Date(startsAt.getTime() + Math.min(Math.max(Math.round(durationMinutes), 10), 1440) * 60_000);
  const updated = await db
    .update(ideContestSessions)
    .set({ startsAt, endsAt })
    .where(and(eq(ideContestSessions.targetMinidivId, target.minidivId), eq(ideContestSessions.status, "active")))
    .returning({ id: ideContestSessions.id });
  if (updated.length > 0) bustTag("ide-contests");
}

/** End any active Contest Mode session linked to a finished/cancelled Mini Div, Duel, Tournament, or ICPC Contest. */
export async function endContestSessionForTarget(target: {
  minidivId?: string;
  duelId?: string;
  tournamentId?: string;
  icpcContestId?: string;
}) {
  const cond = target.minidivId
    ? eq(ideContestSessions.targetMinidivId, target.minidivId)
    : target.duelId
      ? eq(ideContestSessions.targetDuelId, target.duelId)
      : target.tournamentId
        ? eq(ideContestSessions.targetTournamentId, target.tournamentId)
        : target.icpcContestId
          ? eq(ideContestSessions.targetIcpcContestId, target.icpcContestId)
          : null;
  if (!cond) return;
  const updated = await db
    .update(ideContestSessions)
    .set({ status: "ended", endsAt: new Date() })
    .where(and(cond, eq(ideContestSessions.status, "active")))
    .returning({ id: ideContestSessions.id });
  if (updated.length > 0) bustTag("ide-contests");
}

/**
 * Enroll all Arena-linked members of teams in an ICPC contest into its active IDE Contest Mode session.
 * Safe to call repeatedly whenever teams or walk-ins are added.
 */
export async function enrollIcpcTeamUsersInContestMode(
  contestId: string,
  sessionId?: string,
  onlyUserIds?: string[],
): Promise<number> {
  let targetSessionId = sessionId ?? null;
  if (!targetSessionId) {
    const [contest] = await db
      .select({ ideContestSessionId: icpcContests.ideContestSessionId })
      .from(icpcContests)
      .where(eq(icpcContests.id, contestId))
      .limit(1);
    targetSessionId = contest?.ideContestSessionId ?? null;
  }
  if (!targetSessionId) return 0;

  const [session] = await db
    .select({ id: ideContestSessions.id, status: ideContestSessions.status })
    .from(ideContestSessions)
    .where(eq(ideContestSessions.id, targetSessionId))
    .limit(1);
  if (!session || session.status !== "active") return 0;

  let uniqueUserIds: string[];
  if (onlyUserIds) {
    uniqueUserIds = Array.from(new Set(onlyUserIds.filter(Boolean)));
  } else {
    const memberRows = await db
      .select({ userId: icpcTeamMembers.userId })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contestId), isNotNull(icpcTeamMembers.userId)));

    uniqueUserIds = Array.from(
      new Set(memberRows.map((m) => m.userId).filter((id): id is string => Boolean(id))),
    );
  }
  if (uniqueUserIds.length === 0) return 0;

  await db
    .insert(ideContestParticipants)
    .values(uniqueUserIds.map((userId) => ({ sessionId: session.id, userId })))
    .onConflictDoNothing();
  return uniqueUserIds.length;
}

const icpcSessionEnsureInFlight = new Map<string, Promise<{ id: string; joinCode: string; created: boolean }>>();

/**
 * Ensure an active IDE Contest Mode session exists and is synced for a running ICPC contest.
 * Automatically creates/links the session, syncs its window & strictMode, and enrolls all team users.
 * Serialized per contest and guarded by a partial unique index to prevent concurrent start-time stampedes.
 */
export async function ensureIcpcContestModeSession(
  contest: {
    id: string;
    title: string;
    startsAt: Date;
    endsAt: Date;
    idePolicy: "strict_ide" | "open_ide";
    ideRestrictions?: Partial<IdeContestRestrictions> | null;
    ideContestSessionId: string | null;
    createdBy?: string | null;
  },
  actorUserId?: string | null,
): Promise<{ id: string; joinCode: string; created: boolean }> {
  const pending = icpcSessionEnsureInFlight.get(contest.id);
  if (pending) return pending;

  const task = (async () => {
    const strictMode = contest.idePolicy === "strict_ide";
    const restrictions = normalizeIdeRestrictions(contest.ideRestrictions);
    const now = new Date();
    const effectiveStart = contest.startsAt.getTime() > now.getTime() ? now : contest.startsAt;
    const effectiveEnd =
      contest.endsAt.getTime() > now.getTime()
        ? contest.endsAt
        : new Date(now.getTime() + 60 * 60_000);

    // Check if an active session is already linked (either via contest.ideContestSessionId or targetIcpcContestId).
    const existing = contest.ideContestSessionId
      ? (
          await db
            .select({
              id: ideContestSessions.id,
              status: ideContestSessions.status,
              joinCode: ideContestSessions.joinCode,
            })
            .from(ideContestSessions)
            .where(eq(ideContestSessions.id, contest.ideContestSessionId))
            .limit(1)
        )[0] ?? null
      : await findSessionForTarget({ icpcContestId: contest.id });

    if (existing && existing.status === "active") {
      await db
        .update(ideContestSessions)
        .set({
          title: contest.title.slice(0, 80),
          startsAt: effectiveStart,
          endsAt: effectiveEnd,
          strictMode,
          restrictions,
        })
        .where(eq(ideContestSessions.id, existing.id));
      if (contest.ideContestSessionId !== existing.id) {
        await db
          .update(icpcContests)
          .set({ ideContestSessionId: existing.id })
          .where(eq(icpcContests.id, contest.id));
      }
      bustTag("ide-contests");
      await enrollIcpcTeamUsersInContestMode(contest.id, existing.id);
      return { id: existing.id, joinCode: existing.joinCode, created: false };
    }

    const durationMinutes = Math.max(15, Math.min(1440, Math.ceil((effectiveEnd.getTime() - effectiveStart.getTime()) / 60_000)));
    let created: { id: string; joinCode: string };
    try {
      created = await createContestSession({
        title: contest.title,
        createdById: actorUserId ?? contest.createdBy ?? null,
        scope: "icpc",
        targetIcpcContestId: contest.id,
        strictMode,
        restrictions,
        startsAt: effectiveStart,
        durationMinutes,
      });
    } catch (err) {
      // Another instance created the active session concurrently (partial unique index violation).
      const winner = await findSessionForTarget({ icpcContestId: contest.id });
      if (winner && winner.status === "active") {
        await enrollIcpcTeamUsersInContestMode(contest.id, winner.id);
        return { id: winner.id, joinCode: winner.joinCode, created: false };
      }
      throw err;
    }

    await db
      .update(icpcContests)
      .set({ ideContestSessionId: created.id, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));

    await enrollIcpcTeamUsersInContestMode(contest.id, created.id);
    return { id: created.id, joinCode: created.joinCode, created: true };
  })();

  icpcSessionEnsureInFlight.set(contest.id, task);
  try {
    return await task;
  } finally {
    if (icpcSessionEnsureInFlight.get(contest.id) === task) {
      icpcSessionEnsureInFlight.delete(contest.id);
    }
  }
}

/** Sync updated IDE restrictions from an ICPC contest to its active IDE Contest Mode session (if any). */
export async function syncIcpcContestRestrictions(
  contestId: string,
  restrictions: IdeContestRestrictions,
): Promise<void> {
  const updated = await db
    .update(ideContestSessions)
    .set({ restrictions: normalizeIdeRestrictions(restrictions) })
    .where(and(eq(ideContestSessions.targetIcpcContestId, contestId), eq(ideContestSessions.status, "active")))
    .returning({ id: ideContestSessions.id });
  if (updated.length > 0) bustTag("ide-contests");
}

/**
 * Automatic ICPC contest + IDE Contest Mode lifecycle scheduler:
 * - Transitions `scheduled` contests whose `startsAt <= now < endsAt` to `running` and starts Contest Mode.
 * - Ensures any already-`running` contest with `endsAt > now` has an active Contest Mode session.
 * - Transitions `running` contests whose `endsAt <= now` to `ended` and ends their Contest Mode session.
 * - Ends any active Contest Mode session whose linked ICPC contest already transitioned to `ended`/`archived`
 *   (e.g. via lazy `syncContestStatusIfNeeded` on read).
 */
export async function syncDueIcpcContests(): Promise<{ started: number; ended: number }> {
  const now = new Date();
  let started = 0;
  let ended = 0;

  // 1. Auto-start scheduled contests whose window has opened.
  const dueToStart = await db
    .select()
    .from(icpcContests)
    .where(and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, now), gt(icpcContests.endsAt, now)));

  for (const c of dueToStart) {
    await db
      .update(icpcContests)
      .set({ status: "running", updatedAt: now })
      .where(and(eq(icpcContests.id, c.id), eq(icpcContests.status, "scheduled")));
    await ensureIcpcContestModeSession(c, c.createdBy);
    started++;
  }

  // 2. Ensure currently running contests have an active Contest Mode session.
  const runningMissing = await db
    .select()
    .from(icpcContests)
    .where(and(eq(icpcContests.status, "running"), gt(icpcContests.endsAt, now), isNull(icpcContests.ideContestSessionId)));

  for (const c of runningMissing) {
    await ensureIcpcContestModeSession(c, c.createdBy);
  }

  // 3. Auto-end running contests whose end time has passed.
  const dueToEnd = await db
    .select({ id: icpcContests.id })
    .from(icpcContests)
    .where(and(eq(icpcContests.status, "running"), lte(icpcContests.endsAt, now)));

  for (const c of dueToEnd) {
    await db
      .update(icpcContests)
      .set({ status: "ended", updatedAt: now })
      .where(and(eq(icpcContests.id, c.id), eq(icpcContests.status, "running")));
    await endContestSessionForTarget({ icpcContestId: c.id });
    ended++;
  }

  // 4. Clean up any active Contest Mode sessions whose linked ICPC contest already flipped to ended/archived.
  const staleActiveSessions = await db
    .select({ contestId: icpcContests.id })
    .from(ideContestSessions)
    .innerJoin(icpcContests, eq(ideContestSessions.targetIcpcContestId, icpcContests.id))
    .where(
      and(
        eq(ideContestSessions.status, "active"),
        or(
          inArray(icpcContests.status, ["ended", "archived"]),
          lte(icpcContests.endsAt, now),
        ),
      ),
    );
  for (const row of staleActiveSessions) {
    await endContestSessionForTarget({ icpcContestId: row.contestId });
    ended++;
  }

  if (started > 0 || ended > 0) {
    bumpIcpcCacheGen();
    bustTag("icpc");
  }

  // 5. Evaluate opt-in scheduled Contest Day Mode (15m before start / 15m after end, multi-contest guarded).
  try {
    const { syncScheduledContestDayMode } = await import("@/lib/icpc-day-mode-schedule-server");
    await syncScheduledContestDayMode(now.getTime());
  } catch (err) {
    console.error("[cron] scheduled Contest Day Mode check failed:", err);
  }

  return { started, ended };
}

export async function reviewParticipant(input: {
  sessionId: string;
  userId: string;
  reviewerId: string;
  reviewStatus: "pending" | "cleared" | "confirmed";
  reviewNote: string | null;
}) {
  const [session] = await db
    .select({ status: ideContestSessions.status })
    .from(ideContestSessions)
    .where(eq(ideContestSessions.id, input.sessionId));
  if (!session || session.status === "archived") return;

  await db
    .update(ideContestParticipants)
    .set({
      reviewStatus: input.reviewStatus,
      reviewNote: input.reviewNote?.trim().slice(0, 300) || null,
      reviewedById: input.reviewerId,
      reviewedAt: new Date(),
    })
    .where(
      and(
        eq(ideContestParticipants.sessionId, input.sessionId),
        or(eq(ideContestParticipants.userId, input.userId), eq(ideContestParticipants.icpcTeamId, input.userId)),
      ),
    );
}

/** Options for the "Start Contest Mode" form: real members (excluding test accounts), tracks, and open Mini Divs. */
export async function contestFormOptions(viewer: ContestRoleUser) {
  const isGlobalMgr = await canManageGlobalIdeContest(viewer);
  const sem = await currentSemester();
  const [members, allTrackRows, openMinidivs] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, cfHandle: users.cfHandle, email: users.email })
      .from(users)
      .where(and(eq(users.banned, false), isNull(users.testExpiresAt)))
      .orderBy(sql`${users.cfHandleLower} asc nulls last`, asc(users.name))
      .limit(1000),
    isGlobalMgr
      ? db.select({ slug: tracks.slug, name: tracks.name }).from(tracks).orderBy(asc(tracks.position), asc(tracks.name))
      : manageableTracks(viewer, sem).then((slugs) =>
          slugs.length === 0
            ? []
            : db
                .select({ slug: tracks.slug, name: tracks.name })
                .from(tracks)
                .where(inArray(tracks.slug, slugs))
                .orderBy(asc(tracks.position), asc(tracks.name)),
        ),
    isGlobalMgr
      ? db
          .select({ id: minidivs.id, title: minidivs.title, status: minidivs.status })
          .from(minidivs)
          .where(or(eq(minidivs.status, "lobby"), eq(minidivs.status, "running")))
          .orderBy(desc(minidivs.startsAt))
          .limit(30)
      : Promise.resolve([]),
  ]);
  return { members, tracks: allTrackRows, minidivs: openMinidivs, canGlobal: isGlobalMgr };
}
