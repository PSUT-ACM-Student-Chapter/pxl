import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  ideContestArchives,
  ideContestEvents,
  ideContestParticipants,
  ideContestSessions,
  minidivPlayers,
  minidivs,
  tracks,
  trackStudents,
  users,
} from "@/db";
import type { User } from "./auth";
import { bustTag, cached } from "./cache";
import { hmac, safeEqual } from "./crypto";
import {
  classifyEvent,
  compressAuditArchive,
  decompressAuditArchive,
  evaluateParticipantAudit,
  type ArchivedParticipant,
  type IdeContestEventInput,
  type IdeContestEventMeta,
  type IdeContestEventType,
  type IdeContestVerdict,
  type ParticipantAuditSummary,
  type ScoredEvent,
} from "./ide-contest-rules";
import { currentSemester, isCurrentHead } from "./semesters";
import { manageableTracks } from "./tracks";

// ---------------------------------------------------------------------------
// Permissions:
// - Admins, committee members, and current heads of training can manage ALL
//   Contest Mode sessions (including global).
// - Track trainers can manage sessions they created or scoped to their tracks.
// ---------------------------------------------------------------------------

export async function canManageGlobalIdeContest(user: Pick<User, "id" | "isAdmin" | "isCommittee"> | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin || user.isCommittee) return true;
  return isCurrentHead(user.id);
}

export async function canManageIdeContest(user: Pick<User, "id" | "isAdmin" | "isCommittee"> | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin || user.isCommittee) return true;
  const sem = await currentSemester();
  // manageableTracks already returns all tracks for a current head of training.
  const managed = await manageableTracks(user, sem);
  return managed.length > 0;
}

