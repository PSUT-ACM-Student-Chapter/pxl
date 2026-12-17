import { and, eq, isNull } from "drizzle-orm";
import { db, users } from "@/db";
import { hasAnyIcpcPermission } from "@/lib/icpc";
import { verifyRunnerShareRef } from "@/lib/icpc-runner-invite";
import type { IcpcRunnerInviteConfig } from "@/lib/icpc-runner-utils";

export type VerifiedRunnerSharer = {
  id: string;
  /** Safe display label for the join confirmation card (never exposes raw email). */
  publicName: string;
  /** Internal staff audit log attribution label. */
  auditName: string;
};

/**
 * Verify an HMAC-signed `?ref=<userId>.<sig>` referral token for audit attribution.
 * Never grants permissions — verifies signature against `(contestId, config.code, userId)`
 * before querying the database, blocks self-referral case-insensitively, and verifies the
 * sharer still holds permission to share under the contest's current `runnerAccess` policy.
 */
export async function resolveVerifiedRunnerSharer(
  contestId: string,
  rawRef: string | null | undefined,
  joiningUserId: string,
  config: IcpcRunnerInviteConfig | null,
): Promise<VerifiedRunnerSharer | null> {
  if (!config || !config.code) return null;

  const verifiedUserId = verifyRunnerShareRef(contestId, config.code, rawRef);
  if (!verifiedUserId || verifiedUserId === joiningUserId.trim().toLowerCase()) {
    return null;
  }

  const [sharer] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      cfHandle: users.cfHandle,
      kind: users.kind,
      batch: users.batch,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
    })
    .from(users)
    .where(and(eq(users.id, verifiedUserId), eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);

  if (!sharer) return null;

  const allowedCaps =
    config.runnerAccess === "managers_only"
      ? (["icpc.manage", "icpc.balloons.manage"] as const)
      : (["icpc.manage", "icpc.balloons.manage", "icpc.balloons.run"] as const);

  const canShare = await hasAnyIcpcPermission(sharer, allowedCaps, contestId);
  if (!canShare) return null;

  const trimmedName = sharer.name?.trim();
  return {
    id: sharer.id,
    publicName: trimmedName || "Contest Staff",
    auditName: trimmedName || sharer.email,
  };
}
