import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildClicsEventFeedNdjson,
  formatClicsRelTime,
  normalizeClicsVerdict,
} from "./icpc-clics-export";

describe("formatClicsRelTime", () => {
  it("formats zero, minutes, multi-hour durations, and negative offsets cleanly", () => {
    assert.equal(formatClicsRelTime(0), "0:00:00.000");
    assert.equal(formatClicsRelTime(14 * 60_000 + 23_450), "0:14:23.450");
    assert.equal(formatClicsRelTime(5 * 3600_000), "5:00:00.000");
    assert.equal(formatClicsRelTime(-5_250), "-0:00:05.250");
    assert.equal(formatClicsRelTime(Number.NaN), "0:00:00.000");
  });
});

describe("normalizeClicsVerdict", () => {
  it("maps standard, hyphenated, and internal-error verdicts and returns null for pending states", () => {
    assert.equal(normalizeClicsVerdict("AC"), "AC");
    assert.equal(normalizeClicsVerdict("accepted"), "AC");
    assert.equal(normalizeClicsVerdict("WA"), "WA");
    assert.equal(normalizeClicsVerdict("TIME_LIMIT"), "TLE");
    assert.equal(normalizeClicsVerdict("TIME-LIMIT"), "TLE");
    assert.equal(normalizeClicsVerdict("MEMORY-LIMIT"), "MLE");
    assert.equal(normalizeClicsVerdict("OUTPUT-LIMIT"), "OLE");
    assert.equal(normalizeClicsVerdict("PRESENTATION-ERROR"), "PE");
    assert.equal(normalizeClicsVerdict("COMPILE_ERROR"), "CE");
    assert.equal(normalizeClicsVerdict("JUDGE_ERROR"), "JE");
    assert.equal(normalizeClicsVerdict("INTERNAL_ERROR"), "JE");
    assert.equal(normalizeClicsVerdict("SYSTEM_ERROR"), "JE");
    assert.equal(normalizeClicsVerdict("PENDING"), null);
    assert.equal(normalizeClicsVerdict("AWAITING_REVIEW"), null);
    assert.equal(normalizeClicsVerdict(null), null);
  });
});

describe("buildClicsEventFeedNdjson", () => {
  it("emits valid canonical CLICS 2023-06 NDJSON in dependency order", () => {
    const startMs = Date.UTC(2026, 3, 10, 9, 0, 0);
    const endMs = startMs + 5 * 3600_000;
    const freezeMs = endMs - 3600_000;

    const ndjson = buildClicsEventFeedNdjson({
      contestId: "c1",
      contestSlug: "psut-2026",
      contestTitle: "PSUT Spring ICPC 2026",
      status: "ended",
      startsAtMs: startMs,
      endsAtMs: endMs,
      freezeStartsAtMs: freezeMs,
      isFrozen: false,
      problems: [
        { id: "pB", letter: "B", title: "Binary Bridge", balloonColor: "#22c55e", timeLimitMs: 1500 },
        { id: "pA", letter: "A", title: "Alpha Sum", balloonColor: "#ef4444", timeLimitMs: 2000 },
      ],
      teams: [
        { id: "t1", name: "PSUT Falcons", affiliation: "PSUT", category: "official", isDisqualified: false },
        { id: "t2", name: "Alumni Squad", affiliation: "PSUT", category: "unofficial", isDisqualified: false },
      ],
      submissions: [
        // Pre-contest (must be excluded)
        { id: "s0", teamId: "t1", problemId: "pA", language: "cpp", submittedAtMs: startMs - 1000, verdict: "AC" },
        // In-window WA then AC
        { id: "s1", teamId: "t1", problemId: "pA", language: "cpp", submittedAtMs: startMs + 600_000, verdict: "WA", maxRunTimeMs: 42 },
        { id: "s2", teamId: "t1", problemId: "pA", language: "cpp", submittedAtMs: startMs + 1_200_000, verdict: "AC", maxRunTimeMs: 55 },
        // Pending submission (emits submission, no judgement)
        { id: "s3", teamId: "t2", problemId: "pB", language: "python", submittedAtMs: startMs + 4 * 3600_000 + 300_000, verdict: "PENDING" },
        // At exact endMs (excluded: half-open [start, end))
        { id: "s4", teamId: "t1", problemId: "pB", language: "java", submittedAtMs: endMs, verdict: "AC" },
      ],
    });

    const events = ndjson
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { token: string; id: string | null; type: string; data: Record<string, unknown> });

    assert.equal(events[0].type, "contest");
    assert.equal(events[0].id, null);
    assert.equal(events[0].data.duration, "5:00:00.000");
    assert.equal(events[0].data.scoreboard_freeze_duration, "1:00:00.000");
    assert.equal(events[0].data.penalty_time, 20);

    const jtEvents = events.filter((e) => e.type === "judgement-types");
    const ce = jtEvents.find((e) => e.id === "CE");
    const ac = jtEvents.find((e) => e.id === "AC");
    assert.equal(ce?.data.penalty, false);
    assert.equal(ac?.data.solved, true);

    const orgEvents = events.filter((e) => e.type === "organizations");
    assert.equal(orgEvents.length, 1); // deduplicated "PSUT"
    assert.equal(orgEvents[0].data.name, "PSUT");

    const probEvents = events.filter((e) => e.type === "problems");
    assert.deepEqual(
      probEvents.map((e) => e.data.label),
      ["A", "B"],
    );
    assert.deepEqual(
      probEvents.map((e) => e.data.ordinal),
      [1, 2],
    );

    const subEvents = events.filter((e) => e.type === "submissions");
    assert.deepEqual(
      subEvents.map((e) => e.id),
      ["s1", "s2", "s3"],
    );
    assert.equal(subEvents[0].data.contest_time, "0:10:00.000");

    const judgeEvents = events.filter((e) => e.type === "judgements");
    assert.deepEqual(
      judgeEvents.map((e) => [e.data.submission_id, e.data.judgement_type_id]),
      [
        ["s1", "WA"],
        ["s2", "AC"],
      ],
    );

    const stateEvent = events.at(-1);
    assert.equal(stateEvent?.type, "state");
    assert.ok(stateEvent?.data.started);
    assert.ok(stateEvent?.data.frozen);
    assert.ok(stateEvent?.data.ended);
    assert.ok(stateEvent?.data.finalized);
  });

  it("emits state.frozen = null when freeze duration is zero", () => {
    const startMs = Date.UTC(2026, 3, 10, 9, 0, 0);
    const endMs = startMs + 3 * 3600_000;
    const ndjson = buildClicsEventFeedNdjson({
      contestId: "c2",
      contestSlug: "no-freeze",
      contestTitle: "Unfrozen Cup",
      status: "ended",
      startsAtMs: startMs,
      endsAtMs: endMs,
      freezeStartsAtMs: null,
      isFrozen: false,
      problems: [],
      teams: [],
      submissions: [],
    });
    const events = ndjson
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; data: Record<string, unknown> });
    assert.equal(events[0].data.scoreboard_freeze_duration, "0:00:00.000");
    const stateEvent = events.at(-1);
    assert.equal(stateEvent?.data.frozen, null);
  });
});