export async function canAccessContestSession(
  user: Pick<User, "id" | "isAdmin" | "isCommittee">,
  session: { createdById: string | null; scope: string; targetTrackSlug: string | null },
): Promise<boolean> {
  if (await canManageGlobalIdeContest(user)) return true;
  if (session.createdById === user.id) return true;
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

const IDE_TOKEN_TTL_MS = 12 * 3600_000;

type IdeIdentityPayload = {
  uid: string;
  v: number;
  exp: number;
};

export function mintIdeToken(user: Pick<User, "id" | "sessionVersion">): string {
  const payload: IdeIdentityPayload = {
    uid: user.id,
    v: user.sessionVersion,
    exp: Date.now() + IDE_TOKEN_TTL_MS,
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmac(`ide-token:${b64}`);
  return `${b64}.${sig}`;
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
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      cfHandle: users.cfHandle,
      banned: users.banned,
      sessionVersion: users.sessionVersion,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(eq(users.id, parsed.uid));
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

type CachedSession = {
  id: string;
  title: string;
  scope: "global" | "users" | "track" | "minidiv";
  targetUserIds: string[];
  targetTrackSlug: string | null;
  targetSemesterId: string | null;
  targetMinidivId: string | null;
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
        joinCode: ideContestSessions.joinCode,
        startsAt: ideContestSessions.startsAt,
        endsAt: ideContestSessions.endsAt,
      })
      .from(ideContestSessions)
      .where(and(eq(ideContestSessions.status, "active"), gt(ideContestSessions.endsAt, new Date())))
      .orderBy(desc(ideContestSessions.createdAt));

    return rows.map((r) => ({
      ...r,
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
  const bytes = randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) out += alphabet[bytes[i] % alphabet.length];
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
  createdById: string;
  scope: "global" | "users" | "track" | "minidiv";
  targetUserIds?: string[];
  targetTrackSlug?: string | null;
  targetMinidivId?: string | null;
  durationMinutes: number;
  startsAt?: Date;
  retentionDays?: number;
}) {
  const title = input.title.trim().slice(0, 80);
  if (!title) throw new Error("Session title is required.");
  const durationMin = Math.min(Math.max(Math.round(input.durationMinutes), 10), 720);
  const retentionDays = Math.min(Math.max(Math.round(input.retentionDays ?? 14), 1), 90);
  const startsAt = input.startsAt ?? new Date();
  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);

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
      })
      .from(ideContestParticipants)
      .innerJoin(users, eq(users.id, ideContestParticipants.userId))
      .where(eq(ideContestParticipants.sessionId, sessionId))
      .orderBy(desc(ideContestParticipants.suspicionScore), asc(ideContestParticipants.joinedAt));

    const eventRows = await tx
      .select()
      .from(ideContestEvents)
      .where(eq(ideContestEvents.sessionId, sessionId))
      .orderBy(desc(ideContestEvents.createdAt));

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

    let redCount = 0;
    let yellowCount = 0;
    let greenCount = 0;

    const archivedParticipants: ArchivedParticipant[] = participantRows.map(({ participant, user }) => {
      const evs = eventsByParticipant.get(participant.id) ?? [];
      const summary =
        participant.summary ??
        evaluateParticipantAudit(
          evs.map((e) => ({ type: e.type, at: e.at, meta: e.meta })),
          { deviceCount: participant.deviceCount },
        );
      if (participant.verdict === "red") redCount++;
      else if (participant.verdict === "yellow") yellowCount++;
      else greenCount++;
      return {
        userId: user.id,
        handle: user.cfHandle,
        name: user.name,
        email: user.email,
        deviceCount: participant.deviceCount,
        joinedAt: participant.joinedAt.toISOString(),
        lastSeenAt: participant.lastSeenAt.toISOString(),
        score: participant.suspicionScore,
        verdict: participant.verdict,
        summary,
        reviewStatus: participant.reviewStatus,
        reviewNote: participant.reviewNote,
        events: evs,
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
// Ingest batched anti-cheat events atomically with row lock + eligibility check.
// ---------------------------------------------------------------------------

export async function recordContestEvents(input: {
  sessionId: string;
  userId: string;
  clientInstanceId: string;
  ipHash: string;
  events: IdeContestEventInput[];
}) {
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

  // Verify eligibility: either already a participant (e.g. via join code) or targeted by scope.
  const [alreadyParticipant] = await db
    .select({ id: ideContestParticipants.id })
    .from(ideContestParticipants)
    .where(and(eq(ideContestParticipants.sessionId, cachedSession.id), eq(ideContestParticipants.userId, input.userId)))
    .limit(1);
  if (!alreadyParticipant && !(await isUserEligibleForSession(input.userId, cachedSession))) {
    return { ok: false as const, active: false, error: "Not enrolled in this session." };
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(ideContestParticipants)
      .values({
        sessionId: cachedSession.id,
        userId: input.userId,
        clientInstanceIds: [cleanClientId],
        ipHashes: [input.ipHash],
        deviceCount: 1,
        joinedAt: now,
        lastSeenAt: now,
      })
      .onConflictDoNothing();

    // Lock participant row to prevent lost updates on concurrent flushes.
    const lockedRows = await tx.execute(
      sql`select id, client_instance_ids, ip_hashes from ide_contest_participants where session_id = ${cachedSession.id}::uuid and user_id = ${input.userId}::uuid for update`,
    );
    const locked = lockedRows[0] as { id: string; client_instance_ids: string[]; ip_hashes: string[] } | undefined;
    if (!locked) return;

    const prevClients = locked.client_instance_ids ?? [];
    const prevIps = locked.ip_hashes ?? [];
    const nextClients = prevClients.includes(cleanClientId) ? prevClients : [...prevClients, cleanClientId].slice(-10);
    const nextIps = prevIps.includes(input.ipHash) ? prevIps : [...prevIps, input.ipHash].slice(-10);
    // Count distinct browser instances (not campus Wi-Fi/hotspot IP changes) to avoid false positives.
    const deviceCount = Math.max(nextClients.length, 1);

    if (input.events.length === 0 && nextClients.length === prevClients.length && nextIps.length === prevIps.length) {
      await tx.update(ideContestParticipants).set({ lastSeenAt: now }).where(eq(ideContestParticipants.id, locked.id));
      return;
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
          userId: input.userId,
          type: ev.type,
          severity,
          points,
          meta: sanitizedMeta,
          createdAt: clampedAt,
        };
      });
      await tx.insert(ideContestEvents).values(toInsert);
    }

    // Bounded scan of most recent 500 events for this participant to recompute score.
    const recentEvents = await tx
      .select({ type: ideContestEvents.type, meta: ideContestEvents.meta, createdAt: ideContestEvents.createdAt })
      .from(ideContestEvents)
      .where(eq(ideContestEvents.participantId, locked.id))
      .orderBy(desc(ideContestEvents.createdAt))
      .limit(500);

    const summary = evaluateParticipantAudit(
      recentEvents.map((e) => ({ type: e.type as IdeContestEventType, meta: e.meta ?? {}, at: e.createdAt.toISOString() })),
      { deviceCount },
    );

    await tx
      .update(ideContestParticipants)
      .set({
        clientInstanceIds: nextClients,
        ipHashes: nextIps,
        deviceCount,
        lastSeenAt: now,
        suspicionScore: summary.score,
        verdict: summary.verdict,
        summary,
      })
      .where(eq(ideContestParticipants.id, locked.id));
  });

  return { ok: true as const, active: true, endsAt: cachedSession.endsAt };
}

