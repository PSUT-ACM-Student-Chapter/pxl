import assert from "node:assert/strict";
import test from "node:test";
import {
  describeEffectiveAudience,
  explainExperimentReason,
  parseRoleParam,
  resolveQuickFeatureMode,
  slugifyRoleName,
  summarizeFeatureRule,
} from "./policy-ui";

test("resolveQuickFeatureMode preserves targeted mode when re-enabling a group-targeted feature", () => {
  assert.equal(resolveQuickFeatureMode("enabled", "disabled", { roles: ["committee"] }), "targeted");
  assert.equal(resolveQuickFeatureMode("enabled", "disabled", { memberKinds: ["trainer"] }), "targeted");
  assert.equal(resolveQuickFeatureMode("enabled", "disabled", { batches: [2024] }), "targeted");
  assert.equal(resolveQuickFeatureMode("enabled", "disabled", { requiresHandle: true }), "enabled");
  assert.equal(resolveQuickFeatureMode("enabled", "disabled", {}), "enabled");
  assert.equal(resolveQuickFeatureMode("disabled", "targeted", { roles: ["committee"] }), "disabled");
});

test("slugifyRoleName and parseRoleParam normalize inputs cleanly", () => {
  assert.equal(slugifyRoleName("  Event Host 2026! "), "event-host-2026");
  assert.equal(slugifyRoleName("ICPC_Judge"), "icpc-judge");
  assert.deepEqual(parseRoleParam("committee, icpc-judge, committee, "), ["committee", "icpc-judge"]);
  assert.deepEqual(parseRoleParam(""), []);
});

test("explainExperimentReason translates experiment decisions cleanly", () => {
  assert.equal(
    explainExperimentReason({ reason: "prerequisite_not_met", source: "default", status: "running" }),
    "Prerequisite experiment not matched",
  );
  assert.equal(
    explainExperimentReason({ reason: "outside_rollout", source: "arena", status: "running" }),
    "Holdout (outside rollout %)",
  );
  assert.equal(
    explainExperimentReason({ reason: "posthog_flag", source: "posthog", status: "running" }),
    "Assigned by PostHog Flags",
  );
  assert.equal(
    explainExperimentReason({ reason: "archived", source: "default", status: "archived" }),
    "Archived (inactive)",
  );
  assert.equal(
    explainExperimentReason({ reason: "retired", source: "default", status: "archived" }),
    "Retired (removed from code)",
  );
});

test("summarizeFeatureRule surfaces restrictions without cluttering default live features", () => {
  const roleNames = new Map([["icpc-director", "ICPC Director"]]);

  assert.equal(
    summarizeFeatureRule({
      description: "4 daily problems",
      mode: "enabled",
      audience: {},
      navVisible: true,
      message: null,
      startsAt: null,
      endsAt: null,
      overrideCount: 0,
      roleNames,
    }),
    "4 daily problems",
  );

  assert.equal(
    summarizeFeatureRule({
      description: "Hosted contests",
      mode: "targeted",
      audience: { roles: ["icpc-director"] },
      navVisible: false,
      message: null,
      startsAt: null,
      endsAt: null,
      overrideCount: 2,
      roleNames,
    }),
    "Only ICPC Director · 2 exceptions · Hidden from nav",
  );

  assert.match(
    describeEffectiveAudience({
      mode: "targeted",
      audience: { requiresHandle: true, roles: ["icpc-director"] },
      roleNames,
    }),
    /verified Codeforces handle.*ICPC Director/,
  );
});
