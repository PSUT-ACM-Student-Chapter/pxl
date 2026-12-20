import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeDomjudgeFreezeBeforeEndMs,
  computeEffectiveFreezeMinutes,
  DEFAULT_BLIND_HOUR_POLICY,
  DOMJUDGE_DURATION_HEADROOM_MS,
  evaluateBlindHourState,
  evaluateFreezeChangeImpact,
  parseBlindHourPolicy,
  resolveNextFreezeSchedule,
} from "./icpc-blind-hour";

describe("icpc-blind-hour", () => {
  const startsAtMs = Date.parse("2026-12-12T10:00:00.000Z");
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
    assert.equal(before.freezeMode, "duration");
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

  it("auto-freezes at an explicit scheduledFreezeAt timestamp independent of freezeMinutesBeforeEnd", () => {
    const fixedAtIso = "2026-12-12T13:45:00.000Z";
    const fixedAtMs = Date.parse(fixedAtIso);
    const policy = { ...DEFAULT_BLIND_HOUR_POLICY, scheduledFreezeAt: fixedAtIso };

    const before = evaluateBlindHourState({
      contestStatus: "running",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 0,
      policy,
      nowMs: fixedAtMs - 60_000,
    });
    assert.equal(before.freezeMode, "at_time");
    assert.equal(before.freezeStartsAtMs, fixedAtMs);
    assert.equal(before.isEffectivelyFrozen, false);

    const after = evaluateBlindHourState({
      contestStatus: "running",
      isFrozenFlag: false,
      endsAtMs,
      freezeMinutesBeforeEnd: 0,
      policy,
      nowMs: fixedAtMs + 1_000,
    });
    assert.equal(after.freezeMode, "at_time");
    assert.equal(after.isEffectivelyFrozen, true);
    assert.equal(after.effectiveFreezeCutoffMs, fixedAtMs);
    assert.equal(computeEffectiveFreezeMinutes(endsAtMs, after.freezeStartsAtMs), 75);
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

  it("parses policy JSON safely with requireUnfreezeApproval defaulting to true and validates scheduledFreezeAt", () => {
    assert.equal(parseBlindHourPolicy(null).requireUnfreezeApproval, true);
    assert.equal(parseBlindHourPolicy("not-json").requireUnfreezeApproval, true);
    const parsed = parseBlindHourPolicy(
      JSON.stringify({
        requireUnfreezeApproval: false,
        unfreezeApprovedAt: "2026-12-12T15:00:00.000Z",
        scheduledFreezeAt: "2026-12-12T13:30:00Z",
      }),
    );
    assert.equal(parsed.requireUnfreezeApproval, false);
    assert.equal(parsed.unfreezeApprovedAt, "2026-12-12T15:00:00.000Z");
    assert.equal(parsed.scheduledFreezeAt, "2026-12-12T13:30:00.000Z");

    const invalid = parseBlindHourPolicy(JSON.stringify({ scheduledFreezeAt: "not-a-date" }));
    assert.equal(invalid.scheduledFreezeAt, null);
  });

  it("detects accidental unfreeze when extending an already-frozen contest in duration mode vs preserving freeze", () => {
    const nowMs = freezeStartMs + 5 * 60_000; // 14:05 (5 min into freeze)
    const extendedEndsAtMs = endsAtMs + 15 * 60_000; // 15:15

    const shifted = evaluateFreezeChangeImpact({
      contestStatus: "running",
      isFrozenFlag: false,
      isEffectivelyFrozen: true,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: extendedEndsAtMs,
      nextFreezeMinutesBeforeEnd: 60,
      nextScheduledFreezeAt: null,
      nowMs,
    });
    assert.equal(shifted.willUnfreezeImmediately, true);
    assert.equal(shifted.nextFreezeStartsAtMs, freezeStartMs + 15 * 60_000);

    const pinned = evaluateFreezeChangeImpact({
      contestStatus: "running",
      isFrozenFlag: false,
      isEffectivelyFrozen: true,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: extendedEndsAtMs,
      nextFreezeMinutesBeforeEnd: 75,
      nextScheduledFreezeAt: new Date(freezeStartMs).toISOString(),
      nowMs,
    });
    assert.equal(pinned.willUnfreezeImmediately, false);
    assert.equal(pinned.nextFreezeStartsAtMs, freezeStartMs);
    assert.equal(pinned.nextFreezeDurationMin, 75);
  });

  it("detects immediate freeze when moving freeze start into the past while running", () => {
    const impact = evaluateFreezeChangeImpact({
      contestStatus: "running",
      isFrozenFlag: false,
      isEffectivelyFrozen: false,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs,
      nextFreezeMinutesBeforeEnd: 120,
      nextScheduledFreezeAt: null,
      nowMs: endsAtMs - 90 * 60_000,
    });
    assert.equal(impact.willFreezeImmediately, true);
    assert.equal(impact.outsideWindow, null);
  });

  it("flags ended contests as immediately freezing when requireUnfreezeApproval is enabled and flags outsideWindow bounds", () => {
    const endedImpact = evaluateFreezeChangeImpact({
      contestStatus: "ended",
      isFrozenFlag: false,
      isEffectivelyFrozen: false,
      requireUnfreezeApproval: true,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 0,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs,
      nextFreezeMinutesBeforeEnd: 60,
      nextScheduledFreezeAt: null,
      nowMs: endsAtMs + 10 * 60_000,
    });
    assert.equal(endedImpact.willFreezeImmediately, true);

    const beforeStartImpact = evaluateFreezeChangeImpact({
      contestStatus: "scheduled",
      isFrozenFlag: false,
      isEffectivelyFrozen: false,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs,
      nextFreezeMinutesBeforeEnd: 60,
      nextScheduledFreezeAt: new Date(startsAtMs - 5 * 60_000).toISOString(),
      nowMs: startsAtMs - 30 * 60_000,
    });
    assert.equal(beforeStartImpact.outsideWindow, "before_start");

    const afterEndImpact = evaluateFreezeChangeImpact({
      contestStatus: "scheduled",
      isFrozenFlag: false,
      isEffectivelyFrozen: false,
      startsAtMs,
      endsAtMs,
      freezeMinutesBeforeEnd: 60,
      scheduledFreezeAt: null,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs,
      nextFreezeMinutesBeforeEnd: 60,
      nextScheduledFreezeAt: new Date(endsAtMs + 5 * 60_000).toISOString(),
      nowMs: startsAtMs - 30 * 60_000,
    });
    assert.equal(afterEndImpact.outsideWindow, "after_end");
  });

  it("resolves next freeze schedule identically on shortening past fixed time, delaying start, and preserving freeze on extend", () => {
    const fixedAtIso = new Date(freezeStartMs).toISOString(); // 14:00 (60m before 15:00)

    // Shortening a 10:00-15:00 contest to 10:00-13:30 pulls fixed 14:00 freeze back to 12:30 (60m lead preserved)
    const shortenedPastFixed = resolveNextFreezeSchedule({
      prevStartsAtMs: startsAtMs,
      prevEndsAtMs: endsAtMs,
      prevFreezeMinutesBeforeEnd: 60,
      prevScheduledFreezeAt: fixedAtIso,
      prevIsEffectivelyFrozen: false,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs - 90 * 60_000, // 13:30
    });
    assert.equal(shortenedPastFixed.nextScheduledFreezeAt, new Date(endsAtMs - 150 * 60_000).toISOString()); // 12:30
    assert.equal(shortenedPastFixed.nextFreezeMinutesBeforeEnd, 60);

    // Delaying start by +30m shifts fixed 14:00 freeze to 14:30
    const delayed = resolveNextFreezeSchedule({
      prevStartsAtMs: startsAtMs,
      prevEndsAtMs: endsAtMs,
      prevFreezeMinutesBeforeEnd: 60,
      prevScheduledFreezeAt: fixedAtIso,
      prevIsEffectivelyFrozen: false,
      nextStartsAtMs: startsAtMs + 30 * 60_000,
      nextEndsAtMs: endsAtMs + 30 * 60_000,
    });
    assert.equal(delayed.nextScheduledFreezeAt, new Date(freezeStartMs + 30 * 60_000).toISOString());
    assert.equal(delayed.nextFreezeMinutesBeforeEnd, 60);

    // Extending while already frozen with preserveFreezeOnExtend pins original freeze timestamp
    const pinnedExtend = resolveNextFreezeSchedule({
      prevStartsAtMs: startsAtMs,
      prevEndsAtMs: endsAtMs,
      prevFreezeMinutesBeforeEnd: 60,
      prevScheduledFreezeAt: null,
      prevIsEffectivelyFrozen: true,
      prevApprovedAfterFreeze: false,
      nextStartsAtMs: startsAtMs,
      nextEndsAtMs: endsAtMs + 30 * 60_000,
      preserveFreezeOnExtend: true,
    });
    assert.equal(pinnedExtend.pinnedFreezeOnExtend, true);
    assert.equal(pinnedExtend.nextScheduledFreezeAt, fixedAtIso);
    assert.equal(pinnedExtend.nextFreezeMinutesBeforeEnd, 90);
  });

  it("aligns DOMjudge freeze duration across DOMJUDGE_DURATION_HEADROOM_MS and caps below total duration", () => {
    const startsAt = new Date("2026-12-12T10:00:00.000Z");
    const endsAt = new Date("2026-12-12T15:00:00.000Z"); // 5h contest
    assert.equal(computeDomjudgeFreezeBeforeEndMs(startsAt, endsAt, 0), 0);
    assert.equal(
      computeDomjudgeFreezeBeforeEndMs(startsAt, endsAt, 60),
      60 * 60_000 + DOMJUDGE_DURATION_HEADROOM_MS,
    );
    // Freeze exceeding contest length is capped strictly below DOMjudge total duration
    const djDurationMs = endsAt.getTime() - startsAt.getTime() + DOMJUDGE_DURATION_HEADROOM_MS;
    assert.equal(
      computeDomjudgeFreezeBeforeEndMs(startsAt, endsAt, 999),
      djDurationMs - 60_000,
    );
    // Non-finite inputs fail safely to 0
    assert.equal(computeDomjudgeFreezeBeforeEndMs(startsAt, endsAt, Number.NaN), 0);
    assert.equal(computeDomjudgeFreezeBeforeEndMs(new Date("invalid"), endsAt, 60), 0);
  });
});
