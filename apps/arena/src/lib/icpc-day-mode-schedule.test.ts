import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAutoDisableContestDayMode,
  DEFAULT_CONTEST_DAY_MODE_SCHEDULE,
  evaluateScheduledContestDayMode,
  parseContestDayModeSchedule,
  parsePolygonSourceLink,
  type ContestDayModeSchedule,
  type ScheduledContestWindow,
} from "./icpc-day-mode-schedule";

const MIN = 60_000;

function makeSched(overrides: Partial<ContestDayModeSchedule> = {}): ContestDayModeSchedule {
  return { ...DEFAULT_CONTEST_DAY_MODE_SCHEDULE, enabled: true, ...overrides };
}

describe("icpc-day-mode-schedule", () => {
  it("parses untrusted schedule and polygon source KV payloads safely", () => {
    assert.deepEqual(parseContestDayModeSchedule(null), DEFAULT_CONTEST_DAY_MODE_SCHEDULE);
    assert.deepEqual(parseContestDayModeSchedule("not-json"), DEFAULT_CONTEST_DAY_MODE_SCHEDULE);

    const parsed = parseContestDayModeSchedule(
      JSON.stringify({
        enabled: true,
        leadMinutes: 999,
        trailMinutes: 1,
        lastAutoEnabledForStartMs: 1700000000000,
        updatedAt: "2026-01-01T00:00:00Z",
      }),
    );
    assert.equal(parsed.enabled, true);
    assert.equal(parsed.leadMinutes, 120); // clamped
    assert.equal(parsed.trailMinutes, 5); // clamped
    assert.equal(parsed.lastAutoEnabledForStartMs, 1700000000000);
    assert.equal(parsed.lastAutoDisabledForEndMs, null);

    assert.equal(parsePolygonSourceLink(null), null);
    assert.equal(parsePolygonSourceLink(JSON.stringify({ polygonContestId: -5 })), null);
    assert.deepEqual(
      parsePolygonSourceLink(JSON.stringify({ polygonContestId: 48219, updatedAt: "2026-01-01T00:00:00Z" })),
      { polygonContestId: 48219, updatedAt: "2026-01-01T00:00:00Z" },
    );
  });

  it("auto-enables once 15m before start, auto-disables once 15m after end, and respects manual overrides", () => {
    const start = Date.parse("2026-06-01T10:00:00Z");
    const end = Date.parse("2026-06-01T15:00:00Z");
    const contest: ScheduledContestWindow = {
      id: "c1",
      slug: "psut-2026",
      title: "PSUT 2026",
      status: "scheduled",
      startsAtMs: start,
      endsAtMs: end,
    };
    const schedules = new Map([["c1", makeSched({ leadMinutes: 15, trailMinutes: 15 })]]);

    // 20m before start -> too early
    assert.deepEqual(
      evaluateScheduledContestDayMode({
        contests: [contest],
        schedulesByContestId: schedules,
        dayModeCurrentlyEnabled: false,
        nowMs: start - 20 * MIN,
      }),
      { action: "noop" },
    );

    // 10m before start -> auto-enable
    const enableDecision = evaluateScheduledContestDayMode({
      contests: [contest],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: false,
      nowMs: start - 10 * MIN,
    });
    assert.equal(enableDecision.action, "enable");

    // If admin manually turns Day Mode OFF after one-shot enable already fired -> do NOT re-enable
    const alreadyEnabledSchedules = new Map([
      ["c1", makeSched({ leadMinutes: 15, trailMinutes: 15, lastAutoEnabledForStartMs: start })],
    ]);
    assert.deepEqual(
      evaluateScheduledContestDayMode({
        contests: [contest],
        schedulesByContestId: alreadyEnabledSchedules,
        dayModeCurrentlyEnabled: false,
        nowMs: start - 5 * MIN,
      }),
      { action: "noop" },
    );

    // 10m after end -> still inside trail window
    const endedContest: ScheduledContestWindow = { ...contest, status: "ended" };
    assert.deepEqual(
      evaluateScheduledContestDayMode({
        contests: [endedContest],
        schedulesByContestId: schedules,
        dayModeCurrentlyEnabled: true,
        nowMs: end + 10 * MIN,
      }),
      { action: "noop" },
    );

    // 20m after end -> auto-disable
    const disableDecision = evaluateScheduledContestDayMode({
      contests: [endedContest],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: true,
      dayModeUpdatedBy: "Auto-Schedule",
      dayModeUpdatedAtMs: start - 10 * MIN,
      nowMs: end + 20 * MIN,
    });
    assert.equal(disableDecision.action, "disable");

    // If admin manually re-enabled Day Mode after contest ended -> do NOT kill it
    assert.deepEqual(
      evaluateScheduledContestDayMode({
        contests: [endedContest],
        schedulesByContestId: schedules,
        dayModeCurrentlyEnabled: true,
        dayModeUpdatedBy: "Admin User",
        dayModeUpdatedAtMs: end + 18 * MIN,
        nowMs: end + 20 * MIN,
      }),
      { action: "noop" },
    );

    // Once auto-disabled for this end time -> never fires again
    const alreadyDisabledSchedules = new Map([
      ["c1", makeSched({ leadMinutes: 15, trailMinutes: 15, lastAutoDisabledForEndMs: end })],
    ]);
    assert.deepEqual(
      evaluateScheduledContestDayMode({
        contests: [endedContest],
        schedulesByContestId: alreadyDisabledSchedules,
        dayModeCurrentlyEnabled: true,
        nowMs: end + 25 * MIN,
      }),
      { action: "noop" },
    );
  });

  it("blocks auto-disable when another contest is running, trailing, or within its lead/30m guard window", () => {
    const now = Date.parse("2026-06-01T15:20:00Z");
    const endedA: ScheduledContestWindow = {
      id: "c1",
      slug: "morning",
      title: "Morning Round",
      status: "ended",
      startsAtMs: Date.parse("2026-06-01T10:00:00Z"),
      endsAtMs: Date.parse("2026-06-01T15:00:00Z"),
    };
    // Even if slightly past endsAtMs while still status="running", must stay protected
    const runningOvertimeB: ScheduledContestWindow = {
      id: "c2",
      slug: "afternoon-live",
      title: "Afternoon Live",
      status: "running",
      startsAtMs: Date.parse("2026-06-01T10:00:00Z"),
      endsAtMs: now - 1 * MIN,
    };
    const startingSoonC: ScheduledContestWindow = {
      id: "c3",
      slug: "evening-soon",
      title: "Evening Round",
      status: "scheduled",
      startsAtMs: now + 45 * MIN,
      endsAtMs: now + 225 * MIN,
    };

    const schedules = new Map([
      ["c1", makeSched({ leadMinutes: 15, trailMinutes: 15 })],
      ["c3", makeSched({ leadMinutes: 60, trailMinutes: 15 })],
    ]);

    // Blocked by running contest (even slightly past endsAtMs)
    const blockedRunning = evaluateScheduledContestDayMode({
      contests: [endedA, runningOvertimeB],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: true,
      nowMs: now,
    });
    assert.equal(blockedRunning.action, "noop");
    assert.equal(blockedRunning.blockedBy?.[0]?.reason, "running");

    // Blocked by unscheduled contest starting within default 30m guard window
    const startingIn20m: ScheduledContestWindow = {
      id: "c4",
      slug: "blitz-round",
      title: "Blitz Round",
      status: "scheduled",
      startsAtMs: now + 20 * MIN,
      endsAtMs: now + 140 * MIN,
    };
    const blockedSoon = evaluateScheduledContestDayMode({
      contests: [endedA, startingIn20m],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: true,
      nowMs: now,
    });
    assert.equal(blockedSoon.action, "noop");
    assert.equal(blockedSoon.blockedBy?.[0]?.reason, "starting_soon");

    // Blocked by scheduled contest starting in 45m because its opted-in leadMinutes is 60m
    const blockedLeadTick = evaluateScheduledContestDayMode({
      contests: [endedA, startingSoonC],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: true,
      nowMs: now,
    });
    assert.equal(blockedLeadTick.action, "noop");

    const guardLead = canAutoDisableContestDayMode([endedA, startingSoonC], now, {
      excludeContestId: "c1",
      schedulesByContestId: schedules,
    });
    assert.equal(guardLead.allowed, false);
    assert.equal(guardLead.blockingContests[0]?.reason, "starting_soon");

    // Allowed when next contest has no 60m lead and is 45m away (> 30m default guard)
    const guardFar = canAutoDisableContestDayMode([endedA, startingSoonC], now, {
      excludeContestId: "c1",
    });
    assert.equal(guardFar.allowed, true);
  });

  it("still auto-enables Contest B when earlier Contest A already fired its one-shot enable and was manually turned off", () => {
    const now = Date.parse("2026-06-01T12:50:00Z");
    const contestA: ScheduledContestWindow = {
      id: "a",
      slug: "morning",
      title: "Morning Round",
      status: "running",
      startsAtMs: Date.parse("2026-06-01T10:00:00Z"),
      endsAtMs: Date.parse("2026-06-01T15:00:00Z"),
    };
    const contestB: ScheduledContestWindow = {
      id: "b",
      slug: "afternoon",
      title: "Afternoon Round",
      status: "scheduled",
      startsAtMs: Date.parse("2026-06-01T13:00:00Z"),
      endsAtMs: Date.parse("2026-06-01T18:00:00Z"),
    };
    const schedules = new Map([
      ["a", makeSched({ lastAutoEnabledForStartMs: contestA.startsAtMs })],
      ["b", makeSched({ leadMinutes: 15 })],
    ]);

    const res = evaluateScheduledContestDayMode({
      contests: [contestA, contestB],
      schedulesByContestId: schedules,
      dayModeCurrentlyEnabled: false,
      nowMs: now,
    });
    assert.equal(res.action, "enable");
    if (res.action === "enable") {
      assert.equal(res.contestId, "b");
    }
  });
});
