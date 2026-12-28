import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ADMIN_GROUPS, ADMIN_TABS } from "@/components/sections";
import {
  ADMIN_TAB_CAPABILITY,
  adminPanelLabel,
  allowedAdminSections,
  allowedAdminTabMap,
  ARENA_FEATURES,
  DEFAULT_ARENA_ROLES,
  isArenaCapability,
  validateRoleChange,
  type ArenaCapability,
  type ArenaFeatureKey,
} from "./policy-catalog";
import { evaluatePolicy, isCrossAppCapability } from "@pxl/policy";

describe("Arena policy catalog & per-tab gating", () => {
  it("maps every tab in ADMIN_TABS to a valid ArenaCapability", () => {
    for (const [section, tabs] of Object.entries(ADMIN_TABS)) {
      const capMap = ADMIN_TAB_CAPABILITY[section];
      assert.ok(capMap, `missing ADMIN_TAB_CAPABILITY entry for section "${section}"`);
      for (const tab of tabs) {
        const cap = capMap[tab.id];
        assert.ok(cap, `missing capability mapping for /admin?section=${section}&tab=${tab.id}`);
        assert.ok(isArenaCapability(cap), `invalid capability "${cap}" for ${section}.${tab.id}`);
      }
    }
  });

  it("defines valid capabilities for every built-in chapter role preset", () => {
    const slugs = new Set<string>();
    for (const role of DEFAULT_ARENA_ROLES) {
      assert.ok(!slugs.has(role.slug), `duplicate preset slug: ${role.slug}`);
      slugs.add(role.slug);
      for (const cap of role.capabilities) {
        assert.ok(cap === "*" || isCrossAppCapability(cap), `invalid capability "${cap}" in role "${role.slug}"`);
      }
    }
    for (const expected of ["admin", "head-of-training", "committee", "moderator", "icpc-director", "icpc-judge", "team-coach", "developer", "balloon-runner"]) {
      assert.ok(slugs.has(expected), `expected chapter role preset "${expected}"`);
    }
  });

  it("evaluates role presets with least-privilege tab access and canonical admin sections", () => {
    const snapshot = { roles: [...DEFAULT_ARENA_ROLES], features: {} };
    const validGroupSections = new Set(ADMIN_GROUPS.flatMap((g) => g.items.map((s) => s.id)));

    const mod = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
      signedIn: true,
      roles: ["moderator"],
    });
    assert.equal(mod.can("admin.members"), true);
    assert.equal(mod.can("club.games"), true);
    assert.equal(mod.can("admin.feedback"), true);
    assert.equal(mod.can("policy.manage"), false);
    assert.equal(mod.can("admin.members.roles"), false);
    assert.equal(mod.can("admin.data"), false);
    assert.deepEqual(allowedAdminTabMap(mod).people, ["members", "tle"]);
    assert.deepEqual(allowedAdminTabMap(mod).club, ["contests", "games"]);
    assert.equal(adminPanelLabel(mod), "moderator tools");

    const committee = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
      signedIn: true,
      roles: ["committee"],
    });
    assert.equal(committee.can("club.announcements"), true);
    assert.equal(committee.can("tournaments.manage"), true);

    const head = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
      signedIn: true,
      roles: ["head-of-training"],
    });
    assert.equal(head.can("club.announcements"), true);
    assert.equal(head.can("tournaments.manage"), true);

    for (const slug of ["icpc-director", "balloon-runner", "team-coach"]) {
      const p = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
        signedIn: true,
        roles: [slug],
      });
      assert.deepEqual(allowedAdminSections(p), [], `${slug} should not get /admin panel sections`);
      assert.equal(adminPanelLabel(p), null, `${slug} should not see Admin Panel link`);
    }

    for (const role of DEFAULT_ARENA_ROLES) {
      const p = evaluatePolicy<ArenaCapability, ArenaFeatureKey>(snapshot, ARENA_FEATURES, {
        signedIn: true,
        roles: [role.slug],
      });
      for (const sec of allowedAdminSections(p)) {
        assert.ok(validGroupSections.has(sec), `allowedAdminSections returned unknown section "${sec}" for role "${role.slug}"`);
      }
    }
  });

  it("enforces super-admin protection and self-demotion guard in validateRoleChange", () => {
    assert.equal(
      validateRoleChange({
        actorId: "u1",
        targetUserId: "u1",
        actorIsSuper: true,
        targetHadSuper: true,
        targetWillHaveSuper: false,
      }).ok,
      false,
      "super-admin cannot remove their own super role",
    );

    assert.equal(
      validateRoleChange({
        actorId: "u1",
        targetUserId: "u2",
        actorIsSuper: false,
        targetHadSuper: true,
        targetWillHaveSuper: true,
      }).ok,
      false,
      "non-super cannot edit an existing super-admin's roles",
    );

    assert.equal(
      validateRoleChange({
        actorId: "u1",
        targetUserId: "u2",
        actorIsSuper: false,
        targetHadSuper: false,
        targetWillHaveSuper: true,
      }).ok,
      false,
      "non-super cannot grant a super role",
    );

    assert.equal(
      validateRoleChange({
        actorId: "u1",
        targetUserId: "u2",
        actorIsSuper: false,
        targetHadSuper: false,
        targetWillHaveSuper: false,
      }).ok,
      true,
      "non-super with admin.members.roles can assign non-super roles to non-super users",
    );
  });
});
