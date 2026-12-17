import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDeskQrUrl,
  computeWaitUrgency,
  formatRunnerInviteExpiry,
  getRunnerQrCapabilities,
  isRunnerInviteActive,
  partitionDeskBalloons,
  sanitizeRunnerInviteForViewer,
  selectBatchClaimIds,
} from "./icpc-runner-utils";

describe("computeWaitUrgency", () => {
  const base = Date.parse("2026-05-01T12:00:00Z");

  it("classifies <1m and <5m as normal", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:59:30Z", base), {
      minutes: 0,
      label: "<1m",
      level: "normal",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:56:00Z", base), {
      minutes: 4,
      label: "4m",
      level: "normal",
    });
  });

  it("classifies 5–9m as warn and >=10m as urgent", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:55:00Z", base), {
      minutes: 5,
      label: "5m",
      level: "warn",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T11:48:00Z", base), {
      minutes: 12,
      label: "12m",
      level: "urgent",
    });
    assert.deepEqual(computeWaitUrgency("2026-05-01T10:45:00Z", base), {
      minutes: 75,
      label: "1h 15m",
      level: "urgent",
    });
  });

  it("clamps future timestamps safely", () => {
    assert.deepEqual(computeWaitUrgency("2026-05-01T12:05:00Z", base), {
      minutes: 0,
      label: "<1m",
      level: "normal",
    });
  });
});

describe("partitionDeskBalloons", () => {
  const sample = [
    { id: "b1", teamId: "t1", status: "claimed" as const, claimedBy: "u1" },
    { id: "b2", teamId: "t1", status: "claimed" as const, claimedBy: "u2" },
    { id: "b3", teamId: "t1", status: "unclaimed" as const, claimedBy: null },
    { id: "b4", teamId: "t1", status: "delivered" as const, claimedBy: "u1" },
    { id: "b5", teamId: "t2", status: "unclaimed" as const, claimedBy: null },
  ];

  it("separates current runner's claimed balloons from other runners' balloons", () => {
    const res = partitionDeskBalloons(sample, "t1", "u1", false);
    assert.deepEqual(
      res.readyToDeliver.map((b) => b.id),
      ["b1"],
    );
    assert.deepEqual(
      res.claimedByOther.map((b) => b.id),
      ["b2"],
    );
    assert.deepEqual(
      res.unclaimed.map((b) => b.id),
      ["b3"],
    );
    assert.equal(res.deliveredCount, 1);
    assert.equal(res.totalForDesk, 4);
  });

  it("lets managers deliver any claimed balloon for the desk", () => {
    const res = partitionDeskBalloons(sample, "t1", "u3", true);
    assert.deepEqual(
      res.readyToDeliver.map((b) => b.id),
      ["b1", "b2"],
    );
    assert.deepEqual(res.claimedByOther, []);
  });
});

describe("selectBatchClaimIds & buildDeskQrUrl", () => {
  it("caps batch claims to the requested limit", () => {
    const items = [
      { id: "1", status: "unclaimed" },
      { id: "2", status: "claimed" },
      { id: "3", status: "unclaimed" },
      { id: "4", status: "unclaimed" },
      { id: "5", status: "unclaimed" },
    ];
    assert.deepEqual(selectBatchClaimIds(items, 3), ["1", "3", "4"]);
  });

  it("builds a zero-secret desk QR URL", () => {
    assert.equal(
      buildDeskQrUrl("https://arena.psutacm.com/", "jcpc-2026", "team-uuid-1", "Lab A"),
      "https://arena.psutacm.com/icpc/jcpc-2026/balloons?desk=team-uuid-1&lab=Lab+A",
    );
  });
});

