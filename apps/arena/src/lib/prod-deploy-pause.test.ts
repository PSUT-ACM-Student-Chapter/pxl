import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PROD_DEPLOY_PAUSE_STATE,
  MAX_PAUSE_REASON_LEN,
  normalizePauseReason,
  parseProdDeployPauseValue,
  serializeProdDeployPauseState,
} from "./prod-deploy-pause-core";

describe("prod-deploy-pause-core", () => {
  it("defaults to unpaused for null, empty, or malformed values", () => {
    assert.deepEqual(parseProdDeployPauseValue(null), DEFAULT_PROD_DEPLOY_PAUSE_STATE);
    assert.deepEqual(parseProdDeployPauseValue(""), DEFAULT_PROD_DEPLOY_PAUSE_STATE);
    assert.deepEqual(parseProdDeployPauseValue("not-json"), DEFAULT_PROD_DEPLOY_PAUSE_STATE);
    assert.deepEqual(parseProdDeployPauseValue("[]"), DEFAULT_PROD_DEPLOY_PAUSE_STATE);
    assert.deepEqual(parseProdDeployPauseValue("false"), DEFAULT_PROD_DEPLOY_PAUSE_STATE);
  });

  it("supports bare '1' / 'true' legacy markers and JSON round-trips", () => {
    assert.equal(parseProdDeployPauseValue("1").paused, true);
    assert.equal(parseProdDeployPauseValue("true").paused, true);

    const saved = serializeProdDeployPauseState({
      paused: true,
      updatedAt: "2026-12-18T12:00:00.000Z",
      updatedBy: "admin@psut.edu.jo",
      reason: "  ICPC\nContest   Freeze  ",
    });
    assert.deepEqual(parseProdDeployPauseValue(saved), {
      paused: true,
      updatedAt: "2026-12-18T12:00:00.000Z",
      updatedBy: "admin@psut.edu.jo",
      reason: "ICPC Contest Freeze",
    });
  });

  it("clears reason when unpaused and caps long reasons", () => {
    const longReason = "x".repeat(MAX_PAUSE_REASON_LEN + 40);
    assert.equal(normalizePauseReason(longReason)?.length, MAX_PAUSE_REASON_LEN);
    assert.equal(normalizePauseReason("   \t\r\n  "), null);

    const resumed = serializeProdDeployPauseState({
      paused: false,
      updatedAt: "2026-12-18T18:00:00.000Z",
      updatedBy: "admin",
      reason: "should be stripped",
    });
    assert.equal(parseProdDeployPauseValue(resumed).reason, null);
    assert.equal(parseProdDeployPauseValue(resumed).paused, false);
  });
});
