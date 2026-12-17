import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db, icpcContests, icpcJudgeRequests, icpcStaff, icpcTeamMembers, icpcTeams, userRoles, users } from "@/db";
import { extractStudentIdFromEmail } from "./form-schema";
import {
  buildCloudflareAccessGroupPayload,
  type CloudflareAccessGroupShape,
  formatCloudflareError,
  STRICT_EMAIL_RE,
} from "./judge-auth";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { bootstrapAdminEmails, getPolicySnapshot, rolesForUsers } from "./policy";

const CF_SYNC_KV_KEY = "judge:cf-sync";
const CF_SYNC_LOCK = "judge:cf-sync";
const CF_TIMEOUT_MS = 10_000;
const AUTH_CACHE_TTL_MS = 5_000;
const AUTH_CACHE_MAX = 256;

export type AuthorizedJudgeUser = {
  id: string;
  email: string;
  name: string;
  cfHandle: string | null;
  roles: string[];
  bootstrapAdmin: boolean;
};

export type JudgeAuthIdentity = {
  id: string;
  email: string;
  cfHandle: string | null;
};

export type CloudflareSyncStatus = {
  ok: boolean;
  syncedAt: string;
  count: number;
  emails: string[];
  error?: string;
};

function cloudflareConfig(): { accountId: string; targetId: string; kind: "policy" | "group"; apiToken: string } | null {
  const accountId = process.env.CF_ACCOUNT_ID?.trim();
  const policyId = process.env.CF_ACCESS_POLICY_ID?.trim();
  const groupId = process.env.CF_ACCESS_GROUP_ID?.trim();
  const apiToken = process.env.CF_API_TOKEN?.trim().replace(/^Bearer\s+/i, "").trim();
  if (!accountId || !apiToken) return null;
  if (policyId) return { accountId, targetId: policyId, kind: "policy", apiToken };
  if (groupId) return { accountId, targetId: groupId, kind: "group", apiToken };
  return null;
}

/** True when Cloudflare Access sync env vars are configured. */
export function isCloudflareAccessConfigured(): boolean {
  return Boolean(cloudflareConfig());
}

/**
 * True when `userId` holds an active, non-expired, non-archived contest DOMjudge grant
 * AND is not currently locked as a competing contestant in any live running ICPC contest.
 */
