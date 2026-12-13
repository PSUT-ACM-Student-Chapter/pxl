import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickTipIndex, tipsForSurface } from "./tips";
import type { TourContext } from "./tours";

function makeCtx(patch: Partial<TourContext> = {}): TourContext {
  return {
    signedIn: true,
    member: true,
    profile: "/u/tester",
    isAdmin: false,
    isDeveloper: false,
    isHeadOfTraining: false,
    trainerTracks: [],
    hiitManager: false,
    formsManager: false,
    contestModeManager: false,
    tournamentCreator: false,
    coachingManager: false,
    hasCoach: false,
    trainees: [],
    hasDiscord: false,
    discordInviteUrl: null,
    ...patch,
  };
}

describe("tips", () => {
  it("serves public tips when signed out and hides member/admin tips", () => {
    const tips = tipsForSurface(null, "home");
    assert.ok(tips.length >= 2);
    assert.ok(tips.some((t) => t.id === "cmd-k"));
    assert.ok(!tips.some((t) => t.id === "admin-test-accounts"));
    assert.ok(!tips.some((t) => t.id === "gitgud-by-letter"));
  });

  it("tailors setup, notifications, Discord, and coaching tips to viewer state", () => {
    const needsHandle = tipsForSurface(makeCtx({ signedIn: true, member: false }), "home");
    assert.ok(needsHandle.some((t) => t.id === "setup-handle"));
    assert.ok(needsHandle.some((t) => t.id === "notifications-control"));

    const unlinked = tipsForSurface(
      makeCtx({ hasDiscord: false, hasCoach: false, discordOAuthReady: true }),
      "post-problem",
    );
    const discordTip = unlinked.find((t) => t.id === "connect-discord");
    assert.ok(discordTip);
    assert.equal(discordTip.href, "/auth/discord?src=nudge");
    assert.ok(unlinked.some((t) => t.id === "join-coach-pool"));
    assert.ok(unlinked.some((t) => t.id === "notifications-control"));
    assert.ok(unlinked.some((t) => t.id === "live-standings"));
    assert.ok(!unlinked.some((t) => t.id === "coach-timed-hints"));

    const linkedCoached = tipsForSurface(makeCtx({ hasDiscord: true, hasCoach: true }), "post-problem");
    assert.ok(!linkedCoached.some((t) => t.id === "connect-discord"));
    assert.ok(!linkedCoached.some((t) => t.id === "join-coach-pool"));
    assert.ok(linkedCoached.some((t) => t.id === "coach-timed-hints"));
  });

  it("includes coach, trainer, manager, and admin tips only for matching roles", () => {
    const adminTips = tipsForSurface(
      makeCtx({ isAdmin: true, trainees: ["student1"], trainerTracks: [{ slug: "l1", name: "L1" }], formsManager: true }),
      "home",
    );
    assert.ok(adminTips.some((t) => t.id === "coach-bulk-blocks"));
    assert.ok(adminTips.some((t) => t.id === "trainer-clone-archive"));
    assert.ok(adminTips.some((t) => t.id === "forms-templates"));
    assert.ok(adminTips.some((t) => t.id === "admin-test-accounts"));
  });

  it("serves tailored tips for settings and notifications surfaces", () => {
    const settingsTips = tipsForSurface(makeCtx({ hasDiscord: false }), "settings");
    assert.ok(settingsTips.some((t) => t.id === "settings-push-and-inbox"));
    assert.ok(settingsTips.some((t) => t.id === "connect-discord"));
    assert.ok(!settingsTips.some((t) => t.href === "/me"), "settings tips should not self-link to /me");

    const notifTips = tipsForSurface(makeCtx({ hasDiscord: true }), "notifications");
    assert.ok(notifTips.some((t) => t.id === "notifications-push-guide"));
    assert.ok(notifTips.some((t) => t.id === "notifications-mute-tracks"));
    assert.ok(!notifTips.some((t) => t.id === "connect-discord"));
  });

  it("picks deterministic non-negative indices and handles non-finite seeds", () => {
    assert.equal(pickTipIndex(0, 5), 0);
    assert.equal(pickTipIndex(5, 7), 2);
    assert.equal(pickTipIndex(5, -3), 3);
    assert.equal(pickTipIndex(5, Number.NaN), 0);
    assert.equal(pickTipIndex(5, Number.POSITIVE_INFINITY), 0);
  });
});
