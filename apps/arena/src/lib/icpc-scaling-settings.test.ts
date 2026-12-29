import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_ICPC_SCALING_SETTINGS,
  detectScalingPreset,
  ICPC_SCALING_BOUNDS,
  ICPC_SCALING_PRESETS,
  normalizeIcpcScalingSettings,
  parseIcpcScalingSettings,
} from "./icpc-scaling-settings-core";

describe("icpc-scaling-settings-core", () => {
  it("parses defaults safely and detects named presets accurately", () => {
    assert.deepEqual(parseIcpcScalingSettings(null), DEFAULT_ICPC_SCALING_SETTINGS);
    assert.deepEqual(parseIcpcScalingSettings("not-json"), DEFAULT_ICPC_SCALING_SETTINGS);

    assert.equal(detectScalingPreset(ICPC_SCALING_PRESETS.large), "large");
    assert.equal(detectScalingPreset(ICPC_SCALING_PRESETS.standard), "standard");
    assert.equal(
      detectScalingPreset({ ...ICPC_SCALING_PRESETS.large, sseContestantCap: 3_000 }),
      "custom",
    );
  });

  it("clamps numeric knobs to safe bounds and restricts scoreboard TTL to allowed options", () => {
    const normalized = normalizeIcpcScalingSettings({
      sseContestantCap: 999_999,
      natLoginIpCap: 1,
      teamLoginUserCap: 0,
      ideGlobalRunsPerHour: -50,
      ideTeamRunsPerHour: 9_999,
      maxIdeWaiters: 9_999,
      scoreboardCacheTtlMs: 7_777, // not in [2500, 10000, 15000]
    });

    assert.equal(normalized.sseContestantCap, ICPC_SCALING_BOUNDS.sseContestantCap.max);
    assert.equal(normalized.natLoginIpCap, ICPC_SCALING_BOUNDS.natLoginIpCap.min);
    assert.equal(normalized.teamLoginUserCap, ICPC_SCALING_BOUNDS.teamLoginUserCap.min);
    assert.equal(normalized.ideGlobalRunsPerHour, ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.min);
    assert.equal(normalized.ideTeamRunsPerHour, ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.max);
    assert.equal(normalized.maxIdeWaiters, ICPC_SCALING_BOUNDS.maxIdeWaiters.max);
    assert.equal(normalized.scoreboardCacheTtlMs, DEFAULT_ICPC_SCALING_SETTINGS.scoreboardCacheTtlMs);

    const validTtl = normalizeIcpcScalingSettings({ scoreboardCacheTtlMs: 15_000 });
    assert.equal(validTtl.scoreboardCacheTtlMs, 15_000);
  });
});