export async function hasActiveContestDomjudgeGrant(
  userId: string,
  email?: string | null,
  loadedUser?: Pick<
    typeof users.$inferSelect,
    "id" | "email" | "studentId" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"
  > | null,
): Promise<boolean> {
  const now = new Date();
  const [row] = await db
    .select({ id: icpcJudgeRequests.id })
    .from(icpcJudgeRequests)
    .innerJoin(icpcContests, eq(icpcJudgeRequests.contestId, icpcContests.id))
    .where(
      and(
        eq(icpcJudgeRequests.userId, userId),
        eq(icpcJudgeRequests.mode, "google"),
        eq(icpcJudgeRequests.status, "approved"),
        eq(icpcJudgeRequests.grantDomjudge, true),
        gt(icpcJudgeRequests.expiresAt, now),
        ne(icpcContests.status, "archived"),
      ),
    )
    .limit(1);
  if (!row) return false;

  // Prevent a student who judged Contest A earlier in the week from using a contest DOMjudge
  // grant while actively competing in a running Contest B (matching by userId, studentId, OR email).
  const { findRunningIcpcParticipantForEmail } = await import("./icpc");
  const userRow =
    loadedUser ??
    (
      await db
        .select({
          id: users.id,
          email: users.email,
          studentId: users.studentId,
          kind: users.kind,
          batch: users.batch,
          isAdmin: users.isAdmin,
          isDeveloper: users.isDeveloper,
          isCommittee: users.isCommittee,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
    )[0] ??
    null;
  const resolvedEmail = email ?? userRow?.email ?? null;
  if (userRow || resolvedEmail) {
    const competingInLiveContest = await findRunningIcpcParticipantForEmail(
      userRow as Parameters<typeof findRunningIcpcParticipantForEmail>[0],
      resolvedEmail,
    );
    if (competingInLiveContest) return false;
  }
  return true;
}

/** Return distinct user IDs currently holding active contest-scoped DOMjudge grants (excluding live competitors). */
async function listContestDomjudgeGrantUserIds(): Promise<string[]> {
  const now = new Date();
  const rows = await db
    .select({ userId: icpcJudgeRequests.userId })
    .from(icpcJudgeRequests)
    .innerJoin(icpcContests, eq(icpcJudgeRequests.contestId, icpcContests.id))
    .where(
      and(
        isNotNull(icpcJudgeRequests.userId),
        eq(icpcJudgeRequests.mode, "google"),
        eq(icpcJudgeRequests.status, "approved"),
        eq(icpcJudgeRequests.grantDomjudge, true),
        gt(icpcJudgeRequests.expiresAt, now),
        ne(icpcContests.status, "archived"),
      ),
    );
  const candidateIds = [...new Set(rows.map((r) => r.userId).filter((id): id is string => Boolean(id)))];
  if (candidateIds.length === 0) return [];

  const { isIcpcContestPriorityActive } = await import("./icpc");
  if (!(await isIcpcContestPriorityActive())) return candidateIds;

  const [candidateUsers, snapshot] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        studentId: users.studentId,
        isAdmin: users.isAdmin,
        isDeveloper: users.isDeveloper,
        isCommittee: users.isCommittee,
      })
      .from(users)
      .where(inArray(users.id, candidateIds)),
    getPolicySnapshot(),
  ]);
  if (candidateUsers.length === 0) return [];

  const bootstrapSet = new Set(bootstrapAdminEmails());
  const globalManageSlugs = new Set(
    snapshot.roles
      .filter((r) => r.isSuper || r.capabilities.includes("*") || r.capabilities.includes("icpc.manage"))
      .map((r) => r.slug),
  );
  const assignedRoles = await rolesForUsers(candidateUsers.map((u) => u.id));

  const nonAdminCandidates = candidateUsers.filter((u) => {
    if (u.isAdmin) return false;
    if (bootstrapSet.has(u.email.trim().toLowerCase())) return false;
    const slugs = new Set(assignedRoles.get(u.id) ?? []);
    if (u.isDeveloper) slugs.add("developer");
    if (u.isCommittee) slugs.add("committee");
    for (const s of slugs) {
      if (globalManageSlugs.has(s)) return false;
    }
    return true;
  });
  if (nonAdminCandidates.length === 0) return candidateIds;

  const candidateEmails = nonAdminCandidates
    .map((u) => u.email.trim().toLowerCase())
    .filter(Boolean);
  const candidateStudentIds = [
    ...new Set(
      nonAdminCandidates
        .map((u) => extractStudentIdFromEmail(u.email) ?? u.studentId?.trim() ?? null)
        .filter((s): s is string => Boolean(s)),
    ),
  ];
  const nonAdminIds = nonAdminCandidates.map((u) => u.id);

  const memberMatchPredicates: SQL[] = [inArray(icpcTeamMembers.userId, nonAdminIds)];
  if (candidateStudentIds.length > 0) {
    memberMatchPredicates.push(inArray(icpcTeamMembers.studentId, candidateStudentIds));
  }
  if (candidateEmails.length > 0) {
    memberMatchPredicates.push(inArray(sql`lower(${icpcTeamMembers.email})`, candidateEmails));
  }

  const runningContestFilter = and(
    or(
      eq(icpcContests.status, "running"),
      and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, now)),
    ),
    gt(icpcContests.endsAt, now),
  );

  const [competingRows, staffRows] = await Promise.all([
    db
      .select({
        contestId: icpcContests.id,
        memberUserId: icpcTeamMembers.userId,
        memberStudentId: icpcTeamMembers.studentId,
        memberEmail: icpcTeamMembers.email,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(and(runningContestFilter, or(...memberMatchPredicates))),
    db
      .select({ contestId: icpcStaff.contestId, userId: icpcStaff.userId })
      .from(icpcStaff)
      .where(inArray(icpcStaff.userId, nonAdminIds)),
  ]);

  const staffByContestUser = new Set(staffRows.map((s) => `${s.contestId}:${s.userId}`));
  const excludedUserIds = new Set<string>();
  for (const u of nonAdminCandidates) {
    const uEmail = u.email.trim().toLowerCase();
    const uSid = extractStudentIdFromEmail(u.email) ?? u.studentId?.trim() ?? null;
    for (const r of competingRows) {
      const matched =
        r.memberUserId === u.id ||
        (uSid !== null && r.memberStudentId === uSid) ||
        (uEmail.length > 0 && r.memberEmail?.trim().toLowerCase() === uEmail);
      if (matched && !staffByContestUser.has(`${r.contestId}:${u.id}`)) {
        excludedUserIds.add(u.id);
        break;
      }
    }
  }

  return candidateIds.filter((id) => !excludedUserIds.has(id));
}

// ---------------------------------------------------------------------------
// Fast-path ForwardAuth verification (bounded 5s TTL cache, lightweight SQL)
// ---------------------------------------------------------------------------

const judgeAuthCache = new Map<string, { exp: number; identity: JudgeAuthIdentity | null }>();

/** Clear the in-process ForwardAuth cache immediately on role/ban/policy mutations. */
export function clearJudgeAuthCache() {
  judgeAuthCache.clear();
}

/**
 * Lightweight live authorization check for Traefik ForwardAuth (`/api/judge-auth/verify`).
 * Avoids `featureUserOverrides` and `semester_head` queries (neither grants `judge.access`)
 * and caches results for 5 seconds per `(userId, sessionVersion)` so static asset bursts
 * on `judge.psutacm.com` don't saturate Arena's Postgres pool.
 */
export async function verifyAuthorizedJudgeUser(
  userId: string,
  expectedSessionVersion: number,
): Promise<JudgeAuthIdentity | null> {
  const now = Date.now();
  const cacheKey = `${userId}:${expectedSessionVersion}`;
  const cached = judgeAuthCache.get(cacheKey);
  if (cached && cached.exp > now) return cached.identity;

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      studentId: users.studentId,
      kind: users.kind,
      batch: users.batch,
      cfHandle: users.cfHandle,
      banned: users.banned,
      sessionVersion: users.sessionVersion,
      testExpiresAt: users.testExpiresAt,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
    })
    .from(users)
    .where(eq(users.id, userId));

  let identity: JudgeAuthIdentity | null = null;
  if (user && !user.banned && !user.testExpiresAt && user.sessionVersion === expectedSessionVersion) {
    const email = user.email.trim().toLowerCase();
    const isBootstrap = bootstrapAdminEmails().includes(email);
    let allowed = user.isAdmin || isBootstrap;

    if (!allowed) {
      const [snapshot, assigned] = await Promise.all([
        getPolicySnapshot(),
        db.select({ slug: userRoles.roleSlug }).from(userRoles).where(eq(userRoles.userId, user.id)),
      ]);
      const slugs = new Set(assigned.map((r) => r.slug));
      if (user.isDeveloper) slugs.add("developer");
      if (user.isCommittee) slugs.add("committee");
      allowed = snapshot.roles.some(
        (r) => slugs.has(r.slug) && (r.isSuper || r.capabilities.includes("*") || r.capabilities.includes("judge.access")),
      );
    }

    if (!allowed) {
      allowed = await hasActiveContestDomjudgeGrant(user.id, email, user);
    }

    if (allowed) {
      identity = { id: user.id, email, cfHandle: user.cfHandle };
    }
  }

  if (judgeAuthCache.size >= AUTH_CACHE_MAX) {
    const oldest = judgeAuthCache.keys().next().value;
    if (oldest !== undefined) judgeAuthCache.delete(oldest);
  }
  judgeAuthCache.set(cacheKey, { exp: now + AUTH_CACHE_TTL_MS, identity });
  return identity;
}

