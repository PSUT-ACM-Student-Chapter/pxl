import "server-only";
import { and, desc, eq, gt, inArray, isNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { cookies } from "next/headers";
import { after } from "next/server";
import {
  allowlist,
  db,
  icpcContests,
  icpcJudgeRequests,
  icpcStaff,
  icpcTeamMembers,
  icpcTeams,
  kv,
  userRoles,
  users,
} from "@/db";
import { STUDENT_DOMAIN } from "./auth";
import { batchFromStudentEmail } from "./batch";
import { extractStudentIdFromEmail } from "./form-schema";
import { getIcpcRolePolicy, invalidateIcpcCache } from "./icpc";
import { shouldUseSecureCookies } from "./lan-profile";
import { logIcpcAudit } from "./icpc-control-plane";
import { closeIcpcJudgeStreams, publishIcpcJudgeEvent } from "./icpc-judge-events";
import {
  classifyGoogleJudgeAdmissibility,
  computeJudgeAccessExpiry,
  generateClientToken,
  generatePairingCode,
  hashClientToken,
  JUDGE_INTENT_TTL_SEC,
  JUDGE_REQ_TTL_SEC,
  JUDGE_ROOM_CODE_LEN,
  judgeInviteKvKey,
  mintJudgeGoogleIntentCookieValue,
  mintJudgeRequestCookieValue,
  mintJudgeSeatSessionCookieValue,
  normalizeRoomCode,
  parseJudgeInviteConfig,
  verifyClientTokenHash,
  verifyJudgeGoogleIntentCookieValue,
  verifyJudgeRequestCookieValue,
  verifyJudgeRoomCode,
  verifyJudgeSeatSessionCookieValue,
  type IcpcJudgeInviteConfig,
  type JudgeGoogleIntent,
  type JudgeRequestCookiePayload,
  type JudgeRequestItem,
  type JudgeSeatSessionPayload,
} from "./icpc-judge-invite-core";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort } from "./judge-access";
import { getKv } from "./kv";
import { notifyMany } from "./notify";
import { bootstrapAdminEmails, getPolicySnapshot } from "./policy";

export * from "./icpc-judge-invite-core";

export const ICPC_JUDGE_INTENT_COOKIE = "pxl_icpc_judge_intent";
export const ICPC_JUDGE_REQ_COOKIE = "pxl_icpc_judge_req";
export const ICPC_JUDGE_SEAT_COOKIE = "pxl_icpc_judge_seat";

const UUID_SIMPLE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Look up an active non-archived contest matching a 6-char Judge Room Code (for `/j`). */
export async function findActiveContestByJudgeRoomCode(rawRoomCode: string): Promise<{
  contest: {
    id: string;
    slug: string;
    shortCode: string;
    title: string;
    status: string;
    endsAt: Date;
  };
  config: IcpcJudgeInviteConfig;
} | null> {
  const normalized = normalizeRoomCode(rawRoomCode);
  if (normalized.length !== JUDGE_ROOM_CODE_LEN) return null;

  const kvRows = await db
    .select({ key: kv.key, value: kv.value })
    .from(kv)
    .where(like(kv.key, "icpc:judge-invite:%"));

  const nowMs = Date.now();
  let matchedContestId: string | null = null;
  let matchedConfig: IcpcJudgeInviteConfig | null = null;

  for (const row of kvRows) {
    const cfg = parseJudgeInviteConfig(row.value);
    if (!cfg || !verifyJudgeRoomCode(cfg, normalized, nowMs)) continue;
    const contestId = row.key.slice("icpc:judge-invite:".length);
    if (UUID_SIMPLE_RE.test(contestId)) {
      matchedContestId = contestId;
      matchedConfig = cfg;
      break;
    }
  }

  if (!matchedContestId || !matchedConfig) return null;

  const [contest] = await db
    .select({
      id: icpcContests.id,
      slug: icpcContests.slug,
      shortCode: icpcContests.shortCode,
      title: icpcContests.title,
      status: icpcContests.status,
      endsAt: icpcContests.endsAt,
    })
    .from(icpcContests)
    .where(and(eq(icpcContests.id, matchedContestId), ne(icpcContests.status, "archived")))
    .limit(1);

  if (!contest) return null;
  return { contest, config: matchedConfig };
}

export async function setJudgeGoogleIntentCookie(input: { contestId: string; slug: string; code: string }) {
  const store = await cookies();
  store.set(ICPC_JUDGE_INTENT_COOKIE, mintJudgeGoogleIntentCookieValue(input), {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/auth",
    maxAge: JUDGE_INTENT_TTL_SEC,
  });
}

