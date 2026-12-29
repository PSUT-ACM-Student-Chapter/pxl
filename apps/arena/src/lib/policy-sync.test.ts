import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeaturePolicyRecord, RoleRecord } from "@pxl/policy";
import { mintPolicySnapshotToken, verifyPolicySnapshotToken } from "@pxl/policy/tokens";
import {
  projectSnapshotForApp,
  resolveAnalyticsPolicySyncUrl,
  resolveReviewsPolicySyncUrl,
} from "./policy-sync-core";

const ROLES: RoleRecord[] = [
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
    slug: "reviews-mod",
    name: "Reviews Mod",
    description: "Moderates comments",
    color: "bg-signal text-white",
    isSystem: false,
    isSuper: false,
    capabilities: ["forms.manage", "reviews.moderation.manage", "reviews.audit.view"],
    priority: 60,
  },
  {
    slug: "arena-only",
    name: "Arena Only",
    description: "Duels mod",
    color: "bg-sky text-console",
    isSystem: false,
    isSuper: false,
    capabilities: ["club.games"],
    priority: 30,
  },
];

const FEATURES: Record<string, FeaturePolicyRecord> = {
  duels: {
    key: "duels",
    mode: "disabled",
    audience: {},
    startsAt: null,
    endsAt: null,
    message: null,
    navVisible: true,
  },
  "reviews.submissions": {
    key: "reviews.submissions",
    mode: "disabled",
    audience: { requiresAuth: true, roles: ["admin"] },
    startsAt: null,
    endsAt: null,
    message: "Paused",
    navVisible: true,
  },
  "ide.public_run": {
    key: "ide.public_run",
    mode: "disabled",
    audience: {},
    startsAt: null,
    endsAt: null,
    message: "Maintenance",
    navVisible: true,
  },
};

test("projectSnapshotForApp projects Reviews roles, strips reviews.submissions audience, and excludes students/banned/test users", () => {
  const projected = projectSnapshotForApp({
    app: "reviews",
    roles: ROLES,
    features: FEATURES,
    bootstrapAdminEmails: ["Boot@psut.edu.jo"],
    staffCandidates: [
      {
        email: "mod@psut.edu.jo",
        name: "Mona",
        isAdmin: false,
        isDeveloper: false,
        isCommittee: false,
        roleSlugs: ["reviews-mod", "arena-only"],
        featureOverrides: { exports: "allow", duels: "allow", "reviews.submissions": "allow" },
      },
      {
        email: "student@std.psut.edu.jo",
        name: "Regular Student",
        isAdmin: false,
        isDeveloper: false,
        isCommittee: false,
        roleSlugs: ["arena-only"],
        featureOverrides: { duels: "allow" },
      },
      {
        email: "banned@psut.edu.jo",
        name: "Banned Admin",
        isAdmin: true,
        isDeveloper: false,
        isCommittee: false,
        banned: true,
        roleSlugs: ["admin"],
        featureOverrides: {},
      },
      {
        email: "test@psut.edu.jo",
        name: "Test Sandbox",
        isAdmin: true,
        isDeveloper: false,
        isCommittee: false,
        testExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        roleSlugs: ["admin"],
        featureOverrides: {},
      },
    ],
  });

  // arena-only role omitted; reviews-mod capabilities projected to local Reviews keys
  assert.deepEqual(
    projected.roles.map((r) => r.slug),
    ["admin", "reviews-mod"],
  );
  assert.deepEqual(projected.roles[1].capabilities, ["moderation.manage", "audit.view"]);

  // Only Reviews features included, and reviews.submissions audience is strictly stripped
  assert.deepEqual(Object.keys(projected.features), ["reviews.submissions"]);
  assert.deepEqual(projected.features["reviews.submissions"].audience, {});

  // Only eligible staff + bootstrap admin included (never students, banned, or test users)
  assert.deepEqual(
    projected.principals?.map((p) => p.email),
    ["boot@psut.edu.jo", "mod@psut.edu.jo"],
  );
  assert.equal(projected.principals?.[0].isSuper, true);
  assert.deepEqual(projected.principals?.[1].roles, ["reviews-mod"]);
  assert.deepEqual(projected.principals?.[1].featureOverrides, { exports: "allow" });

  // Round-trips cleanly through HMAC snapshot signing
  const signed = mintPolicySnapshotToken(
    { aud: "reviews", version: 12, snapshot: projected },
    { secret: "test-secret-with-plenty-of-entropy-1234" },
  );
  assert.ok(signed);
  const verified = verifyPolicySnapshotToken(signed.token, {
    secret: "test-secret-with-plenty-of-entropy-1234",
    expectedAud: "reviews",
  });
  assert.ok(verified);
  assert.equal(verified.version, 12);
  assert.equal(verified.snapshot.principals?.length, 2);
});

test("projectSnapshotForApp for IDE omits roles and principals (public-safe)", () => {
  const ideSnap = projectSnapshotForApp({
    app: "ide",
    roles: ROLES,
    features: FEATURES,
  });
  assert.deepEqual(ideSnap.roles, []);
  assert.equal(ideSnap.principals, undefined);
  assert.deepEqual(Object.keys(ideSnap.features), ["ide.public_run"]);
});

