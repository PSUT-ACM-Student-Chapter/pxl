import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ANALYTICS_CAPABILITIES,
  ANALYTICS_FEATURES,
  ARENA_CAPABILITIES,
  ARENA_FEATURES,
  CROSS_APP_CAPABILITIES,
  CROSS_APP_FEATURES,
  DEFAULT_ARENA_ROLES,
  DEFAULT_REVIEWS_ROLES,
  IDE_CAPABILITIES,
  IDE_FEATURES,
  REVIEWS_CAPABILITIES,
  REVIEWS_FEATURES,
  REVIEWS_NAMESPACED_CAPABILITIES,
  featuresForApp,
  fromReviewsNamespacedCapability,
  isAnalyticsCapability,
  isArenaCapability,
  isCrossAppCapability,
  isCrossAppFeatureKey,
  isIdeCapability,
  isReviewsCapability,
  projectCapabilitiesForApp,
  toReviewsNamespacedCapability,
  validateRoleChange,
} from "./catalog";

test("cross-app capability and feature keys are globally unique with zero collisions", () => {
  const capKeys = new Set<string>();
  for (const c of CROSS_APP_CAPABILITIES) {
    assert.ok(!capKeys.has(c.key), `duplicate cross-app capability key: ${c.key}`);
    capKeys.add(c.key);
    assert.ok(isCrossAppCapability(c.key));
  }

  const featKeys = new Set<string>();
  for (const f of CROSS_APP_FEATURES) {
    assert.ok(!featKeys.has(f.key), `duplicate cross-app feature key: ${f.key}`);
    featKeys.add(f.key);
    assert.ok(isCrossAppFeatureKey(f.key));
  }

  assert.equal(
    CROSS_APP_CAPABILITIES.length,
    ARENA_CAPABILITIES.length +
      REVIEWS_NAMESPACED_CAPABILITIES.length +
      IDE_CAPABILITIES.length +
      ANALYTICS_CAPABILITIES.length,
  );
  assert.equal(
    CROSS_APP_FEATURES.length,
    ARENA_FEATURES.length + REVIEWS_FEATURES.length + IDE_FEATURES.length + ANALYTICS_FEATURES.length,
  );
});

test("Reviews, IDE, and Analytics capability projection round-trips cleanly", () => {
  for (const c of REVIEWS_CAPABILITIES) {
    const ns = toReviewsNamespacedCapability(c.key);
    assert.equal(ns, `reviews.${c.key}`);
    assert.equal(fromReviewsNamespacedCapability(ns), c.key);
  }
  assert.equal(fromReviewsNamespacedCapability("policy.manage"), null);
  assert.equal(fromReviewsNamespacedCapability("reviews.nonexistent"), null);

  const mixed = [
    "policy.manage",
    "forms.manage",
    "reviews.moderation.manage",
    "reviews.policy.manage",
    "ide.contest_host",
    "analytics.view",
    "analytics.sql_lab",
    "unknown.cap",
  ];
  assert.deepEqual(projectCapabilitiesForApp(mixed, "arena"), ["policy.manage", "forms.manage"]);
  assert.deepEqual(projectCapabilitiesForApp(mixed, "reviews"), ["moderation.manage", "policy.manage"]);
  assert.deepEqual(projectCapabilitiesForApp(mixed, "ide"), ["ide.contest_host"]);
  assert.deepEqual(projectCapabilitiesForApp(mixed, "analytics"), ["analytics.view", "analytics.sql_lab"]);
  assert.deepEqual(projectCapabilitiesForApp(["*"], "reviews"), ["*"]);
  assert.deepEqual(projectCapabilitiesForApp(["*"], "analytics"), ["*"]);
});

test("default role presets only reference valid capabilities for their app", () => {
  for (const role of DEFAULT_ARENA_ROLES) {
    for (const cap of role.capabilities) {
      assert.ok(cap === "*" || isCrossAppCapability(cap), `invalid cross-app capability ${cap} in ${role.slug}`);
    }
  }
  for (const role of DEFAULT_REVIEWS_ROLES) {
    for (const cap of role.capabilities) {
      assert.ok(cap === "*" || isReviewsCapability(cap), `invalid Reviews capability ${cap} in ${role.slug}`);
    }
  }
  assert.ok(isArenaCapability("contests.polygon"));
  assert.ok(isArenaCapability("vault.manage"));
  assert.ok(isAnalyticsCapability("analytics.view"));
  assert.ok(isAnalyticsCapability("analytics.dashboards"));
  assert.ok(isAnalyticsCapability("analytics.sql_lab"));
  for (const slug of ["head-of-training", "committee", "icpc-director"]) {
    const role = DEFAULT_ARENA_ROLES.find((r) => r.slug === slug);
    assert.ok(role, `missing role ${slug}`);
    assert.ok(role.capabilities.includes("contests.polygon"), `${slug} should include contests.polygon`);
    assert.ok(role.capabilities.includes("vault.manage"), `${slug} should include vault.manage`);
  }
  const judgeRole = DEFAULT_ARENA_ROLES.find((r) => r.slug === "icpc-judge");
  assert.ok(judgeRole, "missing role icpc-judge");
  assert.ok(judgeRole.capabilities.includes("contests.polygon"), "icpc-judge should include contests.polygon");
  assert.ok(!judgeRole.capabilities.includes("vault.manage"), "icpc-judge should not gain cross-user vault deletion");
  assert.ok(isIdeCapability("ide.admin"));
  assert.equal(featuresForApp("arena"), ARENA_FEATURES);
  assert.equal(featuresForApp("reviews"), REVIEWS_FEATURES);
  assert.equal(featuresForApp("ide"), IDE_FEATURES);
  assert.equal(featuresForApp("analytics"), ANALYTICS_FEATURES);
});

test("validateRoleChange prevents self-demotion and non-super privilege escalation", () => {
  assert.equal(
    validateRoleChange({ actorId: "u1", actorIsSuper: true, targetUserId: "u1", targetHadSuper: true, targetWillHaveSuper: false }).ok,
    false,
  );
  assert.equal(
    validateRoleChange({ actorId: "u1", actorIsSuper: false, targetUserId: "u2", targetHadSuper: false, targetWillHaveSuper: true }).ok,
    false,
  );
  assert.equal(
    validateRoleChange({ actorId: "u1", actorIsSuper: false, targetUserId: "u2", targetHadSuper: false, targetWillHaveSuper: false }).ok,
    true,
  );
});