export async function consumeJudgeGoogleIntentCookie(): Promise<JudgeGoogleIntent | null> {
  const store = await cookies();
  const raw = store.get(ICPC_JUDGE_INTENT_COOKIE)?.value;
  if (raw) {
    store.delete({ name: ICPC_JUDGE_INTENT_COOKIE, path: "/auth" });
  }
  return verifyJudgeGoogleIntentCookieValue(raw);
}

export async function setJudgeRequestCookie(input: {
  contestId: string;
  requestId: string;
  token: string;
}) {
  const store = await cookies();
  store.set(ICPC_JUDGE_REQ_COOKIE, mintJudgeRequestCookieValue(input), {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: JUDGE_REQ_TTL_SEC,
  });
}

export async function getJudgeRequestCookie(): Promise<JudgeRequestCookiePayload | null> {
  const store = await cookies();
  return verifyJudgeRequestCookieValue(store.get(ICPC_JUDGE_REQ_COOKIE)?.value);
}

export async function clearJudgeRequestCookie() {
  const store = await cookies();
  store.delete(ICPC_JUDGE_REQ_COOKIE);
}

export async function setJudgeSeatSessionCookie(input: {
  contestId: string;
  requestId: string;
  token: string;
  expiresAt: Date;
}) {
  const { value, maxAgeSec } = mintJudgeSeatSessionCookieValue(input);
  const store = await cookies();
  store.set(ICPC_JUDGE_SEAT_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: maxAgeSec,
  });
}

export async function getJudgeSeatSessionCookie(): Promise<JudgeSeatSessionPayload | null> {
  const store = await cookies();
  return verifyJudgeSeatSessionCookieValue(store.get(ICPC_JUDGE_SEAT_COOKIE)?.value);
}

export async function clearJudgeSeatSessionCookie() {
  const store = await cookies();
  store.delete(ICPC_JUDGE_SEAT_COOKIE);
}

// ---------------------------------------------------------------------------
// Active Lab Seat Verification Cache (5s bounded TTL, cleared on revoke)
// ---------------------------------------------------------------------------

export type ActiveLabJudgeSeat = {
  id: string;
  contestId: string;
  displayName: string;
  expiresAt: Date;
};

const SEAT_CACHE_TTL_MS = 5_000;
const SEAT_CACHE_MAX = 256;
const globalForSeatCache = globalThis as typeof globalThis & {
  __pxlIcpcJudgeSeatCache?: Map<string, { exp: number; seat: ActiveLabJudgeSeat | null }>;
};
const seatCache = (globalForSeatCache.__pxlIcpcJudgeSeatCache ??= new Map<
  string,
  { exp: number; seat: ActiveLabJudgeSeat | null }
>());

export function clearJudgeSeatCache() {
  seatCache.clear();
}

export async function getActiveIcpcJudgeSeat(contestId: string): Promise<ActiveLabJudgeSeat | null> {
  const cookie = await getJudgeSeatSessionCookie();
  if (!cookie || cookie.contestId !== contestId) return null;

  const nowMs = Date.now();
  const cacheKey = `${contestId}:${cookie.requestId}:${hashClientToken(cookie.token)}`;
  const cached = seatCache.get(cacheKey);
  if (cached && cached.exp > nowMs) return cached.seat;

  const [row] = await db
    .select({
      id: icpcJudgeRequests.id,
      contestId: icpcJudgeRequests.contestId,
      mode: icpcJudgeRequests.mode,
      status: icpcJudgeRequests.status,
      displayName: icpcJudgeRequests.displayName,
      clientTokenHash: icpcJudgeRequests.clientTokenHash,
      expiresAt: icpcJudgeRequests.expiresAt,
      contestStatus: icpcContests.status,
    })
    .from(icpcJudgeRequests)
    .innerJoin(icpcContests, eq(icpcJudgeRequests.contestId, icpcContests.id))
    .where(and(eq(icpcJudgeRequests.id, cookie.requestId), eq(icpcJudgeRequests.contestId, contestId)))
    .limit(1);

  let seat: ActiveLabJudgeSeat | null = null;
  if (
    row &&
    row.mode === "lab_pass" &&
    row.status === "approved" &&
    row.contestStatus !== "archived" &&
    row.expiresAt.getTime() > nowMs &&
    verifyClientTokenHash(cookie.token, row.clientTokenHash)
  ) {
    seat = {
      id: row.id,
      contestId: row.contestId,
      displayName: row.displayName,
      expiresAt: row.expiresAt,
    };
  }

  if (seatCache.size >= SEAT_CACHE_MAX) {
    const oldest = seatCache.keys().next().value;
    if (oldest !== undefined) seatCache.delete(oldest);
  }
  seatCache.set(cacheKey, { exp: nowMs + SEAT_CACHE_TTL_MS, seat });
  return seat;
}