test("resolveReviewsPolicySyncUrl rejects unsafe protocols and credentialed URLs", () => {
  assert.equal(
    resolveReviewsPolicySyncUrl({ reviewsBaseUrl: "https://reviews.psutacm.com", nodeEnv: "production" }),
    "https://reviews.psutacm.com/api/policy/sync",
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ reviewsBaseUrl: "http://reviews.psutacm.com", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ reviewsBaseUrl: "http://localhost:3001", nodeEnv: "development" }),
    "http://localhost:3001/api/policy/sync",
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ explicitUrl: "http://user:pass@reviews:3000/api/policy/sync", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ explicitUrl: "http://pxl-reviews:3000/api/policy/sync", nodeEnv: "production" }),
    "http://pxl-reviews:3000/api/policy/sync",
  );
  // Reject non-sync pathnames, public HTTP hosts, and cloud metadata IPs
  assert.equal(
    resolveReviewsPolicySyncUrl({ explicitUrl: "http://pxl-reviews:3000/other", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ explicitUrl: "http://evil.example.com/api/policy/sync", nodeEnv: "production" }),
    null,
  );
  assert.equal(
    resolveReviewsPolicySyncUrl({ explicitUrl: "http://169.254.169.254/api/policy/sync", nodeEnv: "production" }),
    null,
  );

  // Analytics policy push URL validation
  assert.equal(
    resolveAnalyticsPolicySyncUrl({ analyticsBaseUrl: "https://analytics.psutacm.com", nodeEnv: "production" }),
    "https://analytics.psutacm.com/api/policy/sync",
  );
  assert.equal(
    resolveAnalyticsPolicySyncUrl({ explicitUrl: "http://pxl-analytics:3004/api/policy/sync", nodeEnv: "production" }),
    "http://pxl-analytics:3004/api/policy/sync",
  );
  assert.equal(
    resolveAnalyticsPolicySyncUrl({ explicitUrl: "http://169.254.169.254/api/policy/sync", nodeEnv: "production" }),
    null,
  );
});

test("projectSnapshotForApp never resurrects a banned bootstrap super-admin", () => {
  const projected = projectSnapshotForApp({
    app: "reviews",
    roles: ROLES,
    features: FEATURES,
    bootstrapAdminEmails: ["banned-boot@psut.edu.jo", "active-boot@psut.edu.jo"],
    staffCandidates: [
      {
        email: "BANNED-BOOT@psut.edu.jo",
        name: "Banned Bootstrap",
        isAdmin: true,
        isDeveloper: false,
        isCommittee: false,
        banned: true,
        roleSlugs: ["admin"],
        featureOverrides: {},
      },
    ],
  });
  assert.deepEqual(
    projected.principals?.map((p) => p.email),
    ["active-boot@psut.edu.jo"],
  );
});

test("projectSnapshotForApp projects Analytics roles/features and excludes banned/test/arena-only users", () => {
  const analyticsRoles: RoleRecord[] = [
    ...ROLES,
    {
      slug: "analytics-staff",
      name: "Analytics Staff",
      description: "Dashboards",
      color: "bg-acm text-white",
      isSystem: false,
      isSuper: false,
      capabilities: ["forms.manage", "analytics.view", "analytics.dashboards"],
      priority: 50,
    },
  ];
  const analyticsFeatures: Record<string, FeaturePolicyRecord> = {
    ...FEATURES,
    "analytics.sql_lab": {
      key: "analytics.sql_lab",
      mode: "disabled",
      audience: {},
      startsAt: null,
      endsAt: null,
      message: "Paused",
      navVisible: true,
    },
  };

  const projected = projectSnapshotForApp({
    app: "analytics",
    roles: analyticsRoles,
    features: analyticsFeatures,
    bootstrapAdminEmails: ["boot@psut.edu.jo"],
    staffCandidates: [
      {
        email: "analyst@psut.edu.jo",
        name: "Analyst",
        isAdmin: false,
        isDeveloper: false,
        isCommittee: false,
        roleSlugs: ["analytics-staff", "arena-only"],
        featureOverrides: { duels: "allow", "analytics.sql_lab": "allow" },
      },
      {
        email: "banned-analyst@psut.edu.jo",
        name: "Banned",
        isAdmin: true,
        isDeveloper: false,
        isCommittee: false,
        banned: true,
        roleSlugs: ["admin"],
        featureOverrides: {},
      },
      {
        email: "test-analyst@psut.edu.jo",
        name: "Test",
        isAdmin: true,
        isDeveloper: false,
        isCommittee: false,
        testExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        roleSlugs: ["admin"],
        featureOverrides: {},
      },
    ],
  });

  assert.deepEqual(
    projected.roles.map((r) => r.slug),
    ["admin", "analytics-staff"],
  );
  assert.deepEqual(
    projected.roles.find((r) => r.slug === "analytics-staff")?.capabilities,
    ["analytics.view", "analytics.dashboards"],
  );
  assert.deepEqual(Object.keys(projected.features), ["analytics.sql_lab"]);
  assert.deepEqual(
    projected.principals?.map((p) => p.email).sort(),
    ["analyst@psut.edu.jo", "boot@psut.edu.jo"],
  );
});
