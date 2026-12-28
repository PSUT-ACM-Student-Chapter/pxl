import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PolicySnapshot } from "@pxl/policy";
import { evaluateAnalyticsAccessFromSnapshot } from "./policy-eval";

const SAMPLE_SNAPSHOT: PolicySnapshot = {
  roles: [
    {
      slug: "admin",
      name: "Admin",
      description: "Super",
      color: "bg-console text-paper",
      isSystem: true,
      isSuper: true,
      capabilities: ["*"],
      priority: 100,
    },
    {
      slug: "committee",
      name: "Committee",
      description: "Dashboards",
      color: "bg-acm text-white",
      isSystem: true,
      isSuper: false,
      capabilities: ["analytics.view", "analytics.dashboards"],
      priority: 50,
    },
  ],
  features: {
    "analytics.sql_lab": {
      key: "analytics.sql_lab",
      mode: "disabled",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Paused",
      navVisible: true,
    },
  },
  principals: [
    {
      email: "role-admin@psut.edu.jo",
      name: "Role Admin",
      roles: ["admin"],
      // Intentionally omits `isSuper: true` — super status comes from the `admin` role.
    },
    {
      email: "committee@psut.edu.jo",
      name: "Committee Member",
      roles: ["committee"],
      isSuper: false,
    },
  ],
};

describe("evaluateAnalyticsAccessFromSnapshot", () => {
  it("falls back to bootstrap super-admin only when policy has not synced yet", () => {
    const superBoot = evaluateAnalyticsAccessFromSnapshot("boot@psut.edu.jo", true, null);
    assert.equal(superBoot.allowed, true);
    assert.equal(superBoot.isSuper, true);
    assert.equal(superBoot.policyVersion, null);

    const nonSuper = evaluateAnalyticsAccessFromSnapshot("staff@psut.edu.jo", false, null);
    assert.equal(nonSuper.allowed, false);
    assert.equal(nonSuper.isSuper, false);
  });

  it("fails closed when a previously signed-in user is absent/revoked in the synced snapshot", () => {
    const revoked = evaluateAnalyticsAccessFromSnapshot("revoked@psut.edu.jo", true, {
      version: 5,
      snapshot: SAMPLE_SNAPSHOT,
    });
    assert.equal(revoked.allowed, false);
    assert.equal(revoked.isSuper, false);
    assert.equal(revoked.policyVersion, 5);
  });

  it("recognizes role-derived super-admin and scopes non-super capabilities & disabled features", () => {
    const roleAdmin = evaluateAnalyticsAccessFromSnapshot("ROLE-ADMIN@psut.edu.jo", false, {
      version: 5,
      snapshot: SAMPLE_SNAPSHOT,
    });
    assert.equal(roleAdmin.allowed, true);
    assert.equal(roleAdmin.isSuper, true);
    assert.equal(roleAdmin.capabilities.has("analytics.sql_lab"), true);

    const committee = evaluateAnalyticsAccessFromSnapshot("committee@psut.edu.jo", false, {
      version: 5,
      snapshot: SAMPLE_SNAPSHOT,
    });
    assert.equal(committee.allowed, true);
    assert.equal(committee.isSuper, false);
    assert.equal(committee.capabilities.has("analytics.view"), true);
    assert.equal(committee.capabilities.has("analytics.dashboards"), true);
    assert.equal(committee.capabilities.has("analytics.sql_lab"), false);
    assert.equal(committee.featuresEnabled["analytics.sql_lab"], false);
    assert.equal(committee.featuresEnabled["analytics.digests"], true);
  });
});