// ---------------------------------------------------------------------------
// Queries & State Transitions (List, Create, Approve, Deny, Revoke)
// ---------------------------------------------------------------------------

function serializeJudgeRequest(row: typeof icpcJudgeRequests.$inferSelect): JudgeRequestItem {
  return {
    id: row.id,
    contestId: row.contestId,
    mode: row.mode,
    status: row.status,
    displayName: row.displayName,
    email: row.email,
    userId: row.userId,
    isExternalGuest: row.isExternalGuest,
    grantDomjudge: row.grantDomjudge,
    pairingCode: row.pairingCode,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    decidedByName: row.decidedByName,
  };
}

export async function listContestJudgeRequests(contestId: string): Promise<{
  pending: JudgeRequestItem[];
  activeLabPasses: JudgeRequestItem[];
  activeDomjudgeGrants: JudgeRequestItem[];
}> {
  const now = new Date();
  const rows = await db
    .select()
    .from(icpcJudgeRequests)
    .where(
      and(
        eq(icpcJudgeRequests.contestId, contestId),
        inArray(icpcJudgeRequests.status, ["pending", "approved"]),
        gt(icpcJudgeRequests.expiresAt, now),
      ),
    )
    .orderBy(desc(icpcJudgeRequests.createdAt))
    .limit(200);

  const pending: JudgeRequestItem[] = [];
  const activeLabPasses: JudgeRequestItem[] = [];
  const activeDomjudgeGrants: JudgeRequestItem[] = [];

  for (const row of rows) {
    const item = serializeJudgeRequest(row);
    if (row.status === "pending") {
      pending.push(item);
    } else if (row.status === "approved") {
      if (row.mode === "lab_pass") activeLabPasses.push(item);
      if (row.mode === "google" && row.grantDomjudge) activeDomjudgeGrants.push(item);
    }
  }

  return { pending, activeLabPasses, activeDomjudgeGrants };
}

export async function listPendingJudgeRequests(contestId: string): Promise<JudgeRequestItem[]> {
  const now = new Date();
  const rows = await db
    .select()
    .from(icpcJudgeRequests)
    .where(
      and(
        eq(icpcJudgeRequests.contestId, contestId),
        eq(icpcJudgeRequests.status, "pending"),
        gt(icpcJudgeRequests.expiresAt, now),
      ),
    )
    .orderBy(desc(icpcJudgeRequests.createdAt))
    .limit(50);
  return rows.map(serializeJudgeRequest);
}

export async function createPendingJudgeRequest(input: {
  contest: { id: string; slug: string; title: string; endsAt: Date };
  mode: "google" | "lab_pass";
  displayName: string;
  email: string | null;
  userId: string | null;
  isExternalGuest: boolean;
  grantDomjudge: boolean;
  allowJudgeApprovals: boolean;
}): Promise<{ request: JudgeRequestItem; clientToken: string }> {
  const nowMs = Date.now();
  const cleanName = input.displayName.trim().slice(0, 80) || (input.email ?? "Judge");
  const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;
  const expiresAt = computeJudgeAccessExpiry(input.contest.endsAt, nowMs);
  const clientToken = generateClientToken();
  const clientTokenHash = hashClientToken(clientToken);
  const pairingCode = generatePairingCode();

  // For Google sign-ins, replace any existing pending request for the same email so retries don't spam duplicates.
  if (input.mode === "google" && cleanEmail) {
    await db
      .update(icpcJudgeRequests)
      .set({ status: "revoked", revokedAt: new Date(nowMs) })
      .where(
        and(
          eq(icpcJudgeRequests.contestId, input.contest.id),
          eq(icpcJudgeRequests.mode, "google"),
          eq(icpcJudgeRequests.email, cleanEmail),
          eq(icpcJudgeRequests.status, "pending"),
        ),
      );
  }

  const [inserted] = await db
    .insert(icpcJudgeRequests)
    .values({
      contestId: input.contest.id,
      mode: input.mode,
      status: "pending",
      displayName: cleanName,
      email: cleanEmail,
      userId: input.userId,
      isExternalGuest: input.mode === "google" ? input.isExternalGuest : false,
      grantDomjudge: input.mode === "google" ? input.grantDomjudge : false,
      pairingCode,
      clientTokenHash,
      expiresAt,
    })
    .returning();

  const item = serializeJudgeRequest(inserted);
  publishIcpcJudgeEvent({
    type: "judge_request",
    contestId: input.contest.id,
  });
  after(() =>
    notifyJudgeRequestApprovers(input.contest, item, input.allowJudgeApprovals).catch((err) =>
      console.error("[icpc] notifyJudgeRequestApprovers failed:", err),
    ),
  );

  return { request: item, clientToken };
}