// ---------------------------------------------------------------------------
// Manager dashboard queries: scoped by role, consistent desc timelines,
// bounded event payloads.
// ---------------------------------------------------------------------------

export async function listContestSessions(viewer: Pick<User, "id" | "isAdmin" | "isCommittee">) {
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
  joinedAt: string;
  lastSeenAt: string;
  score: number;
  verdict: IdeContestVerdict;
  summary: ParticipantAuditSummary;
  reviewStatus: "pending" | "cleared" | "confirmed";
  reviewNote: string | null;
  events: ScoredEvent[];
};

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
      }));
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
        missingUsers: [] as { id: string; handle: string | null; name: string; email: string }[],
      };
    }
  }

  const pRows = await db
    .select({
      participant: ideContestParticipants,
      user: { id: users.id, name: users.name, email: users.email, cfHandle: users.cfHandle },
    })
    .from(ideContestParticipants)
    .innerJoin(users, eq(users.id, ideContestParticipants.userId))
    .where(eq(ideContestParticipants.sessionId, sessionId))
    .orderBy(desc(ideContestParticipants.suspicionScore), asc(ideContestParticipants.joinedAt));

  const eRows = await db
    .select()
    .from(ideContestEvents)
    .where(eq(ideContestEvents.sessionId, sessionId))
    .orderBy(desc(ideContestEvents.createdAt))
    .limit(5000);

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

  const participants: AuditDetailParticipant[] = pRows.map(({ participant, user }) => {
    const evs = eventsByP.get(participant.id) ?? [];
    const summary =
      participant.summary ??
      evaluateParticipantAudit(
        evs.map((e) => ({ type: e.type, meta: e.meta, at: e.at })),
        { deviceCount: participant.deviceCount },
      );
    return {
      id: participant.id,
      userId: user.id,
      handle: user.cfHandle,
      name: user.name,
      email: user.email,
      deviceCount: participant.deviceCount,
      joinedAt: participant.joinedAt.toISOString(),
      lastSeenAt: participant.lastSeenAt.toISOString(),
      score: participant.suspicionScore,
      verdict: participant.verdict,
      summary,
      reviewStatus: participant.reviewStatus,
      reviewNote: participant.reviewNote,
      events: evs,
    };
  });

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
  }

  return {
    session: normalizedSession,
    archived: false as const,
    archiveMeta: null,
    participants,
    missingUsers,
  };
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
    .where(and(eq(ideContestParticipants.sessionId, input.sessionId), eq(ideContestParticipants.userId, input.userId)));
}

/** Options for the "Start Contest Mode" form: real members (excluding test accounts), tracks, and open Mini Divs. */
export async function contestFormOptions(viewer: Pick<User, "id" | "isAdmin" | "isCommittee">) {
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
