import "server-only";
import { and, asc, desc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import {
  db,
  featurePolicies,
  featureUserOverrides,
  icpcContests,
  ideContestSessions,
  kv,
  roles,
  userRoles,
  users,
} from "@/db";
import { CONTEST_PROTECTION_KV_KEY } from "./contest-lockdown";
import {
  ANALYTICS_FEATURE_KEYS,
  DEFAULT_ARENA_ROLES,
  IDE_FEATURE_KEYS,
  REVIEWS_FEATURE_KEYS,
  isFeatureMode,
  normalizeAudienceRule,
  projectCapabilitiesForApp,
  type FeaturePolicyRecord,
  type OverrideEffect,
  type PolicySnapshot,
  type RoleRecord,
} from "@pxl/policy";
import {
  derivePolicyPullAuthToken,
  derivePolicyPushAuthToken,
  mintPolicySnapshotToken,
  normalizeSecret,
  snapshotContentEtag,
  type SignedPolicySnapshotResult,
} from "@pxl/policy/tokens";
import { bootstrapAdminEmails, POLICY_VERSION_KV_KEY } from "./policy";
import { getRuntimeSettingsSync, isReviewsPolicySyncEnabled } from "./runtime-settings";
import {
  projectSnapshotForApp,
  resolveAnalyticsPolicySyncUrl,
  resolveReviewsPolicySyncUrl,
  type ArenaStaffCandidate,
} from "./policy-sync-core";

const PUSH_TIMEOUT_MS = 2_500;
const SNAPSHOT_CACHE_TTL_MS = 30_000;

export type PublicIdePolicySnapshotResult = {
  aud: "ide";
  version: number;
  issuedAt: number;
  etag: string;
  snapshot: PolicySnapshot;
  token: string | null;
};

const globalForSync = globalThis as unknown as {
  arenaReviewsSnapshotCache?: { result: SignedPolicySnapshotResult; cachedAt: number; epoch: number };
  arenaAnalyticsSnapshotCache?: { result: SignedPolicySnapshotResult; cachedAt: number; epoch: number };
  arenaIdeSnapshotCache?: { result: PublicIdePolicySnapshotResult; cachedAt: number; epoch: number };
  arenaIdeSnapshotInflight?: { epoch: number; promise: Promise<PublicIdePolicySnapshotResult> };
  arenaReviewsSnapshotEpoch?: number;
};

function currentSnapshotEpoch(): number {
  return globalForSync.arenaReviewsSnapshotEpoch ?? 0;
}

export function reviewsPolicySecret(): string | null {
  return normalizeSecret(process.env.PXL_SSO_SECRET);
}

export function reviewsPolicyPullAuthToken(): string | null {
  return derivePolicyPullAuthToken("reviews", reviewsPolicySecret());
}

export function reviewsPolicyPushAuthToken(): string | null {
  return derivePolicyPushAuthToken("reviews", reviewsPolicySecret());
}

export function analyticsPolicySecret(): string | null {
  return normalizeSecret(process.env.PXL_ANALYTICS_SSO_SECRET);
}

export function analyticsPolicyPullAuthToken(): string | null {
  return derivePolicyPullAuthToken("analytics", analyticsPolicySecret());
}

export function analyticsPolicyPushAuthToken(): string | null {
  return derivePolicyPushAuthToken("analytics", analyticsPolicySecret());
}

/** True when both Reviews SSO secret and push URL are configured (independent of pause toggle). */
export function isReviewsPolicyTargetConfigured(): boolean {
  return Boolean(reviewsPolicySecret() && resolveReviewsPolicySyncUrl());
}

export function isReviewsPolicySyncConfigured(): boolean {
  if (!getRuntimeSettingsSync().reviewsPolicySyncEnabled) return false;
  return isReviewsPolicyTargetConfigured();
}

export function isAnalyticsPolicySyncConfigured(): boolean {
  if (process.env.ANALYTICS_POLICY_SYNC_ENABLED === "0") return false;
  return Boolean(analyticsPolicySecret() && resolveAnalyticsPolicySyncUrl());
}

type DbLike = Pick<typeof db, "select">;

/**
 * Load only the narrow set of Arena users who could hold staff access for a subscriber app
 * sequentially inside the caller's REPEATABLE READ transaction so version, roles,
 * feature rows, and staff rows come from one atomic Postgres snapshot.
 */
async function loadStaffCandidatesForApp(
  tx: DbLike,
  relevantRoleSlugs: string[],
  featureKeys: readonly string[],
  bootstrapEmails: string[],
): Promise<ArenaStaffCandidate[]> {
  const roleAssignments =
    relevantRoleSlugs.length > 0
      ? await tx
          .select({ userId: userRoles.userId, roleSlug: userRoles.roleSlug })
          .from(userRoles)
          .where(inArray(userRoles.roleSlug, relevantRoleSlugs))
      : [];

  const overrideRows =
    featureKeys.length > 0
      ? await tx
          .select({
            userId: featureUserOverrides.userId,
            featureKey: featureUserOverrides.featureKey,
            effect: featureUserOverrides.effect,
          })
          .from(featureUserOverrides)
          .where(inArray(featureUserOverrides.featureKey, [...featureKeys]))
      : [];

  const adminUsers = await tx
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(
      bootstrapEmails.length > 0
        ? or(
            eq(users.isAdmin, true),
            eq(users.isDeveloper, true),
            eq(users.isCommittee, true),
            sql`lower(${users.email}) IN (${sql.join(
              bootstrapEmails.map((e) => sql`${e}`),
              sql`, `,
            )})`,
          )
        : or(eq(users.isAdmin, true), eq(users.isDeveloper, true), eq(users.isCommittee, true)),
    );

  const userMap = new Map(adminUsers.map((u) => [u.id, u]));
  const missingUserIds = new Set<string>();
  for (const r of roleAssignments) {
    if (!userMap.has(r.userId)) missingUserIds.add(r.userId);
  }
  for (const o of overrideRows) {
    if (!userMap.has(o.userId)) missingUserIds.add(o.userId);
  }

  if (missingUserIds.size > 0) {
    const extraUsers = await tx
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        isAdmin: users.isAdmin,
        isDeveloper: users.isDeveloper,
        isCommittee: users.isCommittee,
        banned: users.banned,
        testExpiresAt: users.testExpiresAt,
      })
      .from(users)
      .where(inArray(users.id, [...missingUserIds]));
    for (const u of extraUsers) userMap.set(u.id, u);
  }

  const rolesByUser = new Map<string, string[]>();
  for (const r of roleAssignments) {
    const list = rolesByUser.get(r.userId) ?? [];
    list.push(r.roleSlug);
    rolesByUser.set(r.userId, list);
  }

  const overridesByUser = new Map<string, Record<string, OverrideEffect>>();
  for (const o of overrideRows) {
    if (o.effect !== "allow" && o.effect !== "deny") continue;
    const rec = overridesByUser.get(o.userId) ?? {};
    rec[o.featureKey] = o.effect;
    overridesByUser.set(o.userId, rec);
  }

  const candidates: ArenaStaffCandidate[] = [];
  for (const u of userMap.values()) {
    candidates.push({
      email: u.email,
      name: u.name,
      isAdmin: u.isAdmin,
      isDeveloper: u.isDeveloper,
      isCommittee: u.isCommittee,
      banned: u.banned,
      testExpiresAt: u.testExpiresAt,
      roleSlugs: rolesByUser.get(u.id) ?? [],
      featureOverrides: overridesByUser.get(u.id) ?? {},
    });
  }
  return candidates;
}