/**
 * Shared server-side admissibility check for Google Judge Onboarding (used identically by
 * `/auth/google/callback` and `POST /api/icpc/[slug]/judge-request`).
 */
export async function resolveGoogleJudgeAdmissibility(input: {
  email: string;
  isAdminUser: boolean;
  allowExternalGuests: boolean;
}): Promise<ReturnType<typeof classifyGoogleJudgeAdmissibility>> {
  const cleanEmail = input.email.trim().toLowerCase();
  const { isAllowlistOnlyEnabled } = await import("./runtime-settings");
  const allowlistOnly = await isAllowlistOnlyEnabled();
  const isBootstrapAdmin = bootstrapAdminEmails().includes(cleanEmail);
  const isOpenStudent = cleanEmail.endsWith(`@${STUDENT_DOMAIN}`) && !allowlistOnly;

  const [allowRow] =
    isOpenStudent || isBootstrapAdmin || input.isAdminUser
      ? []
      : await db
          .select({ expiresAt: allowlist.expiresAt })
          .from(allowlist)
          .where(eq(allowlist.email, cleanEmail))
          .limit(1);
  const hasValidAllowlist = Boolean(allowRow && (!allowRow.expiresAt || allowRow.expiresAt > new Date()));

  return classifyGoogleJudgeAdmissibility({
    email: cleanEmail,
    studentDomain: STUDENT_DOMAIN,
    allowlistOnly,
    isBootstrapAdmin,
    isAdminUser: input.isAdminUser,
    hasValidAllowlist,
    allowExternalGuests: input.allowExternalGuests,
  });
}

/**
 * Single-query batch check returning the subset of candidate `userId`s that are registered
 * on any competing team in `contestId` (matches by userId, lower(email), or studentId).
 */
export async function findCompetingContestantUserIdsInContest(
  contestId: string,
  candidates: Array<{ userId: string; email: string; studentId?: string | null }>,
): Promise<Set<string>> {
  const competing = new Set<string>();
  if (candidates.length === 0) return competing;

  const userIds = new Set<string>();
  const emails = new Set<string>();
  const studentIds = new Set<string>();

  for (const c of candidates) {
    userIds.add(c.userId);
    const cleanEmail = c.email.trim().toLowerCase();
    if (cleanEmail) {
      emails.add(cleanEmail);
      const extracted = extractStudentIdFromEmail(cleanEmail);
      if (extracted) studentIds.add(extracted);
    }
    const sid = c.studentId?.trim();
    if (sid) studentIds.add(sid);
  }

  const predicates: SQL[] = [];
  if (userIds.size > 0) predicates.push(inArray(icpcTeamMembers.userId, [...userIds]));
  if (emails.size > 0) predicates.push(inArray(sql`lower(${icpcTeamMembers.email})`, [...emails]));
  if (studentIds.size > 0) predicates.push(inArray(icpcTeamMembers.studentId, [...studentIds]));
  if (predicates.length === 0) return competing;

  const teamMemberRows = await db
    .select({
      userId: icpcTeamMembers.userId,
      email: icpcTeamMembers.email,
      studentId: icpcTeamMembers.studentId,
    })
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contestId), or(...predicates)));

  const competingUserIds = new Set(teamMemberRows.map((r) => r.userId).filter((v): v is string => Boolean(v)));
  const competingEmails = new Set(
    teamMemberRows.map((r) => r.email?.trim().toLowerCase()).filter((v): v is string => Boolean(v)),
  );
  const competingStudentIds = new Set(
    teamMemberRows.map((r) => r.studentId?.trim()).filter((v): v is string => Boolean(v)),
  );

  for (const c of candidates) {
    const cleanEmail = c.email.trim().toLowerCase();
    const extracted = extractStudentIdFromEmail(cleanEmail);
    const sid = c.studentId?.trim() || null;
    if (
      competingUserIds.has(c.userId) ||
      (cleanEmail && competingEmails.has(cleanEmail)) ||
      (sid && competingStudentIds.has(sid)) ||
      (extracted && competingStudentIds.has(extracted))
    ) {
      competing.add(c.userId);
    }
  }
  return competing;
}

