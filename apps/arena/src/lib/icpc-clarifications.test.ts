import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyJudgeClarThread,
  encodeCompositeCursor,
  escapeSqlLike,
  groupJudgeClarifications,
  groupTeamClarifications,
  isThreadEffectivelyArchived,
  parseClarAutoArchiveMinutes,
  parseCompositeCursor,
  type RawJudgeClarification,
} from "./icpc-clarifications";

describe("groupJudgeClarifications", () => {
  it("pairs a team question and judge reply into a single thread (count 1, not 2)", () => {
    const raw: RawJudgeClarification[] = [
      {
        id: "q1",
        fromTeamDjId: "t1",
        fromTeamName: "Alpha",
        toTeamDjId: null,
        toTeamName: null,
        replyToId: null,
        problemId: "p1",
        problemLetter: "A",
        text: "Is N <= 10^5?",
        time: "2026-05-01T10:05:00Z",
        contestTime: "0:05:00",
        answered: false,
      },
      {
        id: "r1",
        fromTeamDjId: null,
        fromTeamName: null,
        toTeamDjId: "t1",
        toTeamName: "Alpha",
        replyToId: "q1",
        problemId: "p1",
        problemLetter: "A",
        text: "Yes, N <= 10^5.",
        time: "2026-05-01T10:07:00Z",
        contestTime: "0:07:00",
        answered: true,
      },
    ];

    const threads = groupJudgeClarifications(raw);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].kind, "question");
    assert.equal(threads[0].id, "q1");
    assert.equal(threads[0].answered, true);
    assert.equal(threads[0].hasBroadcastReply, false);
    assert.equal(threads[0].replies.length, 1);
    assert.equal(threads[0].replies[0].text, "Yes, N <= 10^5.");
  });

  it("attaches claim info and preserves standalone broadcasts", () => {
    const raw: RawJudgeClarification[] = [
      {
        id: "q1",
        fromTeamDjId: "t1",
        fromTeamName: "Alpha",
        toTeamDjId: null,
        toTeamName: null,
        replyToId: null,
        problemId: null,
        problemLetter: null,
        text: "Bathroom break?",
        time: "2026-05-01T10:10:00Z",
        contestTime: "0:10:00",
        answered: false,
      },
      {
        id: "b1",
        fromTeamDjId: null,
        fromTeamName: null,
        toTeamDjId: null,
        toTeamName: null,
        replyToId: null,
        problemId: "p2",
        problemLetter: "B",
        text: "Sample 2 fixed.",
        time: "2026-05-01T10:15:00Z",
        contestTime: "0:15:00",
        answered: true,
      },
    ];

    const claims = new Map([
      [
        "q1",
        {
          claimedByUserId: "u1",
          claimedByName: "Judge Maya",
          claimedAt: "2026-05-01T10:11:00Z",
        },
      ],
    ]);

    const threads = groupJudgeClarifications(raw, claims);
    assert.equal(threads.length, 2);
    // Newest first: b1 (10:15) then q1 (10:10)
    assert.equal(threads[0].kind, "broadcast");
    assert.equal(threads[0].id, "b1");
    assert.equal(threads[1].kind, "question");
    assert.equal(threads[1].answered, false);
    assert.equal(threads[1].claimedByName, "Judge Maya");
  });

  it("marks hasBroadcastReply when a judge broadcasts a reply to a team question", () => {
    const raw: RawJudgeClarification[] = [
      {
        id: "q1",
        fromTeamDjId: "t1",
        fromTeamName: "Alpha",
        toTeamDjId: null,
        toTeamName: null,
        replyToId: null,
        problemId: "p1",
        problemLetter: "A",
        text: "Typo in statement?",
        time: "2026-05-01T10:01:00Z",
        contestTime: "0:01:00",
        answered: true,
      },
      {
        id: "r1",
        fromTeamDjId: null,
        fromTeamName: null,
        toTeamDjId: null,
        toTeamName: null,
        replyToId: "q1",
        problemId: "p1",
        problemLetter: "A",
        text: "Yes, X is positive.",
        time: "2026-05-01T10:02:00Z",
        contestTime: "0:02:00",
        answered: true,
      },
    ];

    const threads = groupJudgeClarifications(raw);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].hasBroadcastReply, true);
    assert.equal(threads[0].replies[0].isBroadcast, true);
  });
});

describe("groupTeamClarifications", () => {
  it("pairs the team's question with its judge reply and keeps other-team broadcasts standalone", () => {
    const threads = groupTeamClarifications([
      {
        id: "q1",
        fromJudge: false,
        isBroadcast: false,
        problemLetter: "C",
        text: "Can graph be disconnected?",
        time: "2026-05-01T10:05:00Z",
        contestTime: "0:05:00",
        replyToId: null,
      },
      {
        id: "r1",
        fromJudge: true,
        isBroadcast: false,
        problemLetter: "C",
        text: "No response, read the statement.",
        time: "2026-05-01T10:06:00Z",
        contestTime: "0:06:00",
        replyToId: "q1",
      },
      {
        id: "b2",
        fromJudge: true,
        isBroadcast: true,
        problemLetter: "A",
        text: "Clarification for all teams.",
        time: "2026-05-01T10:08:00Z",
        contestTime: "0:08:00",
        replyToId: "other-team-q",
      },
    ]);

    assert.equal(threads.length, 2);
    assert.equal(threads[0].kind, "broadcast");
    assert.equal(threads[0].id, "b2");
    assert.equal(threads[1].kind, "question");
    assert.equal(threads[1].id, "q1");
    assert.equal(threads[1].replies.length, 1);
    assert.equal(threads[1].replies[0].id, "r1");
  });
});

