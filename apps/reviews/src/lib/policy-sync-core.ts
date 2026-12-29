import {
  PolicySyncController,
  resolveArenaPolicySnapshotUrlForApp,
  type DurablePolicyStore,
  type FetchLike,
  type PersistedPolicyRow,
  type PersistedPolicyWriteRow,
  type PolicySnapshotState,
  type PolicySyncControllerOptions,
  type PolicySyncStatus,
  type SyncSource,
} from "@pxl/policy/sync";

export {
  PolicySyncController,
  type DurablePolicyStore,
  type FetchLike,
  type PersistedPolicyRow,
  type PersistedPolicyWriteRow,
  type PolicySnapshotState,
  type PolicySyncControllerOptions,
  type PolicySyncStatus,
  type SyncSource,
};

/** Validate and resolve Arena's `/api/policy/snapshot?app=reviews` endpoint (SSRF-safe). */
export function resolveArenaPolicySnapshotUrl(opts?: {
  explicitUrl?: string;
  arenaBaseUrl?: string;
  nodeEnv?: string;
}): string | null {
  return resolveArenaPolicySnapshotUrlForApp("reviews", opts);
}
