import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BLIND_HOUR_POLICY,
  evaluateBlindHourState,
  parseBlindHourPolicy,
} from "./icpc-blind-hour";

describe("icpc-blind-hour", () => {
  const endsAtMs = Date.parse("2026-12-12T15:00:00.000Z"); // 5h contest ending at 15:00
  const freezeStartMs = endsAtMs - 60 * 60_000; // 14:00

  it("stays unfrozen before blind hour, auto-freezes during blind hour, and stays locked after end until admin approves", () => {
    // Before blind hour (13:30)
    const before = evaluateBlindHourState({
      contestStatus: "running",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      policy: DEFAULT_BLIND_HOUR_POLICY,
      nowMs: freezeStartMs - 30 * 60_000,
    });
    assert.equal(before.isEffectivelyFrozen, false);
    assert.equal(before.inBlindHourWindow, false);
    assert.equal(before.awaitingUnfreezeApproval, false);

    // During blind hour (14:20)
    const during = evaluateBlindHourState({
      contestStatus: "running",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      policy: DEFAULT_BLIND_HOUR_POLICY,
      nowMs: freezeStartMs + 20 * 60_000,
    });
    assert.equal(during.isEffectivelyFrozen, true);
    assert.equal(during.inBlindHourWindow, true);
    assert.equal(during.awaitingUnfreezeApproval, false);

    // After contest end (15:10) — still frozen awaiting admin approval!
    const afterUnapproved = evaluateBlindHourState({
      contestStatus: "ended",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      policy: DEFAULT_BLIND_HOUR_POLICY,
      nowMs: endsAtMs + 10 * 60_000,
    });
    assert.equal(afterUnapproved.isEffectivelyFrozen, true);
    assert.equal(afterUnapproved.awaitingUnfreezeApproval, true);

    // After admin approves unfreeze at 15:15 -> unfrozen!
    const afterApproved = evaluateBlindHourState({
      contestStatus: "ended",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      policy: {
        requireUnfreezeApproval: true,
        unfreezeApprovedAt: new Date(endsAtMs + 15 * 60_000).toISOString(),
        unfreezeApprovedBy: "Admin",
      },
      nowMs: endsAtMs + 20 * 60_000,
    });
    assert.equal(afterApproved.isEffectivelyFrozen, false);
    assert.equal(afterApproved.awaitingUnfreezeApproval, false);
  });

  it("auto-unfreezes after contest end only when requireUnfreezeApproval is explicitly disabled", () => {
    const autoUnfrozen = evaluateBlindHourState({
      contestStatus: "ended",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      policy: { requireUnfreezeApproval: false, unfreezeApprovedAt: null, unfreezeApprovedBy: null },
      nowMs: endsAtMs + 5 * 60_000,
    });
    assert.equal(autoUnfrozen.isEffectivelyFrozen, false);
    assert.equal(autoUnfrozen.awaitingUnfreezeApproval, false);
  });

  it("parses policy JSON safely with requireUnfreezeApproval defaulting to true", () => {
    assert.equal(parseBlindHourPolicy(null).requireUnfreezeApproval, true);
    assert.equal(parseBlindHourPolicy("not-json").requireUnfreezeApproval, true);
    const parsed = parseBlindHourPolicy(
      JSON.stringify({ requireUnfreezeApproval: false, unfreezeApprovedAt: "2026-12-12T15:00:00.000Z" }),
    );
    assert.equal(parsed.requireUnfreezeApproval, false);
    assert.equal(parsed.unfreezeApprovedAt, "2026-12-12T15:00:00.000Z");
  });
});
