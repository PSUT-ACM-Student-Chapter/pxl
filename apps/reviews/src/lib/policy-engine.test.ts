import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluatePolicy, normalizeAudienceRule, type FeatureDefinition, type PolicySnapshot } from "./policy-engine";

type Cap = "moderation.manage" | "trainers.manage" | "policy.manage";
type Feat = "reviews.submissions" | "trainer.portal" | "exports";

const DEFS: readonly FeatureDefinition<Feat>[] = [
  { key: "reviews.submissions", label: "Review Submissions", group: "public", description: "Anonymous lecture reviews", defaultMode: "enabled" },
  { key: "trainer.portal", label: "Trainer Portal", group: "trainers", description: "Trainer dashboard", defaultMode: "enabled", supportsReadOnly: true },
  { key: "exports", label: "Exports", group: "data", description: "CSV exports", defaultMode: "enabled" },
];

const SNAPSHOT: PolicySnapshot = {
  roles: [
    { slug: "super_admin", name: "Super Admin", description: "Full access", color: "bg-navy text-paper", isSystem: true, isSuper: true, capabilities: ["*"], priority: 100 },
    { slug: "moderator", name: "Moderator", description: "Comment review", color: "bg-signal text-white", isSystem: true, isSuper: false, capabilities: ["moderation.manage"], priority: 50 },
  ],
  features: {
    "reviews.submissions": {
      key: "reviews.submissions",
      mode: "disabled",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Reviews are paused between semesters.",
      navVisible: true,
    },
    "trainer.portal": {
      key: "trainer.portal",
      mode: "read_only",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Archive freeze.",
      navVisible: true,
    },
  },
};

test("reviews capabilities and feature policies evaluate deterministically", () => {
  const mod = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: ["moderator"] });
  assert.equal(mod.can("moderation.manage"), true);
  assert.equal(mod.can("trainers.manage"), false);
  assert.equal(mod.explainCapability("moderation.manage").reason, "role:moderator");

  const superAdmin = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: ["super_admin"] });
  assert.equal(superAdmin.isSuper, true);
  assert.equal(superAdmin.can("policy.manage"), true);

  const anon = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: false, roles: [] });
  assert.equal(anon.feature("reviews.submissions").access, "hidden");
  assert.equal(anon.feature("reviews.submissions").message, "Reviews are paused between semesters.");
  assert.equal(anon.feature("trainer.portal").access, "read_only");
  assert.equal(anon.feature("exports").access, "full");
});

test("normalizeAudienceRule filters invalid entries", () => {
  assert.deepEqual(normalizeAudienceRule({ roles: ["moderator", "moderator"], requiresAuth: true }), {
    requiresAuth: true,
    roles: ["moderator"],
  });
});
