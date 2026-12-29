import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, policySyncCache } from "@/db";
import type { PolicySnapshot } from "@pxl/policy";
import { derivePolicyPushAuthToken, normalizeSecret } from "@pxl/policy/tokens";
import { bustTag } from "./cache";
import {
  PolicySyncController,
  resolveArenaPolicySnapshotUrl,
  type PolicySyncStatus,
} from "./policy-sync-core";

const REVIEWS_APP_KEY = "reviews";
const POLICY_TAG = "policy";

function syncSecret(): string | null {
  if (process.env.POLICY_SYNC_MODE === "local") return null;
  return normalizeSecret(process.env.PXL_SSO_SECRET);
}

export function reviewsPolicyPushAuthToken(): string | null {
  return derivePolicyPushAuthToken("reviews", syncSecret());
}

export function arenaPolicyAdminUrl(): string {
  const origin = (process.env.NEXT_PUBLIC_ARENA_URL?.trim() || "https://arena.psutacm.com").replace(/\/+$/, "");
  return `${origin}/admin?section=policy&app=reviews`;
}

const globalForSync = globalThis as unknown as { reviewsPolicySync?: PolicySyncController };

function getController(): PolicySyncController {
  if (!globalForSync.reviewsPolicySync) {
    globalForSync.reviewsPolicySync = new PolicySyncController({
      aud: REVIEWS_APP_KEY,
      secret: syncSecret,
      snapshotUrl: () => resolveArenaPolicySnapshotUrl(),
      store: {
        async read() {
          const [row] = await db
            .select()
            .from(policySyncCache)
            .where(eq(policySyncCache.app, REVIEWS_APP_KEY))
            .limit(1);
          if (!row) return null;
          return {
            version: row.version,
            etag: row.etag,
            token: row.token,
            syncedAt: row.syncedAt,
          };
        },
        async write(row) {
          await db
            .insert(policySyncCache)
            .values({
              app: REVIEWS_APP_KEY,
              version: row.version,
              etag: row.etag,
              token: row.token,
              syncedAt: row.syncedAt,
            })
            .onConflictDoUpdate({
              target: policySyncCache.app,
              set: {
                version: row.version,
                etag: row.etag,
                token: row.token,
                syncedAt: row.syncedAt,
              },
              setWhere: sql`${policySyncCache.version} <= ${row.version}`,
            });
        },
      },
      onUpdated: () => {
        bustTag(POLICY_TAG);
      },
    });
  }
  return globalForSync.reviewsPolicySync;
}

/** Return the verified synced PolicySnapshot from L1/L2 (or null when standalone / cold-boot offline). */
export async function getSyncedPolicySnapshot(): Promise<PolicySnapshot | null> {
  return getController().getSnapshot();
}

/** Apply a signed snapshot token pushed from Arena (`POST /api/policy/sync`). */
export async function applyPushedPolicyToken(token: string) {
  return getController().applyPushedToken(token);
}

/** Force an immediate pull from Arena (Admin "Sync now" button). */
export async function forceSyncPolicyFromArena() {
  return getController().forceRefresh();
}

/** Return current sync telemetry for the Reviews `/admin/policy` banner. */
export async function getPolicySyncStatus(): Promise<PolicySyncStatus & { arenaAdminUrl: string }> {
  const status = await getController().getStatus();
  return {
    ...status,
    arenaAdminUrl: arenaPolicyAdminUrl(),
  };
}
