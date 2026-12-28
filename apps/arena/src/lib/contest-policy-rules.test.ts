import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluatePolicy, type RoleRecord } from "@pxl/policy";
import {
  canAccessBackupJudgesFromPolicy,
  canDeleteAnyVaultProblemFromPolicy,
  canManageVaultFromPolicy,
  canUsePolygonFromPolicy,
  resolveContestCapabilities,
} from "./contest-policy-rules";
import { ARENA_FEATURES, DEFAULT_ARENA_ROLES, type ArenaCapability, type ArenaFeatureKey } from "./policy-catalog";

function evalRoles(roles: string[], extraRoles: RoleRecord[] = []) {
  return evaluatePolicy<ArenaCapability, ArenaFeatureKey>(
    { roles: [...DEFAULT_ARENA_ROLES, ...extraRoles], features: {} },
    ARENA_FEATURES,
    { signedIn: true, roles },
  );
}

describe("Unified contest & Problem Vault policy rules", () => {
  it("grants Polygon pulling independently via contests.polygon without full Vault CRUD or ICPC admin", () => {
    const setterRole: RoleRecord = {
      slug: "polygon-setter",
      name: "Polygon Setter",
      description: "Can pull Polygon/Vault problems into Mini Divs and brackets",
      color: "bg-acm text-white",
      isSystem: false,
      isSuper: false,
      capabilities: ["contests.polygon"],
      priority: 25,
    };
    const p = evalRoles(["polygon-setter"], [setterRole]);

    assert.equal(canUsePolygonFromPolicy(p.can), true);
    assert.equal(canManageVaultFromPolicy(p.can), false);
    assert.equal(canDeleteAnyVaultProblemFromPolicy(p.can), false);
    assert.equal(canAccessBackupJudgesFromPolicy(p.can), false);

    const caps = resolveContestCapabilities({
      signedIn: true,
      hasCfHandle: false,
      can: p.can,
      icpcWritable: true,
      tournamentsWritable: true,
      minidivWritable: true,
      canManageIcpc: false,
      canCreateTournament: false,
      canProctorIde: false,
    });
    assert.equal(caps.canUsePolygon, true);
    assert.equal(caps.canManageVault, false);
    assert.equal(caps.canCreateMinidiv, true, "Polygon-enabled host without CF handle can create a Polygon Mini Div");
    assert.equal(caps.hasOrganizerTools, false);
  });

  it("grants full Problem Vault management via vault.manage (and implies Polygon pull)", () => {
    const vaultRole: RoleRecord = {
      slug: "vault-curator",
      name: "Vault Curator",
      description: "Manages Problem Vault entries",
      color: "bg-grape text-white",
      isSystem: false,
      isSuper: false,
      capabilities: ["vault.manage"],
      priority: 35,
    };
    const p = evalRoles(["vault-curator"], [vaultRole]);

    assert.equal(canManageVaultFromPolicy(p.can), true);
    assert.equal(canUsePolygonFromPolicy(p.can), true);
    assert.equal(canDeleteAnyVaultProblemFromPolicy(p.can), true);
    assert.equal(canAccessBackupJudgesFromPolicy(p.can), false);

    const caps = resolveContestCapabilities({
      signedIn: true,
      hasCfHandle: true,
      can: p.can,
      icpcWritable: true,
      tournamentsWritable: true,
      minidivWritable: true,
      canManageIcpc: false,
      canCreateTournament: false,
      canProctorIde: false,
    });
    assert.equal(caps.canManageVault, true);
    assert.equal(caps.hasOrganizerTools, true);
    assert.equal(caps.canManageSeatMaps, false);
    assert.equal(caps.canAccessBackupJudges, false);
  });

  it("preserves backwards compatibility for legacy staff roles without explicit vault/polygon keys", () => {
    const legacyRoles: RoleRecord[] = [
      {
        slug: "legacy-judge",
        name: "Legacy Judge",
        description: "Pre-migration role with only icpc.problems.edit",
        color: "bg-signal text-white",
        isSystem: false,
        isSuper: false,
        capabilities: ["icpc.problems.edit"],
        priority: 40,
      },
      {
        slug: "legacy-tourney",
        name: "Legacy Tourney",
        description: "Pre-migration role with only tournaments.manage",
        color: "bg-grape text-white",
        isSystem: false,
        isSuper: false,
        capabilities: ["tournaments.manage"],
        priority: 40,
      },
    ];

    const judgeP = evalRoles(["legacy-judge"], legacyRoles);
    assert.equal(canManageVaultFromPolicy(judgeP.can), true);
    assert.equal(canUsePolygonFromPolicy(judgeP.can), true);
    assert.equal(canDeleteAnyVaultProblemFromPolicy(judgeP.can), false);

    const tourneyP = evalRoles(["legacy-tourney"], legacyRoles);
    assert.equal(canManageVaultFromPolicy(tourneyP.can), true);
    assert.equal(canUsePolygonFromPolicy(tourneyP.can), true);
    assert.equal(canDeleteAnyVaultProblemFromPolicy(tourneyP.can), true);
  });

  it("grants expected defaults on built-in staff presets and denies regular members and guests", () => {
    for (const slug of ["admin", "head-of-training", "committee", "icpc-director", "icpc-judge"]) {
      const p = evalRoles([slug]);
      assert.equal(canManageVaultFromPolicy(p.can), true, `${slug} should manage vault`);
      assert.equal(canUsePolygonFromPolicy(p.can), true, `${slug} should pull Polygon`);
      assert.equal(
        canDeleteAnyVaultProblemFromPolicy(p.can),
        slug !== "icpc-judge",
        `${slug} cross-user delete permission mismatch`,
      );
    }

    const member = evalRoles([]);
    assert.equal(canUsePolygonFromPolicy(member.can), false);
    assert.equal(canManageVaultFromPolicy(member.can), false);

    const memberCaps = resolveContestCapabilities({
      signedIn: true,
      hasCfHandle: true,
      can: member.can,
      icpcWritable: true,
      tournamentsWritable: true,
      minidivWritable: true,
      canManageIcpc: false,
      canCreateTournament: false,
      canProctorIde: false,
    });
    assert.equal(memberCaps.canCreateMinidiv, true);
    assert.equal(memberCaps.canCreateAny, true);
    assert.equal(memberCaps.canUsePolygon, false);
    assert.equal(memberCaps.hasOrganizerTools, false);

    const guestCaps = resolveContestCapabilities({
      signedIn: false,
      hasCfHandle: false,
      can: member.can,
      icpcWritable: true,
      tournamentsWritable: true,
      minidivWritable: true,
      canManageIcpc: true,
      canCreateTournament: true,
      canProctorIde: true,
    });
    assert.equal(guestCaps.canCreateAny, false);
    assert.equal(guestCaps.hasOrganizerTools, false);
  });

  it("respects read-only / disabled feature gates in resolveContestCapabilities", () => {
    const admin = evalRoles(["admin"]);
    const caps = resolveContestCapabilities({
      signedIn: true,
      hasCfHandle: true,
      can: admin.can,
      icpcWritable: false,
      tournamentsWritable: false,
      minidivWritable: false,
      canManageIcpc: true,
      canCreateTournament: true,
      canProctorIde: true,
    });
    assert.equal(caps.canCreateIcpc, false);
    assert.equal(caps.canCreateTournament, false);
    assert.equal(caps.canCreateMinidiv, false);
    assert.equal(caps.canCreateAny, false);
    assert.equal(caps.hasOrganizerTools, true);
  });
});