describe("Runner QR permissions, expiry, and viewer sanitization", () => {
  const now = Date.parse("2026-05-01T10:00:00Z");
  const baseConfig = {
    code: "secret-runner-token-1234",
    enabled: true,
    createdAt: "2026-05-01T09:00:00Z",
    createdBy: null,
    runnerAccess: "managers_only" as const,
    expiresAt: "2026-05-01T11:30:00Z",
  };

  it("formats expiry countdowns accurately including sub-second and non-finite boundaries", () => {
    assert.equal(formatRunnerInviteExpiry(null, now), null);
    assert.equal(formatRunnerInviteExpiry("2026-05-01T10:00:30Z", Number.NaN), null);
    assert.equal(formatRunnerInviteExpiry("2026-05-01T10:00:00.500Z", now), "<1m left");
    assert.equal(formatRunnerInviteExpiry("2026-05-01T10:00:30Z", now), "<1m left");
    assert.equal(formatRunnerInviteExpiry("2026-05-01T10:42:00Z", now), "42m left");
    assert.equal(formatRunnerInviteExpiry("2026-05-01T11:30:00Z", now), "1h 30m left");
    assert.equal(formatRunnerInviteExpiry("2026-05-01T10:00:00.000Z", now), "Expired");
    assert.equal(formatRunnerInviteExpiry("2026-05-01T09:59:59Z", now), "Expired");
    assert.equal(isRunnerInviteActive(baseConfig, now), true);
    assert.equal(isRunnerInviteActive(baseConfig, Number.NaN), false);
    assert.equal(isRunnerInviteActive({ ...baseConfig, expiresAt: "2026-05-01T10:00:00.500Z" }, now), true);
    assert.equal(isRunnerInviteActive({ ...baseConfig, expiresAt: "2026-05-01T10:00:00.000Z" }, now), false);
    assert.equal(isRunnerInviteActive({ ...baseConfig, expiresAt: "2026-05-01T09:59:59Z" }, now), false);
  });

  it("blocks regular runners in managers_only mode and never leaks invite codes", () => {
    const caps = getRunnerQrCapabilities(baseConfig, { canManage: false, canRun: true }, now);
    assert.equal(caps.canViewCard, false);
    assert.equal(caps.canCreateOrRotate, false);
    assert.equal(sanitizeRunnerInviteForViewer(baseConfig, { canManage: false, canRun: true }, now), null);
    // Unauthorized viewer with neither manage nor run receives null
    assert.equal(sanitizeRunnerInviteForViewer(baseConfig, { canManage: false, canRun: false }, now), null);
    // Manager always receives full config
    assert.equal(sanitizeRunnerInviteForViewer(baseConfig, { canManage: true, canRun: false }, now)?.code, baseConfig.code);
  });

  it("allows read-only sharing for regular runners in runners_share mode only while active", () => {
    const shareCfg = { ...baseConfig, runnerAccess: "runners_share" as const };
    const activeCaps = getRunnerQrCapabilities(shareCfg, { canManage: false, canRun: true }, now);
    assert.equal(activeCaps.canViewCard, true);
    assert.equal(activeCaps.isReadOnlyShare, true);
    assert.equal(activeCaps.canCreateOrRotate, false);
    assert.equal(activeCaps.canConfigurePolicy, false);
    assert.equal(
      sanitizeRunnerInviteForViewer(shareCfg, { canManage: false, canRun: true }, now)?.code,
      shareCfg.code,
    );

    const expiredCfg = { ...shareCfg, expiresAt: "2026-05-01T09:00:00Z" };
    assert.equal(getRunnerQrCapabilities(expiredCfg, { canManage: false, canRun: true }, now).canViewCard, false);
    assert.equal(sanitizeRunnerInviteForViewer(expiredCfg, { canManage: false, canRun: true }, now), null);
  });

  it("allows regular runners to create/rotate in runners_create mode without leaking disabled or expired codes", () => {
    const createCfg = { ...baseConfig, runnerAccess: "runners_create" as const, enabled: false };
    const caps = getRunnerQrCapabilities(createCfg, { canManage: false, canRun: true }, now);
    assert.equal(caps.canViewCard, true);
    assert.equal(caps.canCreateOrRotate, true);
    assert.equal(caps.canConfigurePolicy, false);

    const sanitized = sanitizeRunnerInviteForViewer(createCfg, { canManage: false, canRun: true }, now);
    assert.equal(sanitized?.runnerAccess, "runners_create");
    assert.equal(sanitized?.enabled, false);
    assert.equal(sanitized?.code, "");

    // Expired runners_create config also strips the expired code while preserving creator card access
    const expiredCreate = {
      ...baseConfig,
      runnerAccess: "runners_create" as const,
      enabled: true,
      expiresAt: "2026-05-01T09:00:00Z",
    };
    const sanitizedExpired = sanitizeRunnerInviteForViewer(expiredCreate, { canManage: false, canRun: true }, now);
    assert.equal(sanitizedExpired?.runnerAccess, "runners_create");
    assert.equal(sanitizedExpired?.enabled, false);
    assert.equal(sanitizedExpired?.code, "");
  });
});