async function notifyJudgeRequestApprovers(
  contest: { id: string; slug: string; title: string },
  req: JudgeRequestItem,
  allowJudgeApprovals: boolean,
): Promise<void> {
  const [staffRows, snapshot, rolePolicy] = await Promise.all([
    db
      .select({ userId: icpcStaff.userId, role: icpcStaff.role })
      .from(icpcStaff)
      .where(eq(icpcStaff.contestId, contest.id)),
    getPolicySnapshot(),
    getIcpcRolePolicy(contest.id),
  ]);

  const judgesCanApprove =
    allowJudgeApprovals || rolePolicy.roleCapabilities.judge.includes("icpc.judge.delegate");

  const managerIds = new Set<string>();
  const judgeIds = new Set<string>();
  for (const s of staffRows) {
    if (s.role === "admin") managerIds.add(s.userId);
    if (judgesCanApprove && s.role === "judge") judgeIds.add(s.userId);
  }

  // Only query qualifying global admins/managers/delegators in SQL (never scan all users).
  const qualifyingSlugs = snapshot.roles
    .filter(
      (r) =>
        r.isSuper ||
        r.capabilities.includes("*") ||
        r.capabilities.includes("icpc.manage") ||
        r.capabilities.includes("icpc.judge.delegate"),
    )
    .map((r) => r.slug);
  const bootstrap = bootstrapAdminEmails();

  const roleMatches =
    qualifyingSlugs.length > 0
      ? await db.select({ userId: userRoles.userId }).from(userRoles).where(inArray(userRoles.roleSlug, qualifyingSlugs))
      : [];
  const roleUserIds = [...new Set(roleMatches.map((r) => r.userId))];

  const userConds: SQL[] = [eq(users.isAdmin, true)];
  if (roleUserIds.length > 0) userConds.push(inArray(users.id, roleUserIds));
  if (bootstrap.length > 0) userConds.push(inArray(users.email, bootstrap));

  const globalApprovers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.banned, false), isNull(users.testExpiresAt), or(...userConds)));

  for (const u of globalApprovers) managerIds.add(u.id);
  const judgeOnlyIds = [...judgeIds].filter((id) => !managerIds.has(id));
  if (managerIds.size === 0 && judgeOnlyIds.length === 0) return;

  const modeLabel =
    req.mode === "lab_pass"
      ? `Lab PC Pass · Code ${req.pairingCode}`
      : req.isExternalGuest
        ? `External Guest (${req.email}) · Code ${req.pairingCode}`
        : `${req.email} · Code ${req.pairingCode}`;

  const basePayload = {
    category: "admin_ops" as const,
    title: `⚖️ Judge Approval Needed: ${req.displayName}`,
    body: `${modeLabel} requested judge access to ${contest.title}.`,
    onlyChannels: ["in_app" as const],
    critical: true,
    skipRateLimit: true,
    pushTag: `icpc-judge-req-${contest.slug}`,
  };

  await Promise.all([
    managerIds.size > 0
      ? notifyMany([...managerIds], {
          ...basePayload,
          url: `/icpc/${encodeURIComponent(contest.slug)}/admin?tab=roles`,
        })
      : Promise.resolve(),
    judgeOnlyIds.length > 0
      ? notifyMany(judgeOnlyIds, {
          ...basePayload,
          url: `/icpc/${encodeURIComponent(contest.slug)}/judge`,
        })
      : Promise.resolve(),
  ]);
}