// ---------------------------------------------------------------------------
// Roster & Cloudflare Zero Trust Access Group Sync
// ---------------------------------------------------------------------------

/**
 * List every non-banned, non-test member whose resolved policy grants `judge.access`
 * (via any role with `judge.access`, any super-admin role, `ADMIN_EMAILS`, or an
 * active time-boxed contest DOMjudge grant).
 * Banned or test accounts listed in `ADMIN_EMAILS` are explicitly excluded.
 */
export async function listAuthorizedJudgeUsers(): Promise<{
  members: AuthorizedJudgeUser[];
  pendingBootstrapEmails: string[];
  emails: string[];
}> {
  const snapshot = await getPolicySnapshot();
  const qualifyingSlugs = snapshot.roles
    .filter((r) => r.isSuper || r.capabilities.includes("*") || r.capabilities.includes("judge.access"))
    .map((r) => r.slug);
  const qualifyingSet = new Set(qualifyingSlugs);
  const bootstrap = bootstrapAdminEmails().filter((e) => STRICT_EMAIL_RE.test(e));
  const bootstrapSet = new Set(bootstrap);

  const [roleMatches, bootstrapRows, contestGrantUserIds] = await Promise.all([
    qualifyingSlugs.length
      ? db.select({ userId: userRoles.userId }).from(userRoles).where(inArray(userRoles.roleSlug, qualifyingSlugs))
      : Promise.resolve([]),
    bootstrap.length
      ? db
          .select({ email: users.email, banned: users.banned, testExpiresAt: users.testExpiresAt })
          .from(users)
          .where(inArray(users.email, bootstrap))
      : Promise.resolve([]),
    listContestDomjudgeGrantUserIds(),
  ]);
  const contestGrantSet = new Set(contestGrantUserIds);
  const matchedUserIds = [...new Set([...roleMatches.map((r) => r.userId), ...contestGrantUserIds])];

  // Exclude any bootstrap email whose existing Arena account is banned or an ephemeral test account.
  const blockedBootstrap = new Set(
    bootstrapRows
      .filter((r) => r.banned || Boolean(r.testExpiresAt))
      .map((r) => r.email.trim().toLowerCase()),
  );
  const existingBootstrap = new Set(bootstrapRows.map((r) => r.email.trim().toLowerCase()));
  const activeBootstrap = bootstrap.filter((e) => !blockedBootstrap.has(e));
  const pendingBootstrapEmails = activeBootstrap.filter((e) => !existingBootstrap.has(e)).sort();

  const conditions: SQL[] = [eq(users.isAdmin, true)];
  if (matchedUserIds.length) conditions.push(inArray(users.id, matchedUserIds));
  if (qualifyingSet.has("developer")) conditions.push(eq(users.isDeveloper, true));
  if (qualifyingSet.has("committee")) conditions.push(eq(users.isCommittee, true));
  if (activeBootstrap.length) conditions.push(inArray(users.email, activeBootstrap));

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      cfHandle: users.cfHandle,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
    })
    .from(users)
    .where(and(eq(users.banned, false), isNull(users.testExpiresAt), or(...conditions)))
    .orderBy(asc(users.email));

  const roleMap = await rolesForUsers(rows.map((r) => r.id));

  const members: AuthorizedJudgeUser[] = rows.map((u) => {
    const slugs = new Set(roleMap.get(u.id) ?? []);
    if (u.isAdmin) slugs.add("admin");
    if (u.isDeveloper) slugs.add("developer");
    if (u.isCommittee) slugs.add("committee");
    if (contestGrantSet.has(u.id)) slugs.add("contest-judge");
    const email = u.email.trim().toLowerCase();
    return {
      id: u.id,
      email,
      name: u.name,
      cfHandle: u.cfHandle,
      roles: [...slugs].sort(),
      bootstrapAdmin: bootstrapSet.has(email),
    };
  });

  const emails = [
    ...new Set([...members.map((m) => m.email), ...pendingBootstrapEmails].filter((e) => STRICT_EMAIL_RE.test(e))),
  ].sort();
  return { members, pendingBootstrapEmails, emails };
}

