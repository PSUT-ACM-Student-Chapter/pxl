import "server-only";
import { cache } from "react";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { access, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { shouldUseSecureCookies } from "./lan-profile";
import {
  db,
  formEngagements,
  formResponses,
  forms,
  icpcBalloons,
  icpcContests,
  icpcJudgeAuditLog,
  icpcProblems,
  icpcProblemSolutions,
  icpcStaff,
  icpcTeamMembers,
  icpcTeams,
  users,
} from "@/db";
import type { User } from "./auth";
import { bustTag, cached } from "./cache";
import { decrypt, encrypt, hmac, safeEqual } from "./crypto";
import { extractStudentIdFromEmail } from "./form-schema";
import { policyForUser } from "./policy";
import type { ArenaCapability } from "./policy-catalog";
import { normalizePasscodeInput, resolveIcpcContestStatus } from "./icpc-rules";
import {
  icpcRolePolicyKvKey,
  parseIcpcRolePolicy,
  resolveStaffCapabilities,
  type IcpcContestRolePolicy,
  type IcpcPolicyCapability,
} from "./icpc-roles";
import {
  extractAllTestcasesFromCdpZip,
  extractStatementFromZip,
  extractTestcaseByOrdinal,
  type ExtractedTestcasePreview,
} from "./icpc-package";
import { canReuseTestcasePreview, estimateSingleTestcaseBytes } from "./icpc-judge-cache";
import {
  bumpIcpcCacheGen,
  getGlobalByteLruCache,
  getGlobalTtlCache,
  getIcpcConfigGen,
} from "./icpc-runtime-cache";
import { sanitizeIcpcProblemStatement, type IcpcProblemStatement } from "./icpc-statement";
import {
  endContestSessionForTarget,
  enrollIcpcTeamUsersInContestMode,
  ensureIcpcContestModeSession,
} from "./ide-contest";
import { normalizeIdeRestrictions } from "./ide-contest-rules";
import {
  parseRunnerInviteConfig,
  runnerInviteKvKey,
  type IcpcRunnerInviteConfig,
} from "./icpc-runner-invite";
import { UUID_RE } from "./icpc-runner-utils";
import { getKv, setKv } from "./kv";

const scryptAsync = promisify(scryptCb);

export const ICPC_TAG = "icpc";
export const ICPC_TEAM_COOKIE = "pxl_icpc_team";
export { UUID_RE };

/** Cached runner invite config (invalidated immediately by invalidateIcpcCache()). */
export const getCachedRunnerInviteConfig = cached(
  async (contestId: string): Promise<IcpcRunnerInviteConfig | null> =>
    parseRunnerInviteConfig(await getKv(runnerInviteKvKey(contestId))),
  ["icpc-runner-invite"],
  { revalidate: 30, tags: [ICPC_TAG] },
);

const TEAM_COOKIE_TTL_SEC = 12 * 3600;
// Grace window after endsAt so forgetting to click "Ended" never permanently stalls crons or locks students out.
const RUNNING_GRACE_MS = 15 * 60_000;

// ---------------------------------------------------------------------------
// Async Passcode Hashing (scrypt) + Encrypted Passcode for Desk Packet Printing
// ---------------------------------------------------------------------------

export async function hashPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const normalized = normalizePasscodeInput(passcode);
  const key = (await scryptAsync(normalized, salt, 32)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}

export async function verifyPasscode(passcode: string, storedHash: string): Promise<boolean> {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const normalized = normalizePasscodeInput(passcode);
  const actual = (await scryptAsync(normalized, salt, 32)) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function encryptPasscode(passcode: string): string {
  return encrypt(normalizePasscodeInput(passcode));
}

export function decryptPasscode(box: string): string | null {
  try {
    return decrypt(box);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Signed Standalone Team Session Cookie (`pxl_icpc_team`)
// ---------------------------------------------------------------------------

export type IcpcTeamSession = {
  contestId: string;
  teamId: string;
  exp: number;
};

export function mintTeamSessionToken(contestId: string, teamId: string): string {
  const payload: IcpcTeamSession = {
    contestId,
    teamId,
    exp: Math.floor(Date.now() / 1000) + TEAM_COOKIE_TTL_SEC,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${b64}.${hmac(`icpc-team:${b64}`)}`;
}

export function verifyTeamSessionToken(token: string | undefined): IcpcTeamSession | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!safeEqual(sig, hmac(`icpc-team:${b64}`))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as IcpcTeamSession;
    if (!parsed.contestId || !parsed.teamId || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getCurrentIcpcTeamSession(): Promise<IcpcTeamSession | null> {
  const store = await cookies();
  return verifyTeamSessionToken(store.get(ICPC_TEAM_COOKIE)?.value);
}

export async function setIcpcTeamSessionCookie(contestId: string, teamId: string): Promise<void> {
  const store = await cookies();
  store.set(ICPC_TEAM_COOKIE, mintTeamSessionToken(contestId, teamId), {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: TEAM_COOKIE_TTL_SEC,
  });
}

export async function clearIcpcTeamSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(ICPC_TEAM_COOKIE);
}

// ---------------------------------------------------------------------------
// Permissions (Policy Engine + Per-Contest Volunteer Staff)
// ---------------------------------------------------------------------------

const ROLE_POLICY_CACHE_TTL_MS = 5_000;
const rolePolicyCache = getGlobalTtlCache<IcpcContestRolePolicy>("icpc:role-policy", 200);

export const getIcpcRolePolicy = cache(async (contestId: string): Promise<IcpcContestRolePolicy> => {
  const key = `${contestId}:c${getIcpcConfigGen()}`;
  return rolePolicyCache.getOrLoad(key, ROLE_POLICY_CACHE_TTL_MS, async () => {
    const raw = await getKv(icpcRolePolicyKvKey(contestId));
    return parseIcpcRolePolicy(raw);
  });
});

const getUserContestStaffRoles = cache(async (contestId: string, userId: string) => {
  const rows = await db
    .select({ role: icpcStaff.role })
    .from(icpcStaff)
    .where(and(eq(icpcStaff.contestId, contestId), eq(icpcStaff.userId, userId)));
  return rows.map((r) => r.role);
});

export async function saveIcpcRolePolicy(
  contestId: string,
  policy: IcpcContestRolePolicy,
): Promise<IcpcContestRolePolicy> {
  const clean = parseIcpcRolePolicy(JSON.stringify(policy));
  await setKv(icpcRolePolicyKvKey(contestId), JSON.stringify(clean));
  rolePolicyCache.deletePrefix(`${contestId}:`);
  bumpIcpcCacheGen();
  return clean;
}

export async function hasAnyIcpcPermission(
  user:
    | Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee">
    | null
    | undefined,
  capabilities: readonly ArenaCapability[],
  contestId?: string,
): Promise<boolean> {
  if (!user || capabilities.length === 0) return false;
  const policy = await policyForUser(user);
  if (capabilities.some((cap) => policy.can(cap))) return true;
  if (!contestId) return false;

  const staffRoles = await getUserContestStaffRoles(contestId, user.id);
  if (staffRoles.length === 0) return false;

  const rolePolicy = await getIcpcRolePolicy(contestId);
  const granted = resolveStaffCapabilities(staffRoles, rolePolicy);
  return capabilities.some((cap) => granted.has(cap as IcpcPolicyCapability));
}

export async function hasIcpcPermission(
  user: User | null | undefined,
  capability: ArenaCapability,
  contestId?: string,
): Promise<boolean> {
  return hasAnyIcpcPermission(user, [capability], contestId);
}

/**
 * Single-pass balloon & QR permission resolver (avoids redundant policyForUser /
 * icpcStaff / rolePolicy DB queries on high-frequency polling routes).
 */
export async function getIcpcBalloonPermissions(
  user: User | null | undefined,
  contestId: string,
): Promise<{
  canRun: boolean;
  canManageBalloons: boolean;
  canManageContest: boolean;
  canManageQr: boolean;
}> {
  if (!user) {
    return { canRun: false, canManageBalloons: false, canManageContest: false, canManageQr: false };
  }
  const policy = await policyForUser(user);
  let canRun = policy.can("icpc.balloons.run");
  let canManageBalloons = policy.can("icpc.balloons.manage");
  let canManageContest = policy.can("icpc.manage");

  if (!canRun || !canManageBalloons || !canManageContest) {
    const staffRoles = await getUserContestStaffRoles(contestId, user.id);
    if (staffRoles.length > 0) {
      const rolePolicy = await getIcpcRolePolicy(contestId);
      const granted = resolveStaffCapabilities(staffRoles, rolePolicy);
      canRun = canRun || granted.has("icpc.balloons.run");
      canManageBalloons = canManageBalloons || granted.has("icpc.balloons.manage");
      canManageContest = canManageContest || granted.has("icpc.manage");
    }
  }

  return {
    canRun,
    canManageBalloons,
    canManageContest,
    canManageQr: canManageBalloons || canManageContest,
  };
}

// ---------------------------------------------------------------------------
// Contest Priority Mode & Targeted Arena Contest Lockdown
// ---------------------------------------------------------------------------

/**
 * Fast cached check (30s) whether any ICPC contest is currently running within its
 * scheduled end time (+15m grace), triggering Contest Priority Mode.
 */
export const isIcpcContestPriorityActive = cached(
  async (): Promise<boolean> => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - RUNNING_GRACE_MS);
    const running = await db
      .select({ id: icpcContests.id })
      .from(icpcContests)
      .where(
        and(
          or(
            eq(icpcContests.status, "running"),
            and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, now)),
          ),
          gt(icpcContests.endsAt, cutoff),
        ),
      )
      .limit(1);
    return running.length > 0;
  },
  ["icpc-priority-active"],
  { revalidate: 30, tags: [ICPC_TAG] },
);

export function invalidateIcpcCache(): void {
  bumpIcpcCacheGen();
  bustTag(ICPC_TAG);
}

export type ActiveIcpcLockoutMatch = {
  contestId: string;
  slug: string;
  shortCode: string;
  title: string;
  teamId: string;
  teamName: string;
  lab: string | null;
  seat: string | null;
  memberDisplayName: string;
  contestStudentId: string | null;
  emailStudentId: string | null;
  matchedBy: "student_id" | "email" | "user_id" | "team_cookie";
};

const LOCKOUT_LOG_DEDUPE_MS = 60_000;
const LOCKOUT_LOG_DEDUPE_MAX = 1000;
const globalLockoutDedupe = globalThis as typeof globalThis & {
  __pxlIcpcLockoutLogDedupe?: Map<string, number>;
};
const lockoutLogDedupe = (globalLockoutDedupe.__pxlIcpcLockoutLogDedupe ??= new Map<string, number>());

/**
 * Check whether a user / university email belongs to a contestant in any currently running ICPC contest.
 * Matches by `userId`, university Student ID (from `email` or `user.studentId`) vs `icpc_team_members.student_id`,
 * or case-insensitive email. Staff/admins on that contest are never locked out.
 */
export async function findRunningIcpcParticipantForEmail(
  user: User | null,
  email: string | null | undefined,
): Promise<ActiveIcpcLockoutMatch | null> {
  if (!(await isIcpcContestPriorityActive())) return null;
  if (user && (await hasIcpcPermission(user, "icpc.manage"))) return null;

  const lowerEmail = email?.trim().toLowerCase() || "";
  const emailStudentId = lowerEmail ? extractStudentIdFromEmail(lowerEmail) : null;
  const effectiveStudentId = emailStudentId ?? user?.studentId?.trim() ?? null;

  const indexedPredicates = [
    ...(user ? [eq(icpcTeamMembers.userId, user.id)] : []),
    ...(effectiveStudentId ? [eq(icpcTeamMembers.studentId, effectiveStudentId)] : []),
  ];
  if (indexedPredicates.length === 0 && !lowerEmail) return null;

  const now = new Date();
  const runningContestFilter = and(
    or(
      eq(icpcContests.status, "running"),
      and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, now)),
    ),
    gt(icpcContests.endsAt, now),
  );

  const selectCols = {
    contestId: icpcContests.id,
    slug: icpcContests.slug,
    shortCode: icpcContests.shortCode,
    title: icpcContests.title,
    teamId: icpcTeams.id,
    teamName: icpcTeams.name,
    lab: icpcTeams.lab,
    seat: icpcTeams.seat,
    memberDisplayName: icpcTeamMembers.displayName,
    memberUserId: icpcTeamMembers.userId,
    contestStudentId: icpcTeamMembers.studentId,
    memberEmail: icpcTeamMembers.email,
  };

  // Run indexed userId/studentId lookup first; fall back to lower(email) only when needed.
  let rows =
    indexedPredicates.length > 0
      ? await db
          .select(selectCols)
          .from(icpcTeamMembers)
          .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
          .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
          .where(and(or(...indexedPredicates), runningContestFilter))
          .limit(3)
      : [];

  if (rows.length === 0 && lowerEmail) {
    rows = await db
      .select(selectCols)
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(and(sql`lower(${icpcTeamMembers.email}) = ${lowerEmail}`, runningContestFilter))
      .limit(3);
  }

  for (const hit of rows) {
    if (
      user &&
      (await hasAnyIcpcPermission(
        user,
        ["icpc.manage", "icpc.problems.edit", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
        hit.contestId,
      ))
    ) {
      continue;
    }

    const matchedBy: ActiveIcpcLockoutMatch["matchedBy"] =
      effectiveStudentId && hit.contestStudentId === effectiveStudentId
        ? "student_id"
        : user && hit.memberUserId === user.id
          ? "user_id"
          : "email";

    return {
      contestId: hit.contestId,
      slug: hit.slug,
      shortCode: hit.shortCode,
      title: hit.title,
      teamId: hit.teamId,
      teamName: hit.teamName,
      lab: hit.lab,
      seat: hit.seat,
      memberDisplayName: hit.memberDisplayName,
      contestStudentId: hit.contestStudentId,
      emailStudentId: effectiveStudentId,
      matchedBy,
    };
  }

  return null;
}

/**
 * Returns the active locked contest if the visitor (standalone team cookie OR linked/matched Arena member)
 * is participating in a currently running ICPC contest. Staff/admins are never locked out
 * even when testing `/c/[shortCode]`.
 */
export const getActiveLockedIcpcContest = cache(
  async (user: User | null): Promise<ActiveIcpcLockoutMatch | null> => {
    if (!(await isIcpcContestPriorityActive())) return null;
    if (user && (await hasIcpcPermission(user, "icpc.manage"))) return null;

    const now = new Date();
    const teamSession = await getCurrentIcpcTeamSession();
    if (teamSession) {
      const [row] = await db
        .select({
          contestId: icpcContests.id,
          slug: icpcContests.slug,
          shortCode: icpcContests.shortCode,
          title: icpcContests.title,
          status: icpcContests.status,
          startsAt: icpcContests.startsAt,
          endsAt: icpcContests.endsAt,
          teamId: icpcTeams.id,
          teamName: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
        })
        .from(icpcTeams)
        .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
        .where(and(eq(icpcTeams.id, teamSession.teamId), eq(icpcTeams.contestId, teamSession.contestId)))
        .limit(1);

      const effective = row ? resolveIcpcContestStatus(row.status, row.startsAt, row.endsAt, now.getTime()) : null;
      if (row && effective === "running" && row.endsAt > now) {
        const isStaffOnCookieContest =
          user &&
          (await hasAnyIcpcPermission(
            user,
            ["icpc.manage", "icpc.problems.edit", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
            row.contestId,
          ));
        if (!isStaffOnCookieContest) {
          return {
            contestId: row.contestId,
            slug: row.slug,
            shortCode: row.shortCode,
            title: row.title,
            teamId: row.teamId,
            teamName: row.teamName,
            lab: row.lab,
            seat: row.seat,
            memberDisplayName: user?.name || row.teamName,
            contestStudentId: null,
            emailStudentId: user?.email ? extractStudentIdFromEmail(user.email) : null,
            matchedBy: "team_cookie",
          };
        }
      }
    }

    if (!user) return null;
    return findRunningIcpcParticipantForEmail(user, user.email);
  },
);

/**
 * Read-only pre-login lockout check run BEFORE invite redemption or user creation.
 * Checks any existing user row, the `pxl_icpc_team` desk cookie, and the running contest roster
 * (by university student ID, userId, or email).
 */
export async function findRunningIcpcLockoutForLogin(
  email: string,
): Promise<{ match: ActiveIcpcLockoutMatch; existingUser: User | null } | null> {
  if (!(await isIcpcContestPriorityActive())) return null;
  const lowerEmail = email.trim().toLowerCase();
  const [existingUser] = lowerEmail
    ? await db.select().from(users).where(eq(users.email, lowerEmail)).limit(1)
    : [];

  const fromCookieOrUser = await getActiveLockedIcpcContest(existingUser ?? null);
  if (fromCookieOrUser) {
    return { match: fromCookieOrUser, existingUser: existingUser ?? null };
  }
  if (!existingUser && lowerEmail) {
    const fromEmail = await findRunningIcpcParticipantForEmail(null, lowerEmail);
    if (fromEmail) {
      return { match: fromEmail, existingUser: null };
    }
  }
  return null;
}

/**
 * Record a contestant's blocked attempt to sign in to Arena or access a non-ICPC route
 * during a running ICPC contest in `icpc_judge_audit_log` (deduped 60s per contest+actor+kind).
 */
export async function logIcpcLockoutAttempt(
  match: ActiveIcpcLockoutMatch,
  info: {
    kind: "arena_login" | "arena_route";
    path: string;
    userId?: string | null;
    email?: string | null;
    name?: string | null;
    ip?: string | null;
  },
): Promise<void> {
  const actorKey = info.email?.trim().toLowerCase() || info.userId || match.teamId;
  const cleanPath = info.path.slice(0, 120);
  // Dedupe per (contest, actor, kind) so varying paths cannot flood the audit log.
  const dedupeKey = `${match.contestId}:${actorKey}:${info.kind}`;
  const nowMs = Date.now();
  const prev = lockoutLogDedupe.get(dedupeKey) ?? 0;
  if (nowMs - prev < LOCKOUT_LOG_DEDUPE_MS) return;
  lockoutLogDedupe.delete(dedupeKey);
  lockoutLogDedupe.set(dedupeKey, nowMs);
  while (lockoutLogDedupe.size > LOCKOUT_LOG_DEDUPE_MAX) {
    const oldest = lockoutLogDedupe.keys().next().value;
    if (!oldest) break;
    lockoutLogDedupe.delete(oldest);
  }

  const displayId = match.emailStudentId || match.contestStudentId;
  const desk = [match.lab, match.seat].filter(Boolean).join(" / ");
  const who = info.name?.trim() || info.email?.trim() || match.memberDisplayName;
  const actionLabel = info.kind === "arena_login" ? "Blocked Arena login attempt" : "Blocked non-ICPC Arena access";
  const summary =
    `${actionLabel} by ${who}` +
    `${displayId ? ` (Uni ID: ${displayId})` : ""}` +
    ` · Team: ${match.teamName}` +
    `${desk ? ` (${desk})` : ""}` +
    ` · Path: ${cleanPath} [${match.matchedBy}]`;

  try {
    await db.insert(icpcJudgeAuditLog).values({
      contestId: match.contestId,
      actorUserId: info.userId ?? null,
      actorName: who.slice(0, 120),
      action: "contest_lockout_attempt",
      targetType: "team",
      targetId: match.teamId.slice(0, 120),
      summary: summary.slice(0, 400),
      details: {
        kind: info.kind,
        path: cleanPath,
        email: info.email ?? null,
        emailStudentId: match.emailStudentId,
        contestStudentId: match.contestStudentId,
        matchedBy: match.matchedBy,
        teamName: match.teamName,
        lab: match.lab,
        seat: match.seat,
        ip: info.ip ?? null,
      },
    });
  } catch (err) {
    console.error("[icpc] logIcpcLockoutAttempt failed:", err);
  }
}

// ---------------------------------------------------------------------------
// Package Disk Cache (Canonical CDP Zips + Statement PDFs + Testcase Previews)
// ---------------------------------------------------------------------------

// Process-wide singleflight + bounded byte-budget caches anchored on globalThis.
// Prevents T=00:00:00 kickoff storms and concurrent judge inspections from reading
// multi-MB PDFs or synchronously inflating ZIP archives on every request.
const STMT_AVAIL_TTL_MS = 60 * 60_000;
const statementAvailCache = getGlobalTtlCache<boolean>("icpc:stmt-avail", 2_000);
const statementPdfCache = getGlobalByteLruCache<Uint8Array | null>("icpc:stmt-pdf", {
  maxBytes: 96 * 1024 * 1024,
  maxEntries: 128,
  maxItemBytes: 16 * 1024 * 1024,
});
const statementJsonCache = getGlobalByteLruCache<IcpcProblemStatement | null>("icpc:stmt-json", {
  maxBytes: 32 * 1024 * 1024,
  maxEntries: 96,
  maxItemBytes: 12 * 1024 * 1024,
});
const testcasePreviewsCache = getGlobalByteLruCache<ExtractedTestcasePreview[]>("icpc:tc-previews", {
  maxBytes: 24 * 1024 * 1024,
  maxEntries: 48,
  maxItemBytes: 8 * 1024 * 1024,
});
const testcaseSingleCache = getGlobalByteLruCache<{ input: string; expectedOutput: string | null } | null>(
  "icpc:tc-single",
  {
    maxBytes: 8 * 1024 * 1024,
    maxEntries: 64,
    maxItemBytes: 1_200 * 1024,
  },
);

function estimateStatementBytes(stmt: IcpcProblemStatement | null): number {
  if (!stmt) return 64;
  let total = 256;
  for (const val of Object.values(stmt)) {
    if (typeof val === "string") total += val.length * 2;
  }
  if (stmt.images) {
    for (const dataUri of Object.values(stmt.images)) {
      total += dataUri.length * 2;
    }
  }
  return total;
}

function estimateTestcasePreviewBytes(previews: readonly ExtractedTestcasePreview[]): number {
  let total = 128;
  for (const tc of previews) {
    total += 128 + (tc.input.length + tc.expectedOutput.length) * 2;
  }
  return total;
}

function invalidateProblemAssetCaches(problemId?: string): void {
  if (!problemId) {
    statementAvailCache.clear();
    statementPdfCache.clear();
    statementJsonCache.clear();
    testcasePreviewsCache.clear();
    testcaseSingleCache.clear();
    return;
  }
  const prefix = `${problemId}:`;
  statementAvailCache.deletePrefix(prefix);
  statementPdfCache.deletePrefix(prefix);
  statementJsonCache.deletePrefix(prefix);
  testcasePreviewsCache.deletePrefix(prefix);
  testcaseSingleCache.deletePrefix(prefix);
}

export function icpcStorageRoot(): string {
  return process.env.ICPC_STORAGE_DIR?.trim() || path.join(process.cwd(), ".icpc-data");
}

function problemDir(contestId: string, problemId: string): string {
  if (!UUID_RE.test(contestId) || !UUID_RE.test(problemId)) {
    throw new RangeError("Invalid contest or problem UUID for storage path");
  }
  return path.join(icpcStorageRoot(), contestId, problemId);
}

/** Remove all cached CDP zips and statement PDFs for a deleted contest (best-effort). */
export async function deleteContestStorageDir(contestId: string): Promise<void> {
  if (!UUID_RE.test(contestId)) return;
  invalidateProblemAssetCaches();
  await rm(path.join(icpcStorageRoot(), contestId), { recursive: true, force: true }).catch(() => {});
}

/** Remove cached CDP zip and statement PDF for a single deleted problem (best-effort). */
export async function deleteProblemStorageDir(contestId: string, problemId: string): Promise<void> {
  if (!UUID_RE.test(contestId) || !UUID_RE.test(problemId)) return;
  invalidateProblemAssetCaches(problemId);
  await rm(problemDir(contestId, problemId), { recursive: true, force: true }).catch(() => {});
}

async function moveFileAtomically(srcPath: string, destPath: string): Promise<void> {
  try {
    await rename(srcPath, destPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EXDEV") {
      const tmpDest = `${destPath}.tmp-${randomBytes(6).toString("hex")}`;
      try {
        await copyFile(srcPath, tmpDest);
        await rename(tmpDest, destPath);
      } catch (copyErr) {
        await rm(tmpDest, { force: true }).catch(() => {});
        throw copyErr;
      }
      await rm(srcPath, { force: true }).catch(() => {});
    } else {
      throw err;
    }
  }
}

export async function saveProblemPackageFiles(
  contestId: string,
  problemId: string,
  files: {
    cdpZip?: Uint8Array;
    cdpZipPath?: string;
    statementPdf?: Uint8Array | null;
    statementPdfPath?: string | null;
    statement?: IcpcProblemStatement | null;
  },
): Promise<{ packagePath: string | null; statementPath: string | null }> {
  const dir = problemDir(contestId, problemId);
  await mkdir(dir, { recursive: true });

  let packagePath: string | null = null;
  if (files.cdpZipPath) {
    packagePath = path.join(dir, "package.zip");
    await moveFileAtomically(files.cdpZipPath, packagePath);
  } else if (files.cdpZip) {
    packagePath = path.join(dir, "package.zip");
    await writeFile(packagePath, files.cdpZip);
  }

  let statementPath: string | null = null;
  if (files.statementPdfPath) {
    statementPath = path.join(dir, "statement.pdf");
    await moveFileAtomically(files.statementPdfPath, statementPath);
  } else if (files.statementPdf) {
    statementPath = path.join(dir, "statement.pdf");
    await writeFile(statementPath, files.statementPdf);
  }

  const jsonPath = path.join(dir, "statement.json");
  if (files.statement) {
    await writeFile(jsonPath, JSON.stringify(files.statement), "utf8");
  } else if (files.statement === null || files.statementPdf || files.statementPdfPath) {
    // Re-uploading a PDF-only package or swapping the statement PDF via Quick Tweaks invalidates
    // any older text statement so teams never see stale text instead of the updated PDF.
    await rm(jsonPath, { force: true }).catch(() => {});
  }
  invalidateProblemAssetCaches(problemId);
  return { packagePath, statementPath };
}

export async function readProblemZip(contestId: string, problemId: string): Promise<Uint8Array | null> {
  try {
    const buf = await readFile(path.join(problemDir(contestId, problemId), "package.zip"));
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export async function readProblemStatementPdf(
  contestId: string,
  problemId: string,
  statementVersion?: number,
): Promise<Uint8Array | null> {
  const cacheKey = `${problemId}:v${statementVersion ?? "latest"}`;
  return statementPdfCache.getOrLoad(
    cacheKey,
    async () => {
      try {
        const buf = await readFile(path.join(problemDir(contestId, problemId), "statement.pdf"));
        return new Uint8Array(buf);
      } catch {
        return null;
      }
    },
    (bytes) => (bytes ? bytes.byteLength : 64),
    (bytes) => bytes !== null,
  );
}

/**
 * Returns the byte size of `statement.pdf` via `fs.stat` without allocating or caching
 * the PDF buffer in RAM (used by Pre-Flight diagnostics).
 */
export async function statProblemStatementPdfBytes(
  contestId: string,
  problemId: string,
): Promise<number> {
  try {
    const st = await stat(path.join(problemDir(contestId, problemId), "statement.pdf"));
    return Number.isFinite(st.size) ? st.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Fast, singleflight-cached check for whether a problem has a structured text statement.
 * Prevents T=00:00:00 kickoff bursts from concurrently reading/inflating `package.zip` on disk.
 */
export async function hasProblemStatement(
  contestId: string,
  problemId: string,
  statementVersion: number,
): Promise<boolean> {
  const cacheKey = `${problemId}:v${statementVersion}`;
  return statementAvailCache.getOrLoad(cacheKey, STMT_AVAIL_TTL_MS, async () => {
    const jsonPath = path.join(problemDir(contestId, problemId), "statement.json");
    try {
      await access(jsonPath);
      return true;
    } catch {
      // Check once for legacy packages cached before statement.json existed, caching both true and false.
      const extracted = await readProblemStatement(contestId, problemId, statementVersion);
      return Boolean(extracted);
    }
  });
}

/**
 * Read cached structured problem statement (`statement.json`) from memory LRU or disk,
 * falling back to singleflight lazy extraction from `package.zip` for legacy problems.
 */
export async function readProblemStatement(
  contestId: string,
  problemId: string,
  statementVersion?: number,
): Promise<IcpcProblemStatement | null> {
  const cacheKey = `${problemId}:v${statementVersion ?? "latest"}`;
  return statementJsonCache.getOrLoad(
    cacheKey,
    async () => {
      const jsonPath = path.join(problemDir(contestId, problemId), "statement.json");
      try {
        const raw = await readFile(jsonPath, "utf8");
        const sanitized = sanitizeIcpcProblemStatement(JSON.parse(raw));
        if (sanitized) return sanitized;
      } catch {
        // fallback to lazy extraction from cached package.zip
      }

      const zip = await readProblemZip(contestId, problemId);
      if (!zip) return null;
      const extracted = extractStatementFromZip(zip);
      if (extracted) {
        void writeFile(jsonPath, JSON.stringify(extracted), "utf8").catch(() => {});
      }
      return extracted;
    },
    estimateStatementBytes,
    (stmt) => stmt !== null,
  );
}

const DEFAULT_TESTCASE_PREVIEW_CHARS = 12_000;

/**
 * Singleflight + byte-budgeted LRU cache for extracted CDP testcase previews (`12 KB` per case).
 * Prevents concurrent judge submission inspections from repeatedly inflating the entire `package.zip`
 * synchronously on the Node.js event loop.
 */
export async function readProblemTestcasePreviews(
  contestId: string,
  problemId: string,
  opts?: { maxPreviewChars?: number; versionKey?: string | number },
): Promise<ExtractedTestcasePreview[]> {
  const maxPreviewChars = opts?.maxPreviewChars ?? DEFAULT_TESTCASE_PREVIEW_CHARS;
  const cacheKey = `${problemId}:v${opts?.versionKey ?? "latest"}:c${maxPreviewChars}`;
  return testcasePreviewsCache.getOrLoad(
    cacheKey,
    async () => {
      const zip = await readProblemZip(contestId, problemId);
      if (!zip) return [];
      try {
        return extractAllTestcasesFromCdpZip(zip, { maxPreviewChars });
      } catch (err) {
        console.error("[icpc] extractAllTestcasesFromCdpZip failed:", err);
        return [];
      }
    },
    estimateTestcasePreviewBytes,
    (previews) => previews.length > 0,
  );
}

export type SingleTestcaseLookupResult =
  | { status: "ok"; input: string; expectedOutput: string | null }
  | { status: "missing_zip" }
  | { status: "missing_testcase" };

/**
 * Singleflight + byte-budgeted lookup for a single testcase's full I/O (used by Judge Sandbox).
 * Reuses `testcasePreviewsCache` in O(1) RAM whenever the testcase wasn't truncated and fits
 * within `maxBytes`, avoiding disk reads & ZIP inflation; falls back to an 8 MB single-ordinal
 * cache for larger or empty-output cases.
 */
export async function readProblemTestcaseByOrdinal(
  contestId: string,
  problemId: string,
  ordinal: number,
  opts?: { maxBytes?: number; versionKey?: string | number },
): Promise<SingleTestcaseLookupResult> {
  const versionKey = opts?.versionKey ?? "latest";
  const maxBytes = opts?.maxBytes ?? 256 * 1024;

  // Fast path: reuse already-cached preview when strictly within UTF-8 byte cap & non-empty `.ans`.
  const cachedPreviews = testcasePreviewsCache.get(
    `${problemId}:v${versionKey}:c${DEFAULT_TESTCASE_PREVIEW_CHARS}`,
  );
  if (cachedPreviews) {
    const hit = cachedPreviews.find((tc) => tc.ordinal === ordinal);
    if (hit && canReuseTestcasePreview(hit, maxBytes)) {
      return { status: "ok", input: hit.input, expectedOutput: hit.expectedOutput };
    }
  }

  const singleKey = `${problemId}:v${versionKey}:o${ordinal}:b${maxBytes}`;
  const cached = testcaseSingleCache.get(singleKey);
  if (cached) {
    return { status: "ok", input: cached.input, expectedOutput: cached.expectedOutput };
  }

  let zipMissing = false;
  const loaded = await testcaseSingleCache.getOrLoad(
    singleKey,
    async () => {
      const zip = await readProblemZip(contestId, problemId);
      if (!zip) {
        zipMissing = true;
        return null;
      }
      const tc = extractTestcaseByOrdinal(zip, ordinal, maxBytes);
      return tc ? { input: tc.input, expectedOutput: tc.expectedOutput } : null;
    },
    estimateSingleTestcaseBytes,
    (val) => val !== null,
  );
  if (loaded) {
    return { status: "ok", input: loaded.input, expectedOutput: loaded.expectedOutput };
  }
  return { status: zipMissing ? "missing_zip" : "missing_testcase" };
}

// ---------------------------------------------------------------------------
// Queries for Directory, Admin Contest Studio & Lightweight Printable Packets
// ---------------------------------------------------------------------------

const globalForLifecycle = globalThis as typeof globalThis & {
  __pxlIcpcLifecycleSyncInflight?: Map<string, Promise<void>>;
};
const lifecycleSyncInflight = (globalForLifecycle.__pxlIcpcLifecycleSyncInflight ??= new Map<
  string,
  Promise<void>
>());

const CONTEST_BY_SLUG_TTL_MS = 2_000;
const CONTEST_PROBLEMS_TTL_MS = 3_000;
const contestBySlugCache = getGlobalTtlCache<typeof icpcContests.$inferSelect | null>(
  "icpc:contest-by-slug",
  100,
);
const contestProblemsCache = getGlobalTtlCache<Array<typeof icpcProblems.$inferSelect>>(
  "icpc:contest-problems",
  100,
);

/**
 * Lazily persist schedule-driven contest status transitions (`scheduled` -> `running` -> `ended`)
 * so DB, Arena pages, APIs, and PXL IDE always agree with the contest clock.
 * Only the single atomic CAS winner (`updated.length > 0`) starts/ends the linked
 * IDE Contest Mode session, preventing kickoff thundering-herd duplicates.
 */
async function syncContestStatusIfNeeded<
  T extends {
    id: string;
    title?: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    startsAt: Date;
    endsAt: Date;
    idePolicy?: "strict_ide" | "open_ide";
    ideRestrictions?: unknown;
    ideContestSessionId?: string | null;
    createdBy?: string | null;
  },
>(row: T, nowMs: number = Date.now()): Promise<T> {
  const effective = resolveIcpcContestStatus(row.status, row.startsAt, row.endsAt, nowMs);
  if (effective === row.status) return row;

  try {
    const updated = await db
      .update(icpcContests)
      .set({ status: effective, updatedAt: new Date(nowMs) })
      .where(
        effective === "ended"
          ? and(
              eq(icpcContests.id, row.id),
              eq(icpcContests.status, row.status),
              lte(icpcContests.endsAt, new Date(nowMs)),
            )
          : and(
              eq(icpcContests.id, row.id),
              eq(icpcContests.status, row.status),
              lte(icpcContests.startsAt, new Date(nowMs)),
            ),
      )
      .returning({
        id: icpcContests.id,
        title: icpcContests.title,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        idePolicy: icpcContests.idePolicy,
        ideRestrictions: icpcContests.ideRestrictions,
        ideContestSessionId: icpcContests.ideContestSessionId,
        createdBy: icpcContests.createdBy,
      });
    if (updated.length > 0) {
      invalidateIcpcCache();
      const won = updated[0];
      const syncKey = `${won.id}:${effective}`;
      if (!lifecycleSyncInflight.has(syncKey)) {
        const task = (async () => {
          try {
            if (effective === "running") {
              await ensureIcpcContestModeSession(
                {
                  id: won.id,
                  title: won.title,
                  startsAt: won.startsAt,
                  endsAt: won.endsAt,
                  idePolicy: won.idePolicy,
                  ideRestrictions: normalizeIdeRestrictions(won.ideRestrictions),
                  ideContestSessionId: won.ideContestSessionId,
                  createdBy: won.createdBy,
                },
                won.createdBy,
              );
            } else if (effective === "ended") {
              await endContestSessionForTarget({ icpcContestId: won.id });
            }
          } catch (err) {
            console.error("[icpc] auto-transition IDE Contest Mode sync failed:", err);
          } finally {
            lifecycleSyncInflight.delete(syncKey);
          }
        })();
        lifecycleSyncInflight.set(syncKey, task);
        await task;
      }
    }
  } catch {
    // Non-fatal: still return effective status for this request
  }
  return { ...row, status: effective };
}

export async function listIcpcContests() {
  const rows = await db.select().from(icpcContests).orderBy(desc(icpcContests.startsAt));
  const nowMs = Date.now();
  return Promise.all(rows.map((r) => syncContestStatusIfNeeded(r, nowMs)));
}

export async function getIcpcContestBySlug(slug: string) {
  const cacheKey = `${slug}:c${getIcpcConfigGen()}`;
  const cachedRow = contestBySlugCache.get(cacheKey);
  if (cachedRow !== undefined) {
    if (!cachedRow) return null;
    const nowMs = Date.now();
    if (resolveIcpcContestStatus(cachedRow.status, cachedRow.startsAt, cachedRow.endsAt, nowMs) === cachedRow.status) {
      return cachedRow;
    }
    // Clock just crossed startsAt or endsAt — bypass cache and persist lifecycle transition immediately.
    contestBySlugCache.delete(cacheKey);
  }

  return contestBySlugCache.getOrLoad(cacheKey, CONTEST_BY_SLUG_TTL_MS, async () => {
    const [row] = await db.select().from(icpcContests).where(eq(icpcContests.slug, slug)).limit(1);
    return row ? syncContestStatusIfNeeded(row) : null;
  });
}

/** Short-TTL singleflight-cached problem list for hot contestant polling routes (`/state`, `/clarifications`). */
export async function getIcpcContestProblemsCached(contestId: string) {
  const cacheKey = `${contestId}:c${getIcpcConfigGen()}`;
  return contestProblemsCache.getOrLoad(cacheKey, CONTEST_PROBLEMS_TTL_MS, async () =>
    db
      .select()
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contestId))
      .orderBy(asc(icpcProblems.letter)),
  );
}

export async function getIcpcContestByShortCode(shortCode: string) {
  const [row] = await db
    .select()
    .from(icpcContests)
    .where(eq(icpcContests.shortCode, shortCode.trim().toUpperCase()))
    .limit(1);
  return row ? syncContestStatusIfNeeded(row) : null;
}

export async function getContestStudioData(contestId: string, opts?: { includeForms?: boolean }) {
  const [problems, teams, staff, balloonGroups, availableForms] = await Promise.all([
    db.select().from(icpcProblems).where(eq(icpcProblems.contestId, contestId)).orderBy(asc(icpcProblems.letter)),
    db
      .select()
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contestId))
      .orderBy(asc(icpcTeams.lab), asc(icpcTeams.seat), asc(icpcTeams.name)),
    db
      .select({
        userId: icpcStaff.userId,
        role: icpcStaff.role,
        name: users.name,
        email: users.email,
      })
      .from(icpcStaff)
      .innerJoin(users, eq(icpcStaff.userId, users.id))
      .where(eq(icpcStaff.contestId, contestId)),
    db
      .select({ status: icpcBalloons.status, n: count() })
      .from(icpcBalloons)
      .where(eq(icpcBalloons.contestId, contestId))
      .groupBy(icpcBalloons.status),
    opts?.includeForms
      ? db
          .select({ id: forms.id, title: forms.title, slug: forms.slug, category: forms.category, schema: forms.schema })
          .from(forms)
          .where(isNull(forms.deletedAt))
          .orderBy(desc(forms.updatedAt))
          .limit(40)
      : Promise.resolve([]),
  ]);

  const problemIds = problems.map((p) => p.id);
  const teamIds = teams.map((t) => t.id);

  const [solutions, members] = await Promise.all([
    problemIds.length > 0
      ? db
          .select({
            id: icpcProblemSolutions.id,
            problemId: icpcProblemSolutions.problemId,
            name: icpcProblemSolutions.name,
            language: icpcProblemSolutions.language,
            expectedVerdict: icpcProblemSolutions.expectedVerdict,
            lastVerdict: icpcProblemSolutions.lastVerdict,
            lastMaxRuntimeMs: icpcProblemSolutions.lastMaxRuntimeMs,
          })
          .from(icpcProblemSolutions)
          .where(inArray(icpcProblemSolutions.problemId, problemIds))
          .orderBy(asc(icpcProblemSolutions.name))
      : Promise.resolve([]),
    teamIds.length > 0
      ? db.select().from(icpcTeamMembers).where(inArray(icpcTeamMembers.teamId, teamIds))
      : Promise.resolve([]),
  ]);

  const membersByTeam = new Map<string, typeof members>();
  for (const m of members) {
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push(m);
    membersByTeam.set(m.teamId, list);
  }

  const solutionsByProblem = new Map<string, typeof solutions>();
  for (const s of solutions) {
    const list = solutionsByProblem.get(s.problemId) ?? [];
    list.push(s);
    solutionsByProblem.set(s.problemId, list);
  }

  const countByStatus = new Map(balloonGroups.map((g) => [g.status, Number(g.n)]));

  return {
    problems: problems.map((p) => ({
      ...p,
      solutions: solutionsByProblem.get(p.id) ?? [],
    })),
    teams: teams.map((t) => ({
      ...t,
      passcode: decryptPasscode(t.passcodeEncrypted) ?? "••••••••",
      members: membersByTeam.get(t.id) ?? [],
    })),
    staff,
    balloonSummary: {
      unclaimed: countByStatus.get("unclaimed") ?? 0,
      claimed: countByStatus.get("claimed") ?? 0,
      delivered: countByStatus.get("delivered") ?? 0,
    },
    availableForms,
  };
}

/** Lightweight loader for `/icpc/[slug]/print` — fetches only the requested team(s) and problems. */
export async function getPrintablePacketData(
  contestId: string,
  opts?: { teamId?: string; lab?: string; includeTeams?: boolean; includeStatements?: boolean },
) {
  const includeTeams = opts?.includeTeams !== false;
  const includeStatements = opts?.includeStatements !== false;

  const teamWhere =
    opts?.teamId && UUID_RE.test(opts.teamId)
      ? and(eq(icpcTeams.contestId, contestId), eq(icpcTeams.id, opts.teamId))
      : opts?.lab
        ? and(eq(icpcTeams.contestId, contestId), eq(icpcTeams.lab, opts.lab))
        : eq(icpcTeams.contestId, contestId);

  const [teams, problems, allTeamLabs] = await Promise.all([
    includeTeams
      ? db
          .select()
          .from(icpcTeams)
          .where(teamWhere)
          .orderBy(asc(icpcTeams.lab), asc(icpcTeams.seat), asc(icpcTeams.name))
      : Promise.resolve([]),
    db.select().from(icpcProblems).where(eq(icpcProblems.contestId, contestId)).orderBy(asc(icpcProblems.letter)),
    includeTeams
      ? db.select({ lab: icpcTeams.lab }).from(icpcTeams).where(eq(icpcTeams.contestId, contestId))
      : Promise.resolve([]),
  ]);

  const teamIds = teams.map((t) => t.id);
  const [members, statements] = await Promise.all([
    teamIds.length > 0
      ? db.select().from(icpcTeamMembers).where(inArray(icpcTeamMembers.teamId, teamIds))
      : Promise.resolve([]),
    includeStatements
      ? Promise.all(problems.map((p) => readProblemStatement(contestId, p.id)))
      : Promise.resolve(problems.map(() => null)),
  ]);

  const membersByTeam = new Map<string, typeof members>();
  for (const m of members) {
    const list = membersByTeam.get(m.teamId) ?? [];
    list.push(m);
    membersByTeam.set(m.teamId, list);
  }

  const allLabs = Array.from(new Set(allTeamLabs.map((r) => r.lab).filter((x): x is string => Boolean(x)))).sort();

  return {
    teams: teams.map((t) => ({
      ...t,
      passcode: decryptPasscode(t.passcodeEncrypted) ?? "••••••••",
      members: membersByTeam.get(t.id) ?? [],
    })),
    problems: problems.map((p, idx) => ({
      ...p,
      hasStatementPdf: Boolean(p.statementPath),
      statement: statements[idx] ?? null,
    })),
    allLabs,
    totalTeamCount: allTeamLabs.length,
  };
}

export async function loadFormResponsesForImport(formId: string) {
  return db
    .select({
      id: formResponses.id,
      userId: formResponses.userId,
      respondentName: formResponses.respondentName,
      respondentEmail: formResponses.respondentEmail,
      answers: formResponses.answers,
    })
    .from(formResponses)
    .innerJoin(forms, eq(formResponses.formId, forms.id))
    .leftJoin(
      formEngagements,
      and(eq(formEngagements.formId, formResponses.formId), eq(formEngagements.userId, formResponses.userId)),
    )
    .where(
      and(
        eq(formResponses.formId, formId),
        isNull(forms.deletedAt),
        or(isNull(formEngagements.stage), ne(formEngagements.stage, "deleted")),
      ),
    )
    .orderBy(asc(formResponses.submittedAt));
}

/**
 * Find the ICPC team a signed-in Arena user belongs to in a contest.
 * If they weren't linked at import time (e.g. a teammate who signed into Arena on contest day),
 * match their verified PSUT Student ID or email against unlinked `icpc_team_members` rows
 * and atomically link `userId` so lab login and IDE Contest Mode work immediately.
 */
export async function findOrLinkIcpcTeamForUser(
  contestId: string,
  user: Pick<User, "id" | "email"> & { studentId?: string | null },
): Promise<{
  id: string;
  name: string;
  domjudgeTeamId: string | null;
  lab: string | null;
  seat: string | null;
  category: "official" | "unofficial" | "guest";
  loginUsername: string;
} | null> {
  const selectTeam = {
    id: icpcTeams.id,
    name: icpcTeams.name,
    domjudgeTeamId: icpcTeams.domjudgeTeamId,
    lab: icpcTeams.lab,
    seat: icpcTeams.seat,
    category: icpcTeams.category,
    loginUsername: icpcTeams.loginUsername,
  };

  const [direct] = await db
    .select(selectTeam)
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contestId), eq(icpcTeamMembers.userId, user.id)))
    .orderBy(asc(icpcTeams.createdAt), asc(icpcTeamMembers.id))
    .limit(1);
  if (direct) return direct;

  const lowerEmail = user.email?.trim().toLowerCase() || null;
  const studentId = user.studentId ?? extractStudentIdFromEmail(lowerEmail);
  if (!studentId && !lowerEmail) return null;

  const selectCandidate = {
    memberId: icpcTeamMembers.id,
    memberEmail: icpcTeamMembers.email,
    teamId: icpcTeams.id,
    name: icpcTeams.name,
    domjudgeTeamId: icpcTeams.domjudgeTeamId,
    lab: icpcTeams.lab,
    seat: icpcTeams.seat,
    category: icpcTeams.category,
    loginUsername: icpcTeams.loginUsername,
  };

  // Query by indexed studentId first so Postgres uses icpc_team_members_student_id_idx;
  // only fall back to lower(email) when no Student ID match exists.
  let candidate:
    | {
        memberId: string;
        memberEmail: string | null;
        teamId: string;
        name: string;
        domjudgeTeamId: string | null;
        lab: string | null;
        seat: string | null;
        category: "official" | "unofficial" | "guest";
        loginUsername: string;
      }
    | undefined;

  if (studentId) {
    [candidate] = await db
      .select(selectCandidate)
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contestId), isNull(icpcTeamMembers.userId), eq(icpcTeamMembers.studentId, studentId)))
      .orderBy(asc(icpcTeams.createdAt), asc(icpcTeamMembers.id))
      .limit(1);
  }
  if (!candidate && lowerEmail) {
    [candidate] = await db
      .select(selectCandidate)
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contestId), isNull(icpcTeamMembers.userId), sql`lower(${icpcTeamMembers.email}) = ${lowerEmail}`))
      .orderBy(asc(icpcTeams.createdAt), asc(icpcTeamMembers.id))
      .limit(1);
  }
  if (!candidate) return null;

  // Atomically claim the unlinked member row only if this user isn't already linked to any team in this contest.
  const [claimed] = await db
    .update(icpcTeamMembers)
    .set({
      userId: user.id,
      email: candidate.memberEmail ?? lowerEmail,
    })
    .where(
      and(
        eq(icpcTeamMembers.id, candidate.memberId),
        isNull(icpcTeamMembers.userId),
        sql`NOT EXISTS (
          SELECT 1 FROM ${icpcTeamMembers} m2
          INNER JOIN ${icpcTeams} t2 ON t2.id = m2.team_id
          WHERE t2.contest_id = ${contestId}::uuid AND m2.user_id = ${user.id}::uuid
        )`,
      ),
    )
    .returning({ id: icpcTeamMembers.id });

  if (claimed) {
    await enrollIcpcTeamUsersInContestMode(contestId, undefined, [user.id]).catch(() => {});
    return {
      id: candidate.teamId,
      name: candidate.name,
      domjudgeTeamId: candidate.domjudgeTeamId,
      lab: candidate.lab,
      seat: candidate.seat,
      category: candidate.category,
      loginUsername: candidate.loginUsername,
    };
  }

  // Concurrent request may have linked the same user; re-check direct membership once.
  const [rechecked] = await db
    .select(selectTeam)
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contestId), eq(icpcTeamMembers.userId, user.id)))
    .orderBy(asc(icpcTeams.createdAt), asc(icpcTeamMembers.id))
    .limit(1);
  return rechecked ?? null;
}
