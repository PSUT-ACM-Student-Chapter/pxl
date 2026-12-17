import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyRunnerInviteMutation,
  buildRunnerJoinPath,
  buildRunnerJoinUrl,
  generateRunnerInviteCode,
  isPlausibleRunnerShareRef,
  parseRunnerInviteConfig,
  prepareRunnerInviteForViewer,
  runnerInviteKvKey,
  signRunnerShareRef,
  verifyRunnerInviteCode,
  verifyRunnerShareRef,
} from "./icpc-runner-invite";

process.env.APP_SECRET ??= "test-secret-test-secret-test-secret-42";

describe("icpc-runner-invite", () => {
  it("generates URL-safe random codes with sufficient entropy", () => {
    const a = generateRunnerInviteCode();
    const b = generateRunnerInviteCode();
    assert.ok(a.length >= 20);
    assert.match(a, /^[A-Za-z0-9_-]+$/);
    assert.notEqual(a, b);
  });

  it("parses valid KV JSON with defaults for legacy configs and rejects malformed/short codes", () => {
    const uid = "11111111-2222-3333-4444-555555555555";
    const legacy = parseRunnerInviteConfig(
      JSON.stringify({ code: "abc123def456ghi789", enabled: true, createdAt: "2026-01-01T00:00:00Z", createdBy: uid }),
    );
    assert.deepEqual(legacy, {
      code: "abc123def456ghi789",
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      createdBy: uid,
      runnerAccess: "managers_only",
      expiresAt: null,
    });

    const full = parseRunnerInviteConfig(
      JSON.stringify({
        code: "abc123def456ghi789",
        enabled: true,
        createdAt: "2026-01-01T00:00:00Z",
        createdBy: uid,
        runnerAccess: "runners_create",
        expiresAt: "2026-05-01T12:00:00.000Z",
      }),
    );
    assert.equal(full?.runnerAccess, "runners_create");
    assert.equal(full?.expiresAt, "2026-05-01T12:00:00.000Z");

    const nonUuidCreator = parseRunnerInviteConfig(
      JSON.stringify({
        code: "abc123def456ghi789",
        enabled: true,
        createdBy: "not-a-uuid",
        runnerAccess: "invalid_mode",
        expiresAt: "not-a-date",
      }),
    );
    assert.equal(nonUuidCreator?.createdBy, null);
    assert.equal(nonUuidCreator?.runnerAccess, "managers_only");
    assert.equal(nonUuidCreator?.expiresAt, null);

    assert.equal(parseRunnerInviteConfig(JSON.stringify({ code: "short", enabled: true })), null);
    assert.equal(parseRunnerInviteConfig("not-json"), null);
    assert.equal(parseRunnerInviteConfig(null), null);
  });

  it("verifies enabled non-expired codes in constant time and rejects disabled, expired, or mismatched codes", () => {
    const now = Date.parse("2026-05-01T10:00:00Z");
    const enabled = {
      code: "runner-secret-token-1234",
      enabled: true,
      createdAt: "2026-05-01T09:00:00Z",
      createdBy: null,
      runnerAccess: "runners_share" as const,
      expiresAt: "2026-05-01T11:00:00Z",
    };
    assert.equal(verifyRunnerInviteCode(enabled, "runner-secret-token-1234", now), true);
    assert.equal(verifyRunnerInviteCode(enabled, "  runner-secret-token-1234  ", now), true);
    assert.equal(verifyRunnerInviteCode(enabled, "wrong-token", now), false);
    assert.equal(verifyRunnerInviteCode(enabled, "", now), false);
    assert.equal(verifyRunnerInviteCode({ ...enabled, enabled: false }, "runner-secret-token-1234", now), false);
    assert.equal(
      verifyRunnerInviteCode(enabled, "runner-secret-token-1234", Date.parse("2026-05-01T11:00:01Z")),
      false,
    );
  });

  it("signs and verifies HMAC referral tokens bound to contestId and active QR code", () => {
    const uid = "11111111-2222-3333-4444-555555555555";
    const otherUid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const token = signRunnerShareRef("contest-1", "runner-secret-token-1234", uid.toUpperCase());
    assert.ok(token);
    assert.equal(isPlausibleRunnerShareRef(token), true);
    assert.equal(verifyRunnerShareRef("contest-1", "runner-secret-token-1234", token), uid);

    // Tampered userId, rotated QR code, or different contest all fail verification
    const sigPart = token.split(".")[1];
    assert.equal(verifyRunnerShareRef("contest-1", "runner-secret-token-1234", `${otherUid}.${sigPart}`), null);
    assert.equal(verifyRunnerShareRef("contest-1", "rotated-secret-token-9999", token), null);
    assert.equal(verifyRunnerShareRef("contest-2", "runner-secret-token-1234", token), null);
    // Unsigned raw UUID, empty contestId, or short code are rejected
    assert.equal(isPlausibleRunnerShareRef(uid), false);
    assert.equal(verifyRunnerShareRef("contest-1", "runner-secret-token-1234", uid), null);
    assert.equal(verifyRunnerShareRef("", "runner-secret-token-1234", token), null);
    assert.equal(verifyRunnerShareRef("contest-1", "short", token), null);

    // prepareRunnerInviteForViewer signs token only when active & visible
    const now = Date.parse("2026-05-01T10:00:00Z");
    const activeCfg = {
      code: "runner-secret-token-1234",
      enabled: true,
      createdAt: "2026-05-01T09:00:00Z",
      createdBy: null,
      runnerAccess: "runners_share" as const,
      expiresAt: "2026-05-01T11:00:00Z",
    };
    const forRunner = prepareRunnerInviteForViewer(
      "contest-1",
      activeCfg,
      uid,
      { canManage: false, canRun: true },
      now,
    );
    assert.equal(forRunner.runnerInvite?.code, activeCfg.code);
    assert.equal(verifyRunnerShareRef("contest-1", activeCfg.code, forRunner.runnerShareRef), uid);

    const forBlockedRunner = prepareRunnerInviteForViewer(
      "contest-1",
      { ...activeCfg, runnerAccess: "managers_only" },
      uid,
      { canManage: false, canRun: true },
      now,
    );
    assert.equal(forBlockedRunner.runnerInvite, null);
    assert.equal(forBlockedRunner.runnerShareRef, null);
  });

  it("enforces runner invite state transitions, code regeneration on re-enable, and non-manager boundaries", () => {
    const now = Date.parse("2026-05-01T10:00:00Z");
    const adminId = "11111111-2222-3333-4444-555555555555";
    const runnerId = "22222222-3333-4444-5555-666666666666";
    let seq = 0;
    const gen = () => `fresh-secret-code-${++seq}`;

    // Unauthorized caller (!canManage && !canRun) is rejected
    const unauth = applyRunnerInviteMutation({
      existing: null,
      input: { action: "enable" },
      actorUserId: runnerId,
      canManage: false,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(unauth.ok, false);

    // Admin pre-grants runners_create before any QR is enabled
    const grant = applyRunnerInviteMutation({
      existing: null,
      input: { action: "update_policy", runnerAccess: "runners_create" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(grant.ok, true);
    assert.equal(grant.next.enabled, false);
    assert.equal(grant.next.runnerAccess, "runners_create");

    // Regular runner creates a QR when runners_create is enabled -> generates a FRESH code & updates createdBy
    const runnerEnable = applyRunnerInviteMutation({
      existing: grant.next,
      input: { action: "enable", expiresInMinutes: 30 },
      actorUserId: runnerId,
      canManage: false,
      canRun: true,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(runnerEnable.ok, true);
    assert.equal(runnerEnable.next.enabled, true);
    assert.notEqual(runnerEnable.next.code, grant.next.code);
    assert.equal(runnerEnable.next.createdBy, runnerId);
    assert.equal(runnerEnable.next.expiresAt, "2026-05-01T10:30:00.000Z");

    // Regular runner can rotate and disable in runners_create mode
    const runnerRotate = applyRunnerInviteMutation({
      existing: runnerEnable.next,
      input: { action: "rotate" },
      actorUserId: runnerId,
      canManage: false,
      canRun: true,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(runnerRotate.ok, true);
    assert.notEqual(runnerRotate.next.code, runnerEnable.next.code);
    assert.equal(runnerRotate.next.runnerAccess, "runners_create");

    // Non-manager cannot smuggle a different runnerAccess via enable/rotate/disable
    for (const action of ["enable", "rotate", "disable"] as const) {
      const smuggle = applyRunnerInviteMutation({
        existing: runnerRotate.next,
        input: { action, runnerAccess: "managers_only" },
        actorUserId: runnerId,
        canManage: false,
        canRun: true,
        contestStatus: "running",
        nowMs: now,
        generateCode: gen,
      });
      assert.equal(smuggle.ok, false);
    }

    const runnerDisable = applyRunnerInviteMutation({
      existing: runnerRotate.next,
      input: { action: "disable" },
      actorUserId: runnerId,
      canManage: false,
      canRun: true,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(runnerDisable.ok, true);
    assert.equal(runnerDisable.next.enabled, false);
    assert.equal(runnerDisable.next.runnerAccess, "runners_create");

    // Updating expiry on an ALREADY active QR preserves the existing code
    const extendExpiry = applyRunnerInviteMutation({
      existing: runnerRotate.next,
      input: { action: "enable", expiresInMinutes: 120 },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(extendExpiry.ok, true);
    assert.equal(extendExpiry.next.code, runnerRotate.next.code);
    assert.equal(extendExpiry.message, "Updated QR auto-expiry.");

    // Disabling then re-enabling NEVER resurrects the old code
    const disabled = applyRunnerInviteMutation({
      existing: extendExpiry.next,
      input: { action: "disable" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(disabled.ok, true);
    assert.equal(disabled.next.enabled, false);

    const reEnabled = applyRunnerInviteMutation({
      existing: disabled.next,
      input: { action: "enable", expiresInMinutes: 60 },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(reEnabled.ok, true);
    assert.notEqual(reEnabled.next.code, disabled.next.code);
    assert.equal(reEnabled.next.createdBy, adminId);

    // Rotating or re-enabling an EXPIRED QR without explicit expiresInMinutes defaults to 60m from now
    const expiredCfg = { ...reEnabled.next, expiresAt: "2026-05-01T09:00:00.000Z" };
    const rotatedExpired = applyRunnerInviteMutation({
      existing: expiredCfg,
      input: { action: "rotate" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(rotatedExpired.ok, true);
    assert.equal(rotatedExpired.next.expiresAt, "2026-05-01T11:00:00.000Z");

    const reEnabledExpired = applyRunnerInviteMutation({
      existing: expiredCfg,
      input: { action: "enable" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(reEnabledExpired.ok, true);
    assert.notEqual(reEnabledExpired.next.code, expiredCfg.code);
    assert.equal(reEnabledExpired.next.expiresAt, "2026-05-01T11:00:00.000Z");

    // update_policy on an expired invite must NEVER silently resurrect it or change its expiry
    const policyOnExpired = applyRunnerInviteMutation({
      existing: expiredCfg,
      input: { action: "update_policy", runnerAccess: "runners_share", expiresInMinutes: 60 },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(policyOnExpired.ok, true);
    assert.equal(policyOnExpired.next.enabled, false);
    assert.equal(policyOnExpired.next.expiresAt, expiredCfg.expiresAt);

    // Archived contest blocks everything except disable
    const archivedPolicy = applyRunnerInviteMutation({
      existing: reEnabled.next,
      input: { action: "update_policy", runnerAccess: "runners_create" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "archived",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(archivedPolicy.ok, false);

    const archivedDisable = applyRunnerInviteMutation({
      existing: reEnabled.next,
      input: { action: "disable" },
      actorUserId: adminId,
      canManage: true,
      canRun: false,
      contestStatus: "archived",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(archivedDisable.ok, true);

    // Non-manager escalation attempts are blocked
    const runnerPolicyEsc = applyRunnerInviteMutation({
      existing: reEnabled.next,
      input: { action: "update_policy", runnerAccess: "managers_only" },
      actorUserId: runnerId,
      canManage: false,
      canRun: true,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(runnerPolicyEsc.ok, false);

    const runnerInShareMode = applyRunnerInviteMutation({
      existing: { ...reEnabled.next, runnerAccess: "runners_share" },
      input: { action: "rotate" },
      actorUserId: runnerId,
      canManage: false,
      canRun: true,
      contestStatus: "running",
      nowMs: now,
      generateCode: gen,
    });
    assert.equal(runnerInShareMode.ok, false);
  });

  it("builds lab-scoped, referral-attributed, and contest-wide join paths & URLs", () => {
    assert.equal(runnerInviteKvKey("cid-1"), "icpc:runner-invite:cid-1");
    assert.equal(buildRunnerJoinPath("pcpc-2026", "tok123"), "/icpc/pcpc-2026/join-runner?code=tok123");
    assert.equal(buildRunnerJoinPath("pcpc-2026", "tok123", "ALL"), "/icpc/pcpc-2026/join-runner?code=tok123");
    assert.equal(
      buildRunnerJoinPath("pcpc-2026", "tok123", "Lab 101", "ref-user-1.sig"),
      "/icpc/pcpc-2026/join-runner?code=tok123&lab=Lab+101&ref=ref-user-1.sig",
    );
    assert.equal(
      buildRunnerJoinUrl("https://arena.psutacm.com/", "pcpc-2026", "tok123", "Lab 101"),
      "https://arena.psutacm.com/icpc/pcpc-2026/join-runner?code=tok123&lab=Lab+101",
    );
  });
});