/** Read the last recorded Cloudflare Access sync status from `kv`. */
export async function getLastCloudflareSync(): Promise<CloudflareSyncStatus | null> {
  const raw = await getKv(CF_SYNC_KV_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CloudflareSyncStatus>;
    if (typeof parsed.ok !== "boolean" || typeof parsed.syncedAt !== "string") return null;
    return {
      ok: parsed.ok,
      syncedAt: parsed.syncedAt,
      count: typeof parsed.count === "number" ? parsed.count : 0,
      emails: Array.isArray(parsed.emails) ? parsed.emails.filter((e): e is string => typeof e === "string") : [],
      error: typeof parsed.error === "string" ? parsed.error : undefined,
    };
  } catch {
    return null;
  }
}

async function saveSyncStatus(status: CloudflareSyncStatus) {
  await setKv(CF_SYNC_KV_KEY, JSON.stringify(status));
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function runCloudflareSyncOnce(force: boolean): Promise<
  | { ok: true; count: number; emails: string[]; skipped?: boolean }
  | { ok: false; configured: boolean; error: string }
> {
  const cfg = cloudflareConfig();
  if (!cfg) {
    return { ok: false, configured: false, error: "Cloudflare Access env vars (CF_ACCOUNT_ID, CF_ACCESS_POLICY_ID, CF_API_TOKEN) are not set." };
  }

  const locked = await tryLock(CF_SYNC_LOCK, 30_000);
  if (!locked) {
    return { ok: false, configured: true, error: "Another Cloudflare sync is already in progress." };
  }

  try {
    const [{ emails }, last] = await Promise.all([listAuthorizedJudgeUsers(), getLastCloudflareSync()]);
    const syncedAt = new Date().toISOString();

    if (emails.length === 0) {
      const error = "Refused to sync an empty email list (would lock everyone out of DOMjudge).";
      await saveSyncStatus({ ok: false, syncedAt, count: 0, emails: [], error });
      return { ok: false, configured: true, error };
    }

    // Skip redundant Cloudflare API round-trips on automatic triggers when membership hasn't changed.
    if (!force && last?.ok && sameStringList(last.emails, emails)) {
      return { ok: true, count: emails.length, emails, skipped: true };
    }

    const resource = cfg.kind === "policy" ? "policies" : "groups";
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/access/${resource}/${encodeURIComponent(cfg.targetId)}`;
    const headers = {
      Authorization: `Bearer ${cfg.apiToken}`,
      "Content-Type": "application/json",
    };

    // 1. Read existing policy/group so PUT preserves name, decision, session_duration, exclude, require, and non-email include rules.
    const getRes = await fetch(endpoint, { headers, signal: AbortSignal.timeout(CF_TIMEOUT_MS), cache: "no-store" });
    const getJson = (await getRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: CloudflareAccessGroupShape;
      errors?: { code?: number; message?: string }[];
    };
    if (!getRes.ok || !getJson.success) {
      const msg = formatCloudflareError("GET", cfg.kind, getRes.status, getJson.errors);
      await saveSyncStatus({ ok: false, syncedAt, count: emails.length, emails, error: msg });
      return { ok: false, configured: true, error: msg };
    }

    const body = buildCloudflareAccessGroupPayload(getJson.result ?? {}, emails, cfg.kind);

    // 2. Replace email membership while preserving all other Cloudflare Access Group rules.
    const putRes = await fetch(endpoint, {
      method: "PUT",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CF_TIMEOUT_MS),
      cache: "no-store",
    });
    const putJson = (await putRes.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: { code?: number; message?: string }[];
    };
    if (!putRes.ok || !putJson.success) {
      const msg = formatCloudflareError("PUT", cfg.kind, putRes.status, putJson.errors);
      await saveSyncStatus({ ok: false, syncedAt, count: emails.length, emails, error: msg });
      return { ok: false, configured: true, error: msg };
    }

    await saveSyncStatus({ ok: true, syncedAt, count: emails.length, emails });
    return { ok: true, count: emails.length, emails };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Cloudflare API request failed";
    await saveSyncStatus({ ok: false, syncedAt: new Date().toISOString(), count: 0, emails: [], error: msg });
    return { ok: false, configured: true, error: msg };
  } finally {
    await unlock(CF_SYNC_LOCK).catch(() => {});
  }
}

// Single-flight serializer with dirty re-run flag so back-to-back role/ban changes
// never lose an update or overwrite a newer state with a stale read.
let syncInFlight: Promise<void> | null = null;
let syncDirty = false;

/**
 * Push the current set of `judge.access` emails to the configured Cloudflare
 * Zero Trust Access Group. Serialized to prevent lost-update races.
 */
export async function syncJudgeAccessToCloudflare(opts?: { force?: boolean }): Promise<
  | { ok: true; count: number; emails: string[]; skipped?: boolean }
  | { ok: false; configured: boolean; error: string }
> {
  if (syncInFlight) {
    await syncInFlight.catch(() => {});
  }
  return runCloudflareSyncOnce(Boolean(opts?.force));
}

/**
 * Best-effort background sync triggered via Next.js `after()` on role/ban changes.
 * Coalesces concurrent triggers so a later ban/role change always re-runs with fresh DB state.
 */
export async function syncJudgeAccessBestEffort(): Promise<void> {
  clearJudgeAuthCache();
  if (!isCloudflareAccessConfigured()) return;
  if (syncInFlight) {
    syncDirty = true;
    return;
  }
  syncInFlight = (async () => {
    try {
      do {
        syncDirty = false;
        await runCloudflareSyncOnce(false);
      } while (syncDirty);
    } catch {
      // Error is already recorded in kv.
    } finally {
      syncInFlight = null;
    }
  })();
  await syncInFlight;
}
