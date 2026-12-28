import "server-only";
import type { User } from "./auth";
import {
  canUsePolygonFromPolicy,
  CONTEST_POLYGON_CAPABILITIES,
  resolveContestCapabilities,
  VAULT_DELETE_MANAGER_CAPABILITIES,
  VAULT_MANAGE_CAPABILITIES,
  type ContestCapabilities,
} from "./contest-policy-rules";
import { canManageIdeContest } from "./ide-contest";
import { hasAnyCapabilityByUserId, type ArenaPolicy } from "./policy";
import { canCreateTournament } from "./tournaments";

export type { ContestCapabilities };

export type PolicyUserLike = {
  id: string;
  isAdmin?: boolean;
  isDeveloper?: boolean;
  isCommittee?: boolean;
  email?: string;
};

/** Whether a user can open `/contests/vault` and upload, add, or organize Vault problems. */
export async function canManageProblemVault(user: PolicyUserLike | null): Promise<boolean> {
  if (!user) return false;
  return hasAnyCapabilityByUserId(user, VAULT_MANAGE_CAPABILITIES);
}

/**
 * Whether a user can pull Polygon / Problem Vault problems into Tournaments or Mini Divs
 * and preview Vault statements. Controlled via `@pxl/policy`'s `contests.polygon` capability
 * (with backwards-compatible fallback for Vault/ICPC/Tournament managers). Contest-scoped
 * ICPC Polygon sync remains gated by `icpc.problems.edit`.
 */
export async function canUsePolygonProblems(user: PolicyUserLike | null): Promise<boolean> {
  if (!user) return false;
  return hasAnyCapabilityByUserId(user, CONTEST_POLYGON_CAPABILITIES);
}

/** Whether a user can delete any entry in the Problem Vault (not just their own uploads). */
export async function canDeleteAnyVaultProblem(user: PolicyUserLike | null): Promise<boolean> {
  if (!user) return false;
  return hasAnyCapabilityByUserId(user, VAULT_DELETE_MANAGER_CAPABILITIES);
}

/**
 * Resolve all contest creation, Polygon/Vault, and organizer tool permissions in one call.
 * Reused across `/contests`, `/minidiv`, and contest creation/management flows.
 */
export async function getContestCapabilities(
  user: User | null,
  policy: ArenaPolicy,
  gates: {
    icpcWritable: boolean;
    tournamentsWritable: boolean;
    minidivWritable: boolean;
  },
): Promise<ContestCapabilities> {
  if (!user) {
    return resolveContestCapabilities({
      signedIn: false,
      hasCfHandle: false,
      can: policy.can,
      ...gates,
      canManageIcpc: false,
      canCreateTournament: false,
      canProctorIde: false,
    });
  }

  const canManageIcpc = policy.can("icpc.manage");
  const canCreateIcpc = Boolean(gates.icpcWritable && canManageIcpc);
  const canCreateMinidiv = Boolean(
    gates.minidivWritable && (user.cfHandle || canUsePolygonFromPolicy(policy.can)),
  );
  const canMakeTourney = !gates.tournamentsWritable
    ? false
    : policy.can("tournaments.manage")
      ? true
      : await canCreateTournament(user);
  const canProctorIde =
    canCreateMinidiv || canMakeTourney || canCreateIcpc ? await canManageIdeContest(user) : false;

  return resolveContestCapabilities({
    signedIn: true,
    hasCfHandle: Boolean(user.cfHandle),
    can: policy.can,
    ...gates,
    canManageIcpc,
    canCreateTournament: canMakeTourney,
    canProctorIde,
  });
}
