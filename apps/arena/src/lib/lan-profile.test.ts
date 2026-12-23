import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getArenaRuntimeProfile,
  getLanContestSlug,
  isLanContestProfile,
  isPathAllowedInLanProfile,
} from "./lan-profile";

describe("lan-profile", () => {
  it("defaults to full profile and detects lan-contest profile", () => {
    assert.equal(getArenaRuntimeProfile({}), "full");
    assert.equal(isLanContestProfile({}), false);
    assert.equal(getArenaRuntimeProfile({ ARENA_PROFILE: "lan-contest" }), "lan-contest");
    assert.equal(isLanContestProfile({ ARENA_PROFILE: "LAN-CONTEST" }), true);
    assert.equal(getLanContestSlug({ LAN_CONTEST_SLUG: "psut-2026" }), "psut-2026");
    assert.equal(getLanContestSlug({ LAN_CONTEST_SLUG: "../bad" }), null);
  });

  it("allows contest, worker, CAS, cluster, IDE contest, and QR routes in LAN profile", () => {
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/scoreboard"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/judge"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/balloons"), true);
    assert.equal(isPathAllowedInLanProfile("/c/PSUT26"), true);
    assert.equal(isPathAllowedInLanProfile("/c/PSUT26/judge"), true);
    assert.equal(isPathAllowedInLanProfile("/auth/logout"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/submit"), true);
    assert.equal(isPathAllowedInLanProfile("/api/cas/fetch-batch"), true);
    assert.equal(isPathAllowedInLanProfile("/api/judge-workers/claim"), true);
    assert.equal(isPathAllowedInLanProfile("/api/cluster/events"), true);
    assert.equal(isPathAllowedInLanProfile("/api/ide/contest/active"), true);
    assert.equal(isPathAllowedInLanProfile("/api/ide/launch"), true);
    assert.equal(isPathAllowedInLanProfile("/api/health"), true);
  });

  it("blocks non-contest community, workspace, auth-session, and traversal routes", () => {
    assert.equal(isPathAllowedInLanProfile("/duels"), false);
    assert.equal(isPathAllowedInLanProfile("/wrapped/2026"), false);
    assert.equal(isPathAllowedInLanProfile("/shop"), false);
    assert.equal(isPathAllowedInLanProfile("/training/cpp"), false);
    assert.equal(isPathAllowedInLanProfile("/forms/new"), false);
    assert.equal(isPathAllowedInLanProfile("/sitemap.xml"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cron/sync"), false);
    assert.equal(isPathAllowedInLanProfile("/api/discord/interactions"), false);
    assert.equal(isPathAllowedInLanProfile("/api/ide/workspace"), false);
    assert.equal(isPathAllowedInLanProfile("/api/ide/me"), false);
    assert.equal(isPathAllowedInLanProfile("/api/auth/session"), false);
    assert.equal(isPathAllowedInLanProfile("/api/healt"), false);
    assert.equal(isPathAllowedInLanProfile("/api/health-extra"), false);
    // Path traversal & encoded smuggling
    assert.equal(isPathAllowedInLanProfile("/api/cas/../cron/sync"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/../../duels"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/%2e%2e/other/export", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cas/%2f..%2fcron"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cas//fetch-batch"), false);
  });

  it("enforces optional LAN_CONTEST_SLUG lock across page, API, index, and seat-maps routes", () => {
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/judge", "psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/other-contest/judge", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/submit", "psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/other-contest/submit", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc/seat-maps/abc", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/pc2/export", "psut-2026"), false);
  });
});