async function buildSignedStaffPolicySnapshot(
  app: "reviews" | "analytics",
  opts?: { bypassCache?: boolean },
): Promise<SignedPolicySnapshotResult | null> {
  const secret = app === "analytics" ? analyticsPolicySecret() : reviewsPolicySecret();
  if (!secret) return null;

  const startEpoch = currentSnapshotEpoch();
  const nowMs = Date.now();
  const cached =
    app === "analytics" ? globalForSync.arenaAnalyticsSnapshotCache : globalForSync.arenaReviewsSnapshotCache;
  if (
    !opts?.bypassCache &&
    cached &&
    cached.epoch === startEpoch &&
    nowMs - cached.cachedAt < SNAPSHOT_CACHE_TTL_MS
  ) {
    return cached.result;
  }

  const bootstrapEmails = bootstrapAdminEmails();
  const featureKeys = app === "analytics" ? ANALYTICS_FEATURE_KEYS : REVIEWS_FEATURE_KEYS;

  const { version, projected } = await db.transaction(
    async (tx) => {
      const [versionRow] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, POLICY_VERSION_KV_KEY)).limit(1);
      const roleRows = await tx.select().from(roles).orderBy(desc(roles.priority), asc(roles.name));
      const featureRows = await tx.select().from(featurePolicies);

      const parsedVersion = versionRow ? Number.parseInt(versionRow.value, 10) : 1;
      const ver = Number.isSafeInteger(parsedVersion) && parsedVersion >= 1 ? parsedVersion : 1;

      const roleList: RoleRecord[] = roleRows.length
        ? roleRows.map((r) => ({
            slug: r.slug,
            name: r.name,
            description: r.description,
            color: r.color,
            isSystem: r.isSystem,
            isSuper: r.isSuper,
            capabilities: r.capabilities ?? [],
            priority: r.priority,
          }))
        : [...DEFAULT_ARENA_ROLES];

      const features: Record<string, FeaturePolicyRecord> = {};
      for (const f of featureRows) {
        features[f.key] = {
          key: f.key,
          mode: isFeatureMode(f.mode) ? f.mode : "enabled",
          audience: normalizeAudienceRule(f.audience),
          startsAt: f.startsAt ? f.startsAt.toISOString() : null,
          endsAt: f.endsAt ? f.endsAt.toISOString() : null,
          message: f.message ?? null,
          navVisible: f.navVisible,
        };
      }

      const relevantRoleSlugs = roleList
        .filter((r) => r.isSuper || r.capabilities.includes("*") || projectCapabilitiesForApp(r.capabilities, app).length > 0)
        .map((r) => r.slug);

      const staffCandidates = await loadStaffCandidatesForApp(tx, relevantRoleSlugs, featureKeys, bootstrapEmails);
      const proj = projectSnapshotForApp({
        app,
        roles: roleList,
        features,
        staffCandidates,
        bootstrapAdminEmails: bootstrapEmails,
      });

      return { version: ver, projected: proj };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  const signed = mintPolicySnapshotToken(
    {
      aud: app,
      version,
      snapshot: projected,
    },
    { secret },
  );
  if (signed && currentSnapshotEpoch() === startEpoch) {
    const entry = { result: signed, cachedAt: Date.now(), epoch: startEpoch };
    if (app === "analytics") globalForSync.arenaAnalyticsSnapshotCache = entry;
    else globalForSync.arenaReviewsSnapshotCache = entry;
  }
  return signed;
}

