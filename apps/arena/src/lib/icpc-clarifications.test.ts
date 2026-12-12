import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  groupJudgeClarifications,
  groupTeamClarifications,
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
