// Pure contest & Problem Vault permission rules shared across /contests, /contests/vault,
// /minidiv, /tournaments, /icpc, and their server actions/API routes.

import type { ArenaCapability } from "./policy-catalog";

/** Capabilities that allow full Problem Vault management (open /contests/vault, upload, add links, delete). */
export const VAULT_MANAGE_CAPABILITIES = [
  "vault.manage",
  "icpc.manage",
  "icpc.problems.edit",
  "tournaments.manage",
] as const satisfies readonly ArenaCapability[];

/**
 * Capabilities that allow pulling Polygon / Problem Vault problems into Tournaments and
 * Mini Divs and previewing Vault statements. Includes `contests.polygon` so admins can grant
 * Polygon/Vault pulling independently without granting full Vault deletion or ICPC/tournament
 * admin access. Contest-scoped ICPC Polygon sync stays gated by `icpc.problems.edit`.
 */
export const CONTEST_POLYGON_CAPABILITIES = [
  "contests.polygon",
  ...VAULT_MANAGE_CAPABILITIES,
] as const satisfies readonly ArenaCapability[];

/** Capabilities that allow deleting another uploader's entry in the Problem Vault. */
export const VAULT_DELETE_MANAGER_CAPABILITIES = [
  "vault.manage",
  "icpc.manage",
  "tournaments.manage",
] as const satisfies readonly ArenaCapability[];

/** Capabilities that unlock backup judge launchpads (DOMjudge / PC²). */
export const BACKUP_JUDGE_CAPABILITIES = [
  "judge.access",
  "policy.manage",
] as const satisfies readonly ArenaCapability[];

export type CapabilityChecker = (cap: ArenaCapability) => boolean;

export function canManageVaultFromPolicy(can: CapabilityChecker): boolean {
  return VAULT_MANAGE_CAPABILITIES.some((cap) => can(cap));
}

export function canUsePolygonFromPolicy(can: CapabilityChecker): boolean {
  return CONTEST_POLYGON_CAPABILITIES.some((cap) => can(cap));
}

export function canDeleteAnyVaultProblemFromPolicy(can: CapabilityChecker): boolean {
  return VAULT_DELETE_MANAGER_CAPABILITIES.some((cap) => can(cap));
}

export function canAccessBackupJudgesFromPolicy(can: CapabilityChecker): boolean {
  return BACKUP_JUDGE_CAPABILITIES.some((cap) => can(cap));
}

export type ContestCapabilities = {
  canCreateMinidiv: boolean;
  canCreateTournament: boolean;
  canCreateIcpc: boolean;
  canCreateAny: boolean;
  canUsePolygon: boolean;
  canManageVault: boolean;
  canManageIcpc: boolean;
  canManageTournaments: boolean;
  canManageSeatMaps: boolean;
  canAccessBackupJudges: boolean;
  canProctorIde: boolean;
  hasOrganizerTools: boolean;
};

export function resolveContestCapabilities(input: {
  signedIn: boolean;
  hasCfHandle: boolean;
  can: CapabilityChecker;
  icpcWritable: boolean;
  tournamentsWritable: boolean;
  minidivWritable: boolean;
  canManageIcpc: boolean;
  canCreateTournament: boolean;
  canProctorIde: boolean;
}): ContestCapabilities {
  if (!input.signedIn) {
    return {
      canCreateMinidiv: false,
      canCreateTournament: false,
      canCreateIcpc: false,
      canCreateAny: false,
      canUsePolygon: false,
      canManageVault: false,
      canManageIcpc: false,
      canManageTournaments: false,
      canManageSeatMaps: false,
      canAccessBackupJudges: false,
      canProctorIde: false,
      hasOrganizerTools: false,
    };
  }

  const canManageVault = canManageVaultFromPolicy(input.can);
  const canUsePolygon = canUsePolygonFromPolicy(input.can);
  const canManageTournaments = input.can("tournaments.manage");
  const canAccessBackupJudges = canAccessBackupJudgesFromPolicy(input.can);
  const canManageSeatMaps = input.canManageIcpc;

  // Polygon Mini Divs do not require a Codeforces handle; Codeforces Mini Divs do.
  const canCreateMinidiv = Boolean(input.minidivWritable && (input.hasCfHandle || canUsePolygon));
  const canCreateTournament = Boolean(input.tournamentsWritable && input.canCreateTournament);
  const canCreateIcpc = Boolean(input.icpcWritable && input.canManageIcpc);

  return {
    canCreateMinidiv,
    canCreateTournament,
    canCreateIcpc,
    canCreateAny: canCreateMinidiv || canCreateTournament || canCreateIcpc,
    canUsePolygon,
    canManageVault,
    canManageIcpc: input.canManageIcpc,
    canManageTournaments,
    canManageSeatMaps,
    canAccessBackupJudges,
    canProctorIde: input.canProctorIde,
    hasOrganizerTools: canManageVault || canManageSeatMaps || canAccessBackupJudges,
  };
}
