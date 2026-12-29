import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_CONTEST_DAY_MODE,
  isContestFocusPath,
  isPathSoftPausedInContestDayMode,
  normalizeContestDayMode,
} from "./contest-day-mode-core";

describe("contest-day-mode-core", () => {
  it("normalizes missing or partial configs safely", () => {
    assert.deepEqual(normalizeContestDayMode(null), DEFAULT_CONTEST_DAY_MODE);
    const custom = normalizeContestDayMode({
      enabled: true,
      pausePostHog: false,
      updatedBy: "admin",
    });
    assert.equal(custom.enabled, true);
    assert.equal(custom.pausePostHog, false);
    assert.equal(custom.pauseCrons, true);
    assert.equal(custom.pauseNonIcpcRoutes, true);
    assert.equal(custom.minimalContestChrome, true);
  });

  it("soft-pauses heavy community routes while protecting all ICPC, IDE, worker, and admin routes", () => {
    assert.equal(isPathSoftPausedInContestDayMode("/duels"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/duels/123"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/minidiv/live"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/tournaments"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/wrapped/2026"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/training/tracks"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/shop"), true);
    assert.equal(isPathSoftPausedInContestDayMode("/leaderboard"), true);

    assert.equal(isPathSoftPausedInContestDayMode("/icpc/psut-2026"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/c/PSUT26"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/admin"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/login"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/api/icpc/psut/state"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/api/ide/public-run"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/api/judge-workers/claim"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/api/health"), false);
    assert.equal(isPathSoftPausedInContestDayMode("/"), false);
  });

  it("identifies contestant focus routes cleanly", () => {
    assert.equal(isContestFocusPath("/icpc/psut-2026"), true);
    assert.equal(isContestFocusPath("/c/CODE123"), true);
    assert.equal(isContestFocusPath("/icpc"), true);
    assert.equal(isContestFocusPath("/admin"), false);
    assert.equal(isContestFocusPath("/duels"), false);
  });
});
