export type ClusterNodeRole = "cloud_primary" | "cloud_replica" | "lan_contest" | "worker";

/**
 * Pure scope check helper: verify whether a node's `scopedContestId` allows access
 * to `requestedContestId` and whether `requireWrite` is permitted for `role`.
 */
export function isNodeAccessPermitted(params: {
  role: ClusterNodeRole;
  scopedContestId: string | null;
  requestedContestId: string | null | undefined;
  requireWrite?: boolean;
}): boolean {
  if (params.scopedContestId) {
    if (!params.requestedContestId || params.requestedContestId !== params.scopedContestId) {
      return false;
    }
  }
  if (params.requireWrite && params.role === "worker") {
    return false;
  }
  return true;
}
