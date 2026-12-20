import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ICPC_ROLE_POLICY,
  globalCapabilitiesForStaffRoles,
  icpcRolePolicyKvKey,
  parseIcpcRolePolicy,
  resolveEventStaffRoles,
  resolveStaffCapabilities,
} from "./icpc-roles";
import { maskEmailForDelegator } from "./icpc-judge-invite-utils";

describe("icpc-roles policy parsing and capability resolution", () => {
  it("returns default policy on null or malformed JSON", () => {
    assert.deepEqual(parseIcpcRolePolicy(null), DEFAULT_ICPC_ROLE_POLICY);
    assert.deepEqual(parseIcpcRolePolicy("not-json{"), DEFAULT_ICPC_ROLE_POLICY);
    assert.equal(icpcRolePolicyKvKey("abc-123"), "icpc:role-policy:abc-123");
  });

  it("sanitizes unknown capabilities and disallowed notification roles", () => {
    const parsed = parseIcpcRolePolicy(
      JSON.stringify({
        roleCapabilities: {
          judge: ["icpc.judge", "policy.manage", "icpc.judge", "bogus"],
          balloon_runner: ["icpc.balloons.run", "icpc.balloons.manage"],
        },
        contestantAccess: {
          allowClarifications: false,
          allowPrintQueue: "yes",
          allowScoreboard: true,
        },
        notifications: {
          balloons: ["balloon_runner", "contestant", "unknown"],
          domjudge_alerts: ["admin", "balloon_runner"],
          contest_announcements: [],
        },
        includeGlobalAdminsInNotifications: false,
      }),
    );

    assert.deepEqual(parsed.roleCapabilities.judge, ["icpc.judge"]);
    assert.deepEqual(parsed.roleCapabilities.balloon_runner, ["icpc.balloons.run", "icpc.balloons.manage"]);
    assert.equal(parsed.contestantAccess.allowClarifications, false);
    assert.equal(parsed.contestantAccess.allowPrintQueue, true); // fallback on non-boolean
    assert.equal(parsed.contestantAccess.allowScoreboard, true);
    assert.deepEqual(parsed.notifications.balloons, ["balloon_runner"]);
    assert.deepEqual(parsed.notifications.domjudge_alerts, ["admin"]); // balloon_runner stripped
    assert.deepEqual(parsed.notifications.contest_announcements, []);
    assert.equal(parsed.includeGlobalAdminsInNotifications, false);
  });

  it("resolves per-contest staff capabilities from policy while keeping admin full-access", () => {
    const custom = parseIcpcRolePolicy(
      JSON.stringify({
        roleCapabilities: {
          judge: ["icpc.judge"],
          balloon_runner: ["icpc.balloons.run", "icpc.balloons.manage"],
        },
      }),
    );

    assert.deepEqual([...resolveStaffCapabilities(["judge"], custom)].sort(), ["icpc.judge"]);
    assert.deepEqual([...resolveStaffCapabilities(["balloon_runner"], custom)].sort(), [
      "icpc.balloons.manage",
      "icpc.balloons.run",
    ]);
    assert.equal(resolveStaffCapabilities(["admin"], custom).has("icpc.manage"), true);
    assert.equal(resolveStaffCapabilities(["admin"], custom).has("icpc.judge"), true);
    assert.equal(resolveStaffCapabilities(["admin"], custom).has("icpc.judge.delegate"), true);
    assert.equal(resolveStaffCapabilities(["admin"], custom).has("icpc.balloons.manage"), true);

    const delegating = parseIcpcRolePolicy(
      JSON.stringify({
        roleCapabilities: {
          judge: ["icpc.judge", "icpc.judge.delegate"],
        },
      }),
    );
    assert.equal(resolveStaffCapabilities(["judge"], delegating).has("icpc.judge.delegate"), true);
  });

  it("resolves event recipient roles and global Policy Engine capabilities", () => {
    const policy = parseIcpcRolePolicy(
      JSON.stringify({
        notifications: {
          balloons: ["balloon_runner"],
          clarifications: ["judge"],
          contest_announcements: ["contestant"],
        },
      }),
    );

    assert.deepEqual(resolveEventStaffRoles("balloons", policy), ["balloon_runner"]);
    assert.deepEqual(resolveEventStaffRoles("clarifications", policy), ["judge"]);
    assert.deepEqual(resolveEventStaffRoles("contest_announcements", policy), []);
    assert.deepEqual(globalCapabilitiesForStaffRoles(["balloon_runner"]).sort(), [
      "icpc.balloons.manage",
      "icpc.balloons.run",
    ]);
    assert.deepEqual(globalCapabilitiesForStaffRoles(["admin", "judge"]).sort(), [
      "icpc.judge",
      "icpc.manage",
    ]);
  });

  it("masks judge emails safely for delegated views", () => {
    assert.equal(maskEmailForDelegator("alice.smith@psut.edu.jo"), "al***@psut.edu.jo");
    assert.equal(maskEmailForDelegator("ab@example.com"), "ab***@example.com");
    assert.equal(maskEmailForDelegator("a@example.com"), "***");
    assert.equal(maskEmailForDelegator("not-an-email"), "***");
    assert.equal(maskEmailForDelegator(""), "***");
  });
});
