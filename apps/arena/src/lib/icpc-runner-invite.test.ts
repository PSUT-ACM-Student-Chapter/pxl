import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRunnerJoinPath,
  buildRunnerJoinUrl,
  generateRunnerInviteCode,
  parseRunnerInviteConfig,
  runnerInviteKvKey,
  verifyRunnerInviteCode,
} from "./icpc-runner-invite";

describe("icpc-runner-invite", () => {
  it("generates URL-safe random codes with sufficient entropy", () => {
    const a = generateRunnerInviteCode();
    const b = generateRunnerInviteCode();
    assert.ok(a.length >= 20);
    assert.match(a, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(a, b);
  });

  it("parses valid KV JSON and rejects malformed or short codes", () => {
    const uid = "11111111-2222-3333-4444-555555555555";
    const valid = parseRunnerInviteConfig(
      JSON.stringify({ code: "abc123def456ghi789", enabled: true, createdAt: "2026-01-01T00:00:00Z", createdBy: uid }),
    );
    assert.deepEqual(valid, {
      code: "abc123def456ghi789",
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      createdBy: uid,
    });
    const nonUuidCreator = parseRunnerInviteConfig(
      JSON.stringify({ code: "abc123def456ghi789", enabled: true, createdBy: "not-a-uuid" }),
    );
    assert.equal(nonUuidCreator?.createdBy, null);
    assert.equal(parseRunnerInviteConfig(JSON.stringify({ code: "short", enabled: true })), null);
    assert.equal(parseRunnerInviteConfig("not-json"), null);
    assert.equal(parseRunnerInviteConfig(null), null);
  });

  it("verifies enabled codes in constant time and rejects disabled or mismatched codes", () => {
    const enabled = {
      code: "runner-secret-token-1234",
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      createdBy: null,
    };
    assert.equal(verifyRunnerInviteCode(enabled, "runner-secret-token-1234"), true);
    assert.equal(verifyRunnerInviteCode(enabled, "  runner-secret-token-1234  "), true);
    assert.equal(verifyRunnerInviteCode(enabled, "wrong-token"), false);
    assert.equal(verifyRunnerInviteCode(enabled, ""), false);
    assert.equal(verifyRunnerInviteCode({ ...enabled, enabled: false }, "runner-secret-token-1234"), false);
  });

  it("builds lab-scoped and contest-wide join paths & URLs", () => {
    assert.equal(runnerInviteKvKey("cid-1"), "icpc:runner-invite:cid-1");
    assert.equal(buildRunnerJoinPath("pcpc-2026", "tok123"), "/icpc/pcpc-2026/join-runner?code=tok123");
    assert.equal(buildRunnerJoinPath("pcpc-2026", "tok123", "ALL"), "/icpc/pcpc-2026/join-runner?code=tok123");
    assert.equal(
      buildRunnerJoinPath("pcpc-2026", "tok123", "Lab 101"),
      "/icpc/pcpc-2026/join-runner?code=tok123&lab=Lab+101",
    );
    assert.equal(
      buildRunnerJoinUrl("https://arena.psutacm.com/", "pcpc-2026", "tok123", "Lab 101"),
      "https://arena.psutacm.com/icpc/pcpc-2026/join-runner?code=tok123&lab=Lab+101",
    );
  });
});
