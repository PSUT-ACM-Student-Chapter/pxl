import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluatePolicy,
  explainCapabilityReason,
  explainFeatureReason,
  formatAmmanShort,
  isFeatureMode,
  isPxlApp,
  isoToAmmanDatetimeLocal,
  normalizeAudienceRule,
  parseAmmanDatetimeLocal,
  type FeatureDefinition,
  type PolicySnapshot,
} from "./engine";

type Cap = "forms.manage" | "admin.log" | "policy.manage" | "moderation.manage";
type Feat = "duels" | "tournaments" | "shop" | "coaching" | "reviews.submissions";

const DEFS: readonly FeatureDefinition<Feat>[] = [
  { key: "duels", label: "Duels", group: "compete", description: "1v1 duels", defaultMode: "enabled", supportsReadOnly: true },
  { key: "tournaments", label: "Tournaments", group: "compete", description: "Brackets", defaultMode: "enabled", supportsReadOnly: true },
  { key: "shop", label: "Shop", group: "practice", description: "GP shop", defaultMode: "enabled", defaultAudience: { requiresHandle: true } },
  { key: "coaching", label: "Coaching", group: "coach", description: "1:1 coaching", defaultMode: "enabled", defaultAudience: { requiresAuth: true } },
  { key: "reviews.submissions", label: "Review Submissions", group: "public", description: "Anonymous lecture reviews", defaultMode: "enabled" },
];

const SNAPSHOT: PolicySnapshot = {
  roles: [
    { slug: "admin", name: "Admin", description: "Super admin", color: "bg-console text-paper", isSystem: true, isSuper: true, capabilities: ["*"], priority: 100 },
    { slug: "committee", name: "Committee", description: "Events", color: "bg-grape text-white", isSystem: true, isSuper: false, capabilities: ["forms.manage"], priority: 50 },
    { slug: "developer", name: "Developer", description: "Devs", color: "bg-crt text-phosphor", isSystem: true, isSuper: false, capabilities: ["admin.log"], priority: 40 },
    { slug: "moderator", name: "Moderator", description: "Comments", color: "bg-signal text-white", isSystem: true, isSuper: false, capabilities: ["moderation.manage"], priority: 60 },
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
    "reviews.submissions": {
      key: "reviews.submissions",
      mode: "disabled",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Reviews are paused between semesters.",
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
  assert.equal(comm.canAny(["admin.log", "forms.manage"]), true);
  assert.equal(comm.canAny(["admin.log", "policy.manage"]), false);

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
  assert.equal(student.feature("reviews.submissions").access, "hidden");
  assert.equal(student.feature("reviews.submissions").message, "Reviews are paused between semesters.");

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

test("normalizeAudienceRule, isFeatureMode, and isPxlApp sanitize malformed input", () => {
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
  assert.equal(isFeatureMode("read_only"), true);
  assert.equal(isFeatureMode("bogus"), false);
  assert.equal(isPxlApp("arena"), true);
  assert.equal(isPxlApp("reviews"), true);
  assert.equal(isPxlApp("ide"), true);
  assert.equal(isPxlApp("unknown"), false);
});

test("evaluatePolicy guards prototype-chain keys and matches memberKinds and batches", () => {
  const snap: PolicySnapshot = {
    roles: SNAPSHOT.roles,
    features: {
      tournaments: {
        key: "tournaments",
        mode: "targeted",
        audience: { memberKinds: ["alumni"], batches: [2024] },
        startsAt: null,
        endsAt: null,
        message: null,
        navVisible: true,
      },
    },
  };
  const alumni = evaluatePolicy<Cap, Feat>(snap, DEFS, { signedIn: true, kind: "alumni", batch: 2022, roles: [] });
  assert.equal(alumni.feature("tournaments").access, "full");
  assert.equal(alumni.feature("tournaments").reason, "audience:kind:alumni");

  const batch24 = evaluatePolicy<Cap, Feat>(snap, DEFS, { signedIn: true, kind: "student", batch: 2024, roles: [] });
  assert.equal(batch24.feature("tournaments").access, "full");
  assert.equal(batch24.feature("tournaments").reason, "audience:batch:2024");

  // Prototype-chain keys like "toString" / "constructor" must not collide with Object.prototype
  const protoEval = evaluatePolicy<string, string>({ roles: [], features: {} }, [], { signedIn: true, roles: [], featureOverrides: {} });
  assert.equal(protoEval.feature("toString").access, "full");
  assert.equal(protoEval.feature("constructor").reason, "mode:enabled");
});

test("explainFeatureReason and explainCapabilityReason cover all shared reason branches", () => {
  const roleNames = new Map([["icpc-director", "ICPC Director"]]);
  const kindLabels = new Map([["trainer", "Trainer"]]);

  assert.equal(explainFeatureReason("user_override:allow_read_only", roleNames), "Allowed by exception (read-only)");
  assert.equal(explainFeatureReason("schedule:before_start", roleNames), "Scheduled to open later");
  assert.equal(explainFeatureReason("schedule:after_end", roleNames), "Schedule window ended");
  assert.equal(explainFeatureReason("audience:batch:2024", roleNames), "Matched batch 2024");
  assert.equal(explainFeatureReason("audience:kind:trainer", roleNames, kindLabels), "Matched type: Trainer");
  assert.equal(explainFeatureReason("audience:role:icpc-director", roleNames), "Matched role: ICPC Director");
  assert.equal(explainFeatureReason("targeted:empty_audience", roleNames), "Targeted with no audience selected");

  assert.equal(explainCapabilityReason("bootstrap_admin", roleNames), "Bootstrap admin");
  assert.equal(explainCapabilityReason("semester_head", roleNames), "Current head of training");
  assert.equal(explainCapabilityReason("role:icpc-director:super", roleNames), "Full access (ICPC Director)");
  assert.equal(explainCapabilityReason("role:icpc-director", roleNames), "Via ICPC Director");
  assert.equal(explainCapabilityReason("missing_capability", roleNames), "Not granted by assigned roles");
});

test("Amman datetime helpers validate calendar bounds and convert across year boundaries", () => {
  assert.equal(isoToAmmanDatetimeLocal("2026-12-31T22:30:00.000Z"), "2027-01-01T01:30");
  assert.equal(parseAmmanDatetimeLocal("2027-01-01T01:30")?.toISOString(), "2026-12-31T22:30:00.000Z");
  assert.equal(parseAmmanDatetimeLocal("2026-02-31T25:99"), null);
  assert.equal(parseAmmanDatetimeLocal("2026-02-29T12:00"), null);
  assert.equal(formatAmmanShort("2026-12-31T22:30:00.000Z"), "Jan 1, 01:30");
});