describe("clarification archiving & tab classification", () => {
  it("parses valid auto-archive minutes and defaults invalid values to 0", () => {
    assert.equal(parseClarAutoArchiveMinutes("30"), 30);
    assert.equal(parseClarAutoArchiveMinutes("60"), 60);
    assert.equal(parseClarAutoArchiveMinutes("0"), 0);
    assert.equal(parseClarAutoArchiveMinutes("45"), 0);
    assert.equal(parseClarAutoArchiveMinutes(null), 0);
  });

  it("classifies Open, Answered, Broadcasts, and manual/auto Archived threads while never archiving broadcasts or open questions", () => {
    const nowMs = Date.parse("2026-05-01T12:00:00Z");

    const openThread = {
      kind: "question" as const,
      answered: false,
      hasBroadcastReply: false,
      archivedAt: null,
      time: "2026-05-01T09:00:00Z",
      lastActivityTime: "2026-05-01T09:00:00Z",
    };
    assert.equal(isThreadEffectivelyArchived(openThread, 30, nowMs), false);
    assert.equal(classifyJudgeClarThread(openThread, 30, nowMs), "open");

    const oldBroadcast = {
      kind: "broadcast" as const,
      answered: true,
      hasBroadcastReply: true,
      archivedAt: "2026-05-01T10:00:00Z",
      time: "2026-05-01T09:00:00Z",
      lastActivityTime: "2026-05-01T09:00:00Z",
    };
    assert.equal(isThreadEffectivelyArchived(oldBroadcast, 30, nowMs), false);
    assert.equal(classifyJudgeClarThread(oldBroadcast, 30, nowMs), "broadcasts");

    const recentAnswered = {
      kind: "question" as const,
      answered: true,
      hasBroadcastReply: false,
      archivedAt: null,
      time: "2026-05-01T11:10:00Z",
      lastActivityTime: "2026-05-01T11:45:00Z", // 15m ago -> stays in Answered at 30m cutoff
    };
    assert.equal(classifyJudgeClarThread(recentAnswered, 30, nowMs), "answered");

    const agedAnswered = {
      ...recentAnswered,
      lastActivityTime: "2026-05-01T11:20:00Z", // 40m ago -> auto-archived at 30m, active at 60m
    };
    assert.equal(classifyJudgeClarThread(agedAnswered, 0, nowMs), "answered");
    assert.equal(classifyJudgeClarThread(agedAnswered, 30, nowMs), "archived");
    assert.equal(classifyJudgeClarThread(agedAnswered, 60, nowMs), "answered");

    const manuallyArchived = {
      ...recentAnswered,
      archivedAt: "2026-05-01T11:50:00Z",
    };
    assert.equal(classifyJudgeClarThread(manuallyArchived, 0, nowMs), "archived");
  });

  it("encodes and parses composite keyset cursors and respects explicit isBroadcast=false when toTeamDjId is null", () => {
    const encoded = encodeCompositeCursor("2026-05-01T12:00:00.123Z", "01JABCDEF");
    assert.deepEqual(parseCompositeCursor(encoded), {
      iso: "2026-05-01T12:00:00.123Z",
      id: "01JABCDEF",
    });
    assert.deepEqual(parseCompositeCursor("2026-05-01T12:00:00.123Z"), {
      iso: "2026-05-01T12:00:00.123Z",
      id: null,
    });
    assert.equal(parseCompositeCursor("invalid"), null);
    assert.equal(parseCompositeCursor("1|abc"), null);
    assert.equal(parseCompositeCursor("foo 1|abc"), null);
    assert.equal(parseCompositeCursor("2026-05-01T12:00:00.123Z|"), null);
    assert.equal(parseCompositeCursor("2026-05-01T12:00:00.123Z|" + "x".repeat(65)), null);
    assert.equal(parseCompositeCursor("x".repeat(161)), null);

    assert.equal(escapeSqlLike("100%_test\\path"), "100\\%\\_test\\\\path");
    assert.equal(escapeSqlLike("Alpha Team"), "Alpha Team");

    // Team deleted (toTeamDjId became null), but DB row had explicit isBroadcast: false
    const threads = groupJudgeClarifications([
      {
        id: "q1",
        fromTeamDjId: "t1",
        fromTeamName: "Deleted Team",
        toTeamDjId: null,
        toTeamName: null,
        replyToId: null,
        problemId: "p1",
        problemLetter: "A",
        text: "Private question",
        time: "2026-05-01T10:00:00Z",
        contestTime: "0:00:00",
        answered: true,
        isBroadcast: false,
      },
      {
        id: "r1",
        fromTeamDjId: null,
        fromTeamName: null,
        toTeamDjId: null,
        toTeamName: null,
        replyToId: "q1",
        problemId: "p1",
        problemLetter: "A",
        text: "Private reply",
        time: "2026-05-01T10:01:00Z",
        contestTime: "0:01:00",
        answered: true,
        isBroadcast: false,
      },
    ]);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].hasBroadcastReply, false);
    assert.equal(threads[0].replies[0].isBroadcast, false);
  });
});
