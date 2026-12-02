import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluatePolicy, normalizeAudienceRule, type FeatureDefinition, type PolicySnapshot } from "./policy-engine";

type Cap = "forms.manage" | "admin.log" | "policy.manage";
type Feat = "duels" | "tournaments" | "shop" | "coaching";

const DEFS: readonly FeatureDefinition<Feat>[] = [
  { key: "duels", label: "Duels", group: "compete", description: "1v1 duels", defaultMode: "enabled", supportsReadOnly: true },
  { key: "tournaments", label: "Tournaments", group: "compete", description: "Brackets", defaultMode: "enabled", supportsReadOnly: true },
  { key: "shop", label: "Shop", group: "practice", description: "GP shop", defaultMode: "enabled", defaultAudience: { requiresHandle: true } },
  { key: "coaching", label: "Coaching", group: "coach", description: "1:1 coaching", defaultMode: "enabled", defaultAudience: { requiresAuth: true } },
];

const SNAPSHOT: PolicySnapshot = {
  roles: [
    { slug: "admin", name: "Admin", description: "Super admin", color: "bg-console text-paper", isSystem: true, isSuper: true, capabilities: ["*"], priority: 100 },
    { slug: "committee", name: "Committee", description: "Events", color: "bg-grape text-white", isSystem: true, isSuper: false, capabilities: ["forms.manage"], priority: 50 },
    { slug: "developer", name: "Developer", description: "Devs", color: "bg-crt text-phosphor", isSystem: true, isSuper: false, capabilities: ["admin.log"], priority: 40 },
  ],
  features: {
    tournaments: {
      key: "tournaments",
      mode: "targeted",
      audience: { roles: ["developer"] },
      startsAt: null,
      endsAt: null,
      message: "Beta testing",
      navVisible: true,
    },
    duels: {
      key: "duels",
      mode: "read_only",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Paused for exams",
      navVisible: true,
    },
  },
};

test("capabilities: super role, explicit role, extra contextual capability, and bootstrap bypass", () => {
  const member = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: [] });
  assert.equal(member.can("forms.manage"), false);
  assert.equal(member.explainCapability("forms.manage").reason, "missing_capability");

  const comm = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: ["committee"] });
  assert.equal(comm.can("forms.manage"), true);
  assert.equal(comm.explainCapability("forms.manage").reason, "role:committee");
  assert.equal(comm.can("admin.log"), false);

  const head = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, {
    signedIn: true,
    roles: [],
    extraCapabilities: { "forms.manage": "semester_head" },
  });
  assert.equal(head.can("forms.manage"), true);
  assert.equal(head.explainCapability("forms.manage").reason, "semester_head");

  const admin = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: ["admin"] });
  assert.equal(admin.isSuper, true);
  assert.equal(admin.can("policy.manage"), true);
  assert.equal(admin.explainCapability("policy.manage").reason, "role:admin:super");

  const boot = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, roles: [], isBootstrapSuper: true });
  assert.equal(boot.can("policy.manage"), true);
  assert.equal(boot.explainCapability("policy.manage").reason, "bootstrap_admin");
});

test("features: targeted, read_only, disabled, default audience, and overrides", () => {
  const student = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, hasHandle: false, roles: [] });
  assert.equal(student.feature("tournaments").access, "hidden");
  assert.equal(student.feature("tournaments").reason, "audience:not_matched");
  assert.equal(student.feature("duels").access, "read_only");
  assert.equal(student.feature("duels").visible, true);
  assert.equal(student.feature("duels").writable, false);
  assert.equal(student.feature("duels").message, "Paused for exams");
  assert.equal(student.feature("shop").access, "hidden");
  assert.equal(student.feature("shop").reason, "audience:requires_handle");
  assert.equal(student.feature("coaching").access, "full");

  const dev = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, { signedIn: true, hasHandle: true, roles: ["developer"] });
  assert.equal(dev.feature("tournaments").access, "full");
  assert.equal(dev.feature("tournaments").reason, "audience:role:developer");
  assert.equal(dev.feature("shop").access, "full");

  // Explicit user overrides beat targeted & disabled rules.
  const allowOverride = evaluatePolicy<Cap, Feat>(SNAPSHOT, DEFS, {
    signedIn: true,
    roles: [],
    featureOverrides: { tournaments: "allow", duels: "allow", coaching: "deny" },
  });
  assert.equal(allowOverride.feature("tournaments").access, "full");
  assert.equal(allowOverride.feature("tournaments").reason, "user_override:allow");
  assert.equal(allowOverride.feature("duels").access, "read_only");
  assert.equal(allowOverride.feature("duels").reason, "user_override:allow_read_only");
  assert.equal(allowOverride.feature("coaching").access, "hidden");
  assert.equal(allowOverride.feature("coaching").reason, "user_override:deny");
});

test("features: schedule windows and fail-closed empty targeted audience", () => {
  const snap: PolicySnapshot = {
    roles: SNAPSHOT.roles,
    features: {
      duels: {
        key: "duels",
        mode: "enabled",
        audience: {},
        startsAt: "2026-12-10T00:00:00.000Z",
        endsAt: "2026-12-20T00:00:00.000Z",
        message: "Opens Dec 10",
        navVisible: true,
      },
      tournaments: {
        key: "tournaments",
        mode: "targeted",
        audience: {},
        startsAt: null,
        endsAt: null,
        message: null,
        navVisible: true,
      },
    },
  };
  const before = evaluatePolicy<Cap, Feat>(snap, DEFS, { signedIn: true, roles: [] }, Date.parse("2026-12-05T00:00:00.000Z"));
  assert.equal(before.feature("duels").access, "hidden");
  assert.equal(before.feature("duels").reason, "schedule:before_start");
  assert.equal(before.feature("tournaments").access, "hidden");
  assert.equal(before.feature("tournaments").reason, "targeted:empty_audience");

  const during = evaluatePolicy<Cap, Feat>(snap, DEFS, { signedIn: true, roles: [] }, Date.parse("2026-12-15T00:00:00.000Z"));
  assert.equal(during.feature("duels").access, "full");

  const after = evaluatePolicy<Cap, Feat>(snap, DEFS, { signedIn: true, roles: [] }, Date.parse("2026-12-25T00:00:00.000Z"));
  assert.equal(after.feature("duels").access, "hidden");
  assert.equal(after.feature("duels").reason, "schedule:after_end");
});

test("normalizeAudienceRule sanitizes malformed input", () => {
  assert.deepEqual(normalizeAudienceRule(null), {});
  assert.deepEqual(
    normalizeAudienceRule({
      requiresAuth: true,
      requiresHandle: "yes",
      roles: ["admin", "admin", " ", 42],
      memberKinds: ["student"],
      batches: [2024, "2025", 1990, NaN],
    }),
    {
      requiresAuth: true,
      roles: ["admin"],
      memberKinds: ["student"],
      batches: [2024, 2025],
    },
  );
});
