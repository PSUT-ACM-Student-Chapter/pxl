import "server-only";
import { eq, lte } from "drizzle-orm";
import { resolvePolicySyncUrl, type PolicySnapshot } from "@pxl/policy";
import { derivePolicyPullAuthToken, verifyPolicySnapshotToken } from "@pxl/policy/tokens";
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

type CachedPolicyState = {
  version: number;
  etag: string;
  snapshot: PolicySnapshot;
  fetchedAt: number;
};

const globalForPolicy = globalThis as unknown as {
  analyticsPolicyRam?: CachedPolicyState;
  analyticsPolicyInflight?: Promise<CachedPolicyState | null>;
};

function resolveArenaPolicyPullUrl(): string | null {
  const internalBase = process.env.ARENA_INTERNAL_URL?.trim();
  const explicitInternal = internalBase ? `${internalBase.replace(/\/+$/, "")}/api/policy/snapshot` : null;
  return resolvePolicySyncUrl({
    explicitUrl: explicitInternal,
    baseUrl: arenaPublicUrl(),
    expectedPath: "/api/policy/snapshot",
    requiredQuery: { app: "analytics" },
    nodeEnv: process.env.NODE_ENV,
  });
}

async function pullPolicyFromArena(current?: CachedPolicyState | null): Promise<CachedPolicyState | null> {
  const secret = analyticsSsoSecret();
  if (!secret) return null;
  const pullToken = derivePolicyPullAuthToken("analytics", secret);
  if (!pullToken) return null;

  const url = resolveArenaPolicyPullUrl();
  if (!url) return null;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${pullToken}`,
        ...(current?.etag ? { "If-None-Match": current.etag } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
      cache: "no-store",
    });

    if (res.status === 304 && current) {
      const refreshed = { ...current, fetchedAt: Date.now() };
      globalForPolicy.analyticsPolicyRam = refreshed;
      return refreshed;
    }
    if (!res.ok) return null;

    const json = (await res.json()) as { token?: unknown };
    if (typeof json.token !== "string") return null;

    const verified = verifyPolicySnapshotToken(json.token, {
      secret,
      expectedAud: "analytics",
      minVersion: current?.version ?? 0,
      maxAgeMs: MAX_SNAPSHOT_AGE_MS,
    });
    if (!verified) return null;

    const state: CachedPolicyState = {
      version: verified.version,
      etag: res.headers.get("etag") ?? `v${verified.version}`,
      snapshot: verified.snapshot,
      fetchedAt: Date.now(),
    };

    if (isDatabaseConfigured()) {
      await db
        .insert(policySyncCache)
        .values({
          id: "default",
          version: state.version,
          etag: state.etag,
          snapshot: state.snapshot,
          syncedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: policySyncCache.id,
          set: {
            version: state.version,
            etag: state.etag,
            snapshot: state.snapshot,
            syncedAt: new Date(),
          },
          setWhere: lte(policySyncCache.version, state.version),
        })
        .catch(() => {});
    }

    globalForPolicy.analyticsPolicyRam = state;
    return state;
  } catch {
    return null;
  }
}

/** Load the active synced Analytics PolicySnapshot (3-tier: RAM -> Postgres cache -> Arena pull). */
export async function getSyncedAnalyticsPolicy(opts: { forceRefresh?: boolean } = {}): Promise<CachedPolicyState | null> {
  const now = Date.now();
  const ram = globalForPolicy.analyticsPolicyRam;
  if (!opts.forceRefresh && ram && now - ram.fetchedAt < RAM_TTL_MS) {
    return ram;
  }

  if (globalForPolicy.analyticsPolicyInflight) {
    return globalForPolicy.analyticsPolicyInflight;
  }

  const work = (async () => {
    let dbCached: CachedPolicyState | null = ram ?? null;
    if (!dbCached && isDatabaseConfigured()) {
      try {
        const [row] = await db.select().from(policySyncCache).where(eq(policySyncCache.id, "default")).limit(1);
        if (row) {
          dbCached = {
            version: row.version,
            etag: row.etag,
            snapshot: row.snapshot,
            fetchedAt: row.syncedAt.getTime(),
          };
        }
      } catch {
        // Ignore DB read errors during cold start.
      }
    }

    const pulled = await pullPolicyFromArena(dbCached);
    if (pulled) return pulled;

    if (dbCached) {
      globalForPolicy.analyticsPolicyRam = { ...dbCached, fetchedAt: Date.now() };
      return globalForPolicy.analyticsPolicyRam;
    }
    return null;
  })();

  globalForPolicy.analyticsPolicyInflight = work;
  try {
    return await work;
  } finally {
    if (globalForPolicy.analyticsPolicyInflight === work) {
      delete globalForPolicy.analyticsPolicyInflight;
    }
  }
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
