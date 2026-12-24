import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ARENA_TIPS, pickTipIndex, tipsForSurface } from "./tips";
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
  it("keeps the tip list intentionally compact", () => {
    assert.ok(ARENA_TIPS.length <= 10, `expected <= 10 curated tips, got ${ARENA_TIPS.length}`);
  });

  it("serves public tips when signed out and hides member/admin tips", () => {
    const tips = tipsForSurface(null, "home");
    assert.ok(tips.length >= 2);
    assert.ok(tips.some((t) => t.id === "cmd-k"));
    assert.ok(!tips.some((t) => t.id === "admin-test-accounts"));
    assert.ok(!tips.some((t) => t.id === "gitgud-by-letter"));
  });

  it("tailors setup, Discord, and coaching tips to viewer state", () => {
    const needsHandle = tipsForSurface(makeCtx({ signedIn: true, member: false }), "home");
    assert.ok(needsHandle.some((t) => t.id === "setup-handle"));

    const unlinked = tipsForSurface(
      makeCtx({ hasDiscord: false, discordOAuthReady: true }),
      "home",
    );
    const discordTip = unlinked.find((t) => t.id === "connect-discord");
    assert.ok(discordTip);
    assert.equal(discordTip.href, "/auth/discord?src=nudge");
    assert.ok(unlinked.some((t) => t.id === "gitgud-by-letter"));

    const linked = tipsForSurface(makeCtx({ hasDiscord: true }), "home");
    assert.ok(!linked.some((t) => t.id === "connect-discord"));
  });

  it("includes coach and admin tips only for matching roles", () => {
    const adminTips = tipsForSurface(
      makeCtx({ isAdmin: true, trainees: ["student1"] }),
      "home",
    );
    assert.ok(adminTips.some((t) => t.id === "coach-bulk-blocks"));
    assert.ok(adminTips.some((t) => t.id === "admin-test-accounts"));
  });

  it("picks deterministic non-negative indices and handles non-finite seeds", () => {
    assert.equal(pickTipIndex(0, 5), 0);
    assert.equal(pickTipIndex(5, 7), 2);
    assert.equal(pickTipIndex(5, -3), 3);
    assert.equal(pickTipIndex(5, Number.NaN), 0);
    assert.equal(pickTipIndex(5, Number.POSITIVE_INFINITY), 0);
  });
});