export async function approveJudgeRequest(input: {
  contest: { id: string; slug: string; title: string; endsAt: Date };
  requestId: string;
  approver: { id: string; name: string; canGrantDomjudge: boolean };
  grantDomjudgeOverride?: boolean;
}): Promise<{ ok: true; request: JudgeRequestItem } | { ok: false; error: string }> {
  const now = new Date();

  const txResult = await db.transaction(async (tx) => {
    const [contestRow] = await tx
      .select({ status: icpcContests.status, title: icpcContests.title })
      .from(icpcContests)
      .where(eq(icpcContests.id, input.contest.id))
      .limit(1);
    if (!contestRow || contestRow.status === "archived") {
      return { ok: false as const, error: "Cannot approve judge requests on an archived contest." };
    }

    // Lock the request row first so concurrent approve/deny cannot race or leak allowlist/user mutations.
    const [req] = await tx
      .select()
      .from(icpcJudgeRequests)
      .where(and(eq(icpcJudgeRequests.id, input.requestId), eq(icpcJudgeRequests.contestId, input.contest.id)))
      .for("update")
      .limit(1);

    if (!req) return { ok: false as const, error: "Judge request not found." };
    if (req.status !== "pending") {
      return { ok: false as const, error: `Request was already ${req.status}.` };
    }
    if (req.expiresAt <= now) {
      return { ok: false as const, error: "This judge request has expired." };
    }

    const desiredDomjudge =
      req.mode === "google" &&
      input.approver.canGrantDomjudge &&
      (typeof input.grantDomjudgeOverride === "boolean" ? input.grantDomjudgeOverride : req.grantDomjudge);

    let resolvedUserId: string | null = req.userId;

    if (req.mode === "google") {
      if (!req.email) return { ok: false as const, error: "Missing verified Google email on request." };
      const email = req.email.trim().toLowerCase();
      const extractedStudentId = extractStudentIdFromEmail(email);

      const [existingUser] = await tx
        .select({
          id: users.id,
          banned: users.banned,
          testExpiresAt: users.testExpiresAt,
          studentId: users.studentId,
        })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existingUser?.banned) {
        return { ok: false as const, error: `Cannot approve ${email}: account is suspended.` };
      }
      if (existingUser?.testExpiresAt !== null && existingUser?.testExpiresAt !== undefined) {
        return { ok: false as const, error: "Cannot approve an ephemeral test account as contest judge." };
      }

      // Re-check competing contestant status inside the approval transaction.
      const contestantPredicates = [
        ...(existingUser ? [eq(icpcTeamMembers.userId, existingUser.id)] : []),
        sql`lower(${icpcTeamMembers.email}) = ${email}`,
        ...(extractedStudentId ? [eq(icpcTeamMembers.studentId, extractedStudentId)] : []),
        ...(existingUser?.studentId ? [eq(icpcTeamMembers.studentId, existingUser.studentId)] : []),
      ];
      const [competing] = await tx
        .select({ id: icpcTeamMembers.id })
        .from(icpcTeamMembers)
        .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
        .where(and(eq(icpcTeams.contestId, input.contest.id), or(...contestantPredicates)))
        .limit(1);
      if (competing) {
        return {
          ok: false as const,
          error: `${email} is registered on a competing team in this contest and cannot be approved via self-onboarding.`,
        };
      }

      const isStudent = email.endsWith(`@${STUDENT_DOMAIN}`);
      const { isAllowlistOnlyEnabled } = await import("./runtime-settings");
      const openStudent = isStudent && !(await isAllowlistOnlyEnabled());

      // Time-box allowlist entry atomically inside the approval transaction (never shortening an existing entry).
      let existingAllowKind: string | null = null;
      if (!openStudent) {
        const [existingAllow] = await tx.select().from(allowlist).where(eq(allowlist.email, email)).limit(1);
        existingAllowKind = existingAllow?.kind ?? null;
        const note = `ICPC Judge · ${contestRow.title}`;
        if (!existingAllow) {
          await tx
            .insert(allowlist)
            .values({
              email,
              kind: isStudent ? "student" : "trainer",
              note,
              expiresAt: req.expiresAt,
              addedBy: input.approver.id,
            })
            .onConflictDoNothing();
        } else if (existingAllow.expiresAt && existingAllow.expiresAt < req.expiresAt) {
          await tx.update(allowlist).set({ expiresAt: req.expiresAt }).where(eq(allowlist.email, email));
        }
      }

      if (existingUser) {
        resolvedUserId = existingUser.id;
      } else {
        const [createdUser] = await tx
          .insert(users)
          .values({
            email,
            name: req.displayName.trim().slice(0, 80) || email,
            kind: isStudent ? "student" : (existingAllowKind ?? "trainer"),
            batch: batchFromStudentEmail(email),
            studentId: extractedStudentId,
          })
          .onConflictDoNothing()
          .returning({ id: users.id });
        if (createdUser) {
          resolvedUserId = createdUser.id;
        } else {
          const [fallback] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
          if (!fallback) return { ok: false as const, error: `Could not create Arena account for ${email}.` };
          resolvedUserId = fallback.id;
        }
      }

      await tx
        .insert(icpcStaff)
        .values({
          contestId: input.contest.id,
          userId: resolvedUserId,
          role: "judge",
          assignedBy: input.approver.id,
        })
        .onConflictDoNothing();
    }

    const [updated] = await tx
      .update(icpcJudgeRequests)
      .set({
        status: "approved",
        userId: resolvedUserId,
        grantDomjudge: desiredDomjudge,
        decidedAt: now,
        decidedBy: input.approver.id,
        decidedByName: input.approver.name,
      })
      .where(
        and(
          eq(icpcJudgeRequests.id, req.id),
          eq(icpcJudgeRequests.contestId, input.contest.id),
          eq(icpcJudgeRequests.status, "pending"),
        ),
      )
      .returning();

    if (!updated) {
      return { ok: false as const, error: "This request was already handled by another organizer." };
    }

    await logIcpcAudit(tx, {
      contestId: input.contest.id,
      actorUserId: input.approver.id,
      actorName: input.approver.name,
      action: "judge_request_approve",
      targetType: "staff",
      targetId: resolvedUserId ?? updated.id,
      summary:
        updated.mode === "lab_pass"
          ? `Approved Lab PC Temporary Judge Pass for ${updated.displayName} (code ${updated.pairingCode}).`
          : `Approved Judge access for ${updated.displayName} (${updated.email})${desiredDomjudge ? " + DOMjudge" : ""}.`,
      details: {
        requestId: updated.id,
        mode: updated.mode,
        email: updated.email,
        isExternalGuest: updated.isExternalGuest,
        grantDomjudge: desiredDomjudge,
        pairingCode: updated.pairingCode,
      },
    });

    return { ok: true as const, updated, desiredDomjudge };
  });

  if (!txResult.ok) return txResult;

  if (txResult.updated.mode === "google") {
    invalidateIcpcCache();
  }
  clearJudgeSeatCache();
  if (txResult.desiredDomjudge) {
    clearJudgeAuthCache();
    after(() => syncJudgeAccessBestEffort());
  }
  publishIcpcJudgeEvent({ type: "judge_request", contestId: input.contest.id });

  return { ok: true, request: serializeJudgeRequest(txResult.updated) };
}

