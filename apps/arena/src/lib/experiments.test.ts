import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExperimentSubject,
  canUseExperimentOverrides,
  etagMatches,
  nextExperimentSalt,
  resolveAllowedCrossAppOrigin,
  type ArenaExperimentViewer,
  type ArenaPolicyLike,
} from "./experiments-helpers";

const BASE_USER: ArenaExperimentViewer = {
  id: "user-1",
  cfHandle: "tourist_psut",
  kind: "student",
  batch: 2024,
  isAdmin: false,
  isDeveloper: false,
  isCommittee: false,
  testExpiresAt: null,
};

const BASIC_POLICY: ArenaPolicyLike = {
  isSuper: false,
  can: () => false,
  roles: [{ slug: "member" }],
};

const MANAGER_POLICY: ArenaPolicyLike = {
  isSuper: false,
  can: (cap) => cap === "policy.manage",
  roles: [{ slug: "committee" }],
};

test("nextExperimentSalt increments vN salts and generates a fresh fallback salt for custom strings", () => {
  assert.equal(nextExperimentSalt("v1"), "v2");
  assert.equal(nextExperimentSalt("v19"), "v20");
  assert.match(nextExperimentSalt("custom-round"), /^v\d+$/);
});

test("canUseExperimentOverrides aligns strictly with policy.manage / superuser", () => {
  assert.equal(canUseExperimentOverrides(null, MANAGER_POLICY), false);
  assert.equal(canUseExperimentOverrides(BASE_USER, BASIC_POLICY), false);
  assert.equal(canUseExperimentOverrides({ ...BASE_USER, isDeveloper: true }, BASIC_POLICY), false);
  assert.equal(canUseExperimentOverrides(BASE_USER, MANAGER_POLICY), true);
  assert.equal(
    canUseExperimentOverrides(BASE_USER, { isSuper: true, can: () => false, roles: [] }),
    true,
  );
});

test("buildExperimentSubject matches live and simulated staff/signedIn semantics", () => {
  const realStaff = buildExperimentSubject(BASE_USER, MANAGER_POLICY);
  assert.equal(realStaff.isStaff, true);
  assert.equal(realStaff.verified, true);

  const simAnon = buildExperimentSubject(null, BASIC_POLICY, { simAuth: "anon" });
  assert.equal(simAnon.signedIn, false);
  assert.equal(simAnon.isStaff, false);

  const simDev = buildExperimentSubject(null, { isSuper: false, can: () => false, roles: [{ slug: "developer" }] }, { simAuth: "" });
  assert.equal(simDev.signedIn, true);
  assert.equal(simDev.isStaff, true);
});

test("resolveAllowedCrossAppOrigin enforces HTTPS in production and gates localhost to dev", () => {
  assert.equal(resolveAllowedCrossAppOrigin("https://reviews.psutacm.com", { nodeEnv: "production" }), "https://reviews.psutacm.com");
  assert.equal(resolveAllowedCrossAppOrigin("https://psutacm.com", { nodeEnv: "production" }), "https://psutacm.com");
  assert.equal(resolveAllowedCrossAppOrigin("http://reviews.psutacm.com", { nodeEnv: "production" }), null);
  assert.equal(resolveAllowedCrossAppOrigin("http://localhost:3000", { nodeEnv: "production" }), null);
  assert.equal(resolveAllowedCrossAppOrigin("http://localhost:3000", { nodeEnv: "development" }), "http://localhost:3000");
  assert.equal(resolveAllowedCrossAppOrigin("https://evil.example.com", { nodeEnv: "development" }), null);
  assert.equal(resolveAllowedCrossAppOrigin("not-a-url", { nodeEnv: "development" }), null);
});

test("etagMatches handles strong, weak, and comma-separated If-None-Match headers", () => {
  const tag = '"exp-arena-v2-abc"';
  assert.equal(etagMatches(tag, tag), true);
  assert.equal(etagMatches(`W/${tag}`, tag), true);
  assert.equal(etagMatches(`"other", ${tag}`, tag), true);
  assert.equal(etagMatches('"other"', tag), false);
  assert.equal(etagMatches(null, tag), false);
});
