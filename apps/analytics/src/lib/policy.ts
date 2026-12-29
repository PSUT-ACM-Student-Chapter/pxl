import "server-only";
import { eq, lte } from "drizzle-orm";
import type { PolicySnapshot } from "@pxl/policy";
import {
  PolicySyncController,
  resolveArenaPolicySnapshotUrlForApp,
  type PolicySyncStatus,
} from "@pxl/policy/sync";
import { derivePolicyPushAuthToken } from "@pxl/policy/tokens";
import { db, isDatabaseConfigured, policySyncCache } from "@/db";
import {
  evaluateAnalyticsAccessFromSnapshot,
  type ResolvedAnalyticsAccess,
} from "./policy-eval";
import { analyticsSsoSecret, arenaPublicUrl } from "./sso";

export { evaluateAnalyticsAccessFromSnapshot, type ResolvedAnalyticsAccess };

const RAM_TTL_MS = 30_000;
const PULL_TIMEOUT_MS = 3_500;
const MAX_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000;

export type CachedPolicyState = {
  version: number;
  etag: string;
  snapshot: PolicySnapshot;
  fetchedAt: number;
};

const globalForPolicy = globalThis as unknown as {
  analyticsPolicySync?: PolicySyncController;
};

function resolveArenaPolicyPullUrl(): string | null {
  const explicitSnapshot = process.env.ARENA_POLICY_SNAPSHOT_URL?.trim();
  const internalBase = process.env.ARENA_INTERNAL_URL?.trim();
  const explicitUrl = explicitSnapshot || (internalBase ? `${internalBase.replace(/\/+$/, "")}/api/policy/snapshot` : null);
  return resolveArenaPolicySnapshotUrlForApp("analytics", {
    explicitUrl,
    arenaBaseUrl: arenaPublicUrl(),
    nodeEnv: process.env.NODE_ENV,
  });
}

export function analyticsPolicyPushAuthToken(): string | null {
  return derivePolicyPushAuthToken("analytics", analyticsSsoSecret());
}

function getController(): PolicySyncController {
  if (!globalForPolicy.analyticsPolicySync) {
    globalForPolicy.analyticsPolicySync = new PolicySyncController({
      aud: "analytics",
      secret: analyticsSsoSecret,
      snapshotUrl: resolveArenaPolicyPullUrl,
      freshTtlMs: RAM_TTL_MS,
      fetchTimeoutMs: PULL_TIMEOUT_MS,
      pullMaxAgeMs: MAX_SNAPSHOT_AGE_MS,
      store: {
        async read() {
          if (!isDatabaseConfigured()) return null;
          const [row] = await db
            .select()
            .from(policySyncCache)
            .where(eq(policySyncCache.id, "default"))
            .limit(1);
          if (!row) return null;
          return {
            version: row.version,
            etag: row.etag,
            snapshot: row.snapshot,
            syncedAt: row.syncedAt,
          };
        },
        async write(row) {
          if (!isDatabaseConfigured()) return;
          const etag = row.etag ?? `v${row.version}`;
          await db
            .insert(policySyncCache)
            .values({
              id: "default",
              version: row.version,
              etag,
              snapshot: row.snapshot,
              syncedAt: row.syncedAt,
            })
            .onConflictDoUpdate({
              target: policySyncCache.id,
              set: {
                version: row.version,
                etag,
                snapshot: row.snapshot,
                syncedAt: row.syncedAt,
              },
              setWhere: lte(policySyncCache.version, row.version),
            });
        },
      },
    });
  }
  return globalForPolicy.analyticsPolicySync;
}

/** Load the active synced Analytics PolicySnapshot (3-tier: RAM -> Postgres cache -> Arena pull/push). */
export async function getSyncedAnalyticsPolicy(opts: { forceRefresh?: boolean } = {}): Promise<CachedPolicyState | null> {
  const ctrl = getController();
  if (opts.forceRefresh) {
    await ctrl.forceRefresh();
  }
  const state = await ctrl.getSnapshotState();
  if (!state) return null;
  return {
    version: state.version,
    etag: state.etag,
    snapshot: state.snapshot,
    fetchedAt: state.syncedAt ?? state.issuedAt,
  };
}

/** Apply a signed policy snapshot token pushed directly from Arena (`POST /api/policy/sync`). */
export async function applyPushedAnalyticsPolicyToken(token: string) {
  return getController().applyPushedToken(token);
}

/** Return current sync telemetry for Analytics policy sync. */
export async function getAnalyticsPolicySyncStatus(): Promise<PolicySyncStatus> {
  return getController().getStatus();
}

/**
 * Evaluate a signed-in staff user's capabilities & feature flags against the centrally synced
 * Arena PolicySnapshot. Fails closed if central policy is synced and the user was revoked.
 */
export async function resolveAnalyticsAccess(
  email: string,
  ssoIsSuper: boolean,
  opts: { forceRefresh?: boolean } = {},
): Promise<ResolvedAnalyticsAccess> {
  const synced = await getSyncedAnalyticsPolicy(opts);
  return evaluateAnalyticsAccessFromSnapshot(email, ssoIsSuper, synced);
}