export async function denyJudgeRequest(input: {
  contest: { id: string; slug: string };
  requestId: string;
  approver: { id: string; name: string };
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date();
  const [updated] = await db
    .update(icpcJudgeRequests)
    .set({
      status: "denied",
      decidedAt: now,
      decidedBy: input.approver.id,
      decidedByName: input.approver.name,
    })
    .where(
      and(
        eq(icpcJudgeRequests.id, input.requestId),
        eq(icpcJudgeRequests.contestId, input.contest.id),
        eq(icpcJudgeRequests.status, "pending"),
      ),
    )
    .returning();

  if (!updated) {
    return { ok: false, error: "Request not found or already decided." };
  }

  await logIcpcAudit(db, {
    contestId: input.contest.id,
    actorUserId: input.approver.id,
    actorName: input.approver.name,
    action: "judge_request_deny",
    targetType: "staff",
    targetId: updated.id,
    summary: `Denied ${updated.mode === "lab_pass" ? "Lab PC Pass" : "Judge"} request from ${updated.displayName}${updated.email ? ` (${updated.email})` : ""}.`,
    details: {
      requestId: updated.id,
      mode: updated.mode,
      email: updated.email,
      pairingCode: updated.pairingCode,
    },
  });

  publishIcpcJudgeEvent({ type: "judge_request", contestId: input.contest.id });
  return { ok: true };
}

export async function revokeJudgeRequestGrant(input: {
  contest: { id: string; slug: string };
  requestId: string;
  actor: { id: string; name: string };
  allowDomjudgeRevoke?: boolean;
}): Promise<{ ok: true; hadDomjudge: boolean; mode: "google" | "lab_pass" } | { ok: false; error: string }> {
  const now = new Date();
  const wherePredicates: SQL[] = [
    eq(icpcJudgeRequests.id, input.requestId),
    eq(icpcJudgeRequests.contestId, input.contest.id),
    eq(icpcJudgeRequests.status, "approved"),
  ];
  if (input.allowDomjudgeRevoke === false) {
    wherePredicates.push(eq(icpcJudgeRequests.mode, "lab_pass"));
  }
  const [updated] = await db
    .update(icpcJudgeRequests)
    .set({
      status: "revoked",
      revokedAt: now,
    })
    .where(and(...wherePredicates))
    .returning();

  if (!updated) {
    return {
      ok: false,
      error:
        input.allowDomjudgeRevoke === false
          ? "Active Lab PC pass not found (or DOMjudge grant revocation requires judge.access permission)."
          : "Active pass or grant not found.",
    };
  }

  await logIcpcAudit(db, {
    contestId: input.contest.id,
    actorUserId: input.actor.id,
    actorName: input.actor.name,
    action: "judge_pass_revoke",
    targetType: "staff",
    targetId: updated.userId ?? updated.id,
    summary:
      updated.mode === "lab_pass"
        ? `Revoked Lab PC Judge Pass for ${updated.displayName}.`
        : `Revoked contest DOMjudge grant for ${updated.displayName} (${updated.email}).`,
    details: {
      requestId: updated.id,
      mode: updated.mode,
      email: updated.email,
      hadDomjudge: updated.grantDomjudge,
    },
  });

  clearJudgeSeatCache();
  if (updated.mode === "lab_pass") {
    closeIcpcJudgeStreams(input.contest.id, (actorId) => actorId === `seat:${updated.id}`);
  }
  if (updated.grantDomjudge) {
    clearJudgeAuthCache();
    after(() => syncJudgeAccessBestEffort());
  }
  publishIcpcJudgeEvent({ type: "judge_request", contestId: input.contest.id });

  return { ok: true, hadDomjudge: updated.grantDomjudge, mode: updated.mode };
}

export async function revokeAllLabJudgePasses(input: {
  contest: { id: string; slug: string };
  actor: { id: string; name: string };
}): Promise<number> {
  const now = new Date();
  const rows = await db
    .update(icpcJudgeRequests)
    .set({ status: "revoked", revokedAt: now })
    .where(
      and(
        eq(icpcJudgeRequests.contestId, input.contest.id),
        eq(icpcJudgeRequests.mode, "lab_pass"),
        eq(icpcJudgeRequests.status, "approved"),
      ),
    )
    .returning({ id: icpcJudgeRequests.id });

  if (rows.length > 0) {
    clearJudgeSeatCache();
    closeIcpcJudgeStreams(input.contest.id, (actorId) => Boolean(actorId?.startsWith("seat:")));
    await logIcpcAudit(db, {
      contestId: input.contest.id,
      actorUserId: input.actor.id,
      actorName: input.actor.name,
      action: "judge_pass_revoke",
      targetType: "contest",
      targetId: input.contest.id,
      summary: `Revoked all ${rows.length} active Lab PC Judge Pass${rows.length === 1 ? "" : "es"}.`,
      details: { revokedCount: rows.length },
    });
    publishIcpcJudgeEvent({ type: "judge_request", contestId: input.contest.id });
  }
  return rows.length;
}

/** Revoke any active contest-scoped DOMjudge grants for `userId` on `contestId` (called when removing judge staff). */
export async function revokeUserContestDomjudgeGrants(contestId: string, userId: string): Promise<boolean> {
  const rows = await db
    .update(icpcJudgeRequests)
    .set({ status: "revoked", revokedAt: new Date() })
    .where(
      and(
        eq(icpcJudgeRequests.contestId, contestId),
        eq(icpcJudgeRequests.userId, userId),
        eq(icpcJudgeRequests.status, "approved"),
        eq(icpcJudgeRequests.grantDomjudge, true),
      ),
    )
    .returning({ id: icpcJudgeRequests.id });

  if (rows.length > 0) {
    clearJudgeAuthCache();
    after(() => syncJudgeAccessBestEffort());
    return true;
  }
  return false;
}

export async function getContestJudgeInviteConfig(contestId: string): Promise<IcpcJudgeInviteConfig | null> {
  return parseJudgeInviteConfig(await getKv(judgeInviteKvKey(contestId)));
}

/**
 * True when the given email/userId/studentId matches any registered contestant on a team
 * in `contestId` (exact case-insensitive email match, never wildcard `ilike`).
 */
export async function isCompetingContestantInContest(
  contestId: string,
  identity: { email?: string | null; userId?: string | null; studentId?: string | null },
): Promise<boolean> {
  const email = identity.email?.trim().toLowerCase() || "";
  const extractedStudentId = email ? extractStudentIdFromEmail(email) : null;
  const studentIds = [...new Set([extractedStudentId, identity.studentId?.trim() || null].filter((x): x is string => Boolean(x)))];
  const predicates: SQL[] = [
    ...(identity.userId ? [eq(icpcTeamMembers.userId, identity.userId)] : []),
    ...(email ? [sql`lower(${icpcTeamMembers.email}) = ${email}`] : []),
    ...(studentIds.length > 0 ? [inArray(icpcTeamMembers.studentId, studentIds)] : []),
  ];
  if (predicates.length === 0) return false;

  const [hit] = await db
    .select({ id: icpcTeamMembers.id })
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contestId), or(...predicates)))
    .limit(1);
  return Boolean(hit);
}