/** Build and sign the current Reviews PolicySnapshot envelope. */
export async function buildSignedReviewsPolicySnapshot(opts?: { bypassCache?: boolean }): Promise<SignedPolicySnapshotResult | null> {
  return buildSignedStaffPolicySnapshot("reviews", opts);
}

/** Build and sign the current PXL Analytics PolicySnapshot envelope. */
export async function buildSignedAnalyticsPolicySnapshot(opts?: { bypassCache?: boolean }): Promise<SignedPolicySnapshotResult | null> {
  return buildSignedStaffPolicySnapshot("analytics", opts);
}

async function pushPolicyToAppBestEffort(
  app: "reviews" | "analytics",
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const label = app === "analytics" ? "Analytics" : "Reviews";
  if (app === "reviews" && !(await isReviewsPolicySyncEnabled())) {
    return { ok: false, error: "Reviews policy push disabled." };
  }
  if (app === "analytics" && process.env.ANALYTICS_POLICY_SYNC_ENABLED === "0") {
    return { ok: false, error: "Analytics policy push disabled." };
  }

  const url = app === "analytics" ? resolveAnalyticsPolicySyncUrl() : resolveReviewsPolicySyncUrl();
  if (!url) return { ok: false, error: `${label} policy sync URL is not configured.` };

  const pushAuth = app === "analytics" ? analyticsPolicyPushAuthToken() : reviewsPolicyPushAuthToken();
  if (!pushAuth) {
    const secretName = app === "analytics" ? "PXL_ANALYTICS_SSO_SECRET" : "PXL_SSO_SECRET";
    return { ok: false, error: `${secretName} is not configured.` };
  }

  const signed = await buildSignedStaffPolicySnapshot(app, { bypassCache: true });
  if (!signed) return { ok: false, error: "Unable to sign policy snapshot." };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pushAuth}`,
      },
      body: JSON.stringify({ token: signed.token }),
      redirect: "error",
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      cache: "no-store",
    });
    await res.body?.cancel().catch(() => undefined);
    if (!res.ok) {
      return { ok: false, error: `${label} sync returned HTTP ${res.status}.` };
    }
    return { ok: true, version: signed.payload.version };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : `Network error pushing policy to ${label}.` };
  }
}

/** Push the latest signed policy snapshot to Reviews (best-effort, derived push auth, tight timeout, no redirects). */
export async function pushPolicyToReviewsBestEffort(): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  return pushPolicyToAppBestEffort("reviews");
}

/** Push the latest signed policy snapshot to Analytics (best-effort, derived push auth, tight timeout, no redirects). */
export async function pushPolicyToAnalyticsBestEffort(): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  return pushPolicyToAppBestEffort("analytics");
}

/** Best-effort parallel policy push fan-out to configured staff subscriber apps (Reviews & Analytics). */
export async function pushPolicyToSubscribersBestEffort(
  apps: readonly ("reviews" | "analytics")[] = ["reviews", "analytics"],
): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const app of apps) {
    if (app === "reviews" && isReviewsPolicyTargetConfigured()) {
      tasks.push(pushPolicyToReviewsBestEffort());
    } else if (app === "analytics" && isAnalyticsPolicySyncConfigured()) {
      tasks.push(pushPolicyToAnalyticsBestEffort());
    }
  }
  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}

/**
 * Build the public, zero-PII PXL IDE policy snapshot (`roles: []`, no `principals`,
 * ONLY `ide.*` feature policies) inside a single REPEATABLE READ read-only transaction.
 * Optionally signs the snapshot with `PXL_SSO_SECRET` when configured so `apps/ide/server.mjs`
 * can verify authenticity cryptographically.
 */
export async function buildPublicIdePolicySnapshot(opts?: {
  bypassCache?: boolean;
}): Promise<PublicIdePolicySnapshotResult> {
  const startEpoch = currentSnapshotEpoch();
  const nowMs = Date.now();
  const cached = globalForSync.arenaIdeSnapshotCache;
  if (
    !opts?.bypassCache &&
    cached &&
    cached.epoch === startEpoch &&
    nowMs - cached.cachedAt < SNAPSHOT_CACHE_TTL_MS
  ) {
    return cached.result;
  }

  const inflight = globalForSync.arenaIdeSnapshotInflight;
  if (!opts?.bypassCache && inflight && inflight.epoch === startEpoch) {
    return inflight.promise;
  }

  const promise = (async () => {
    const { version, projected } = await db.transaction(
      async (tx) => {
        const now = new Date();
        const [versionRow, protectionRow, featureRows, activeSessionRows, runningIcpcRows] =
          await Promise.all([
            tx
              .select({ value: kv.value })
              .from(kv)
              .where(eq(kv.key, POLICY_VERSION_KV_KEY))
              .limit(1),
            tx
              .select({ value: kv.value })
              .from(kv)
              .where(eq(kv.key, CONTEST_PROTECTION_KV_KEY))
              .limit(1),
            tx
              .select()
              .from(featurePolicies)
              .where(inArray(featurePolicies.key, [...IDE_FEATURE_KEYS])),
            tx
              .select({ id: ideContestSessions.id })
              .from(ideContestSessions)
              .where(
                and(
                  eq(ideContestSessions.status, "active"),
                  lte(ideContestSessions.startsAt, now),
                  gt(ideContestSessions.endsAt, now),
                  or(
                    eq(ideContestSessions.strictMode, true),
                    eq(ideContestSessions.scope, "global"),
                    sql`(${ideContestSessions.restrictions}->>'disableShare')::boolean IS TRUE`,
                  ),
                ),
              )
              .limit(1),
            tx
              .select({ id: icpcContests.id })
              .from(icpcContests)
              .where(and(eq(icpcContests.status, "running"), gt(icpcContests.endsAt, now)))
              .limit(1),
          ]);

        const parsedVersion = versionRow[0] ? Number.parseInt(versionRow[0].value, 10) : 1;
        const ver = Number.isSafeInteger(parsedVersion) && parsedVersion >= 1 ? parsedVersion : 1;

        const features: Record<string, FeaturePolicyRecord> = {};
        for (const f of featureRows) {
          features[f.key] = {
            key: f.key,
            mode: isFeatureMode(f.mode) ? f.mode : "enabled",
            audience: normalizeAudienceRule(f.audience),
            startsAt: f.startsAt ? f.startsAt.toISOString() : null,
            endsAt: f.endsAt ? f.endsAt.toISOString() : null,
            message: f.message ?? null,
            navVisible: f.navVisible,
          };
        }

        const protectionActive =
          protectionRow[0]?.value === "1" || protectionRow[0]?.value === "true";
        const contestCollabLockdown =
          protectionActive || activeSessionRows.length > 0 || runningIcpcRows.length > 0;
        if (contestCollabLockdown) {
          const existing = features["ide.collab"];
          features["ide.collab"] = {
            key: "ide.collab",
            mode: "disabled",
            audience: existing?.audience ?? { type: "all" },
            startsAt: null,
            endsAt: null,
            message:
              "Live collaborative rooms are paused while a monitored contest or Contest Protection Mode is active.",
            navVisible: false,
          };
        }

        const proj = projectSnapshotForApp({
          app: "ide",
          roles: [],
          features,
        });

        return { version: ver, projected: proj };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );

    const issuedAt = Date.now();
    const secret = reviewsPolicySecret();
    const signed = secret
      ? mintPolicySnapshotToken({ aud: "ide", version, issuedAt, snapshot: projected }, { secret })
      : null;
    const etag = signed?.etag ?? snapshotContentEtag({ aud: "ide", version, snapshot: projected });

    const result: PublicIdePolicySnapshotResult = {
      aud: "ide",
      version,
      issuedAt,
      etag,
      snapshot: signed?.payload.snapshot ?? projected,
      token: signed?.token ?? null,
    };

    if (currentSnapshotEpoch() === startEpoch) {
      globalForSync.arenaIdeSnapshotCache = { result, cachedAt: Date.now(), epoch: startEpoch };
    }
    return result;
  })();

  if (!opts?.bypassCache) {
    globalForSync.arenaIdeSnapshotInflight = { epoch: startEpoch, promise };
  }
  try {
    return await promise;
  } finally {
    if (globalForSync.arenaIdeSnapshotInflight?.promise === promise) {
      delete globalForSync.arenaIdeSnapshotInflight;
    }
  }
}
