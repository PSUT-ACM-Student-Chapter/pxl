import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  closeIcpcJudgeStreams,
  getIcpcJudgeListenerCount,
  MAX_LISTENERS_PER_ACTOR,
  MAX_LISTENERS_PER_CONTEST,
  publishIcpcJudgeEvent,
  subscribeIcpcJudgeEvents,
  type IcpcJudgeEvent,
} from "./icpc-judge-events";

describe("icpc-judge-events pub/sub", () => {
  it("delivers events only to matching contest subscribers and cleans up on unsubscribe", () => {
    const receivedA: IcpcJudgeEvent[] = [];
    const receivedB: IcpcJudgeEvent[] = [];

    const unsubA = subscribeIcpcJudgeEvents("contest-a", (evt) => receivedA.push(evt));
    const unsubB = subscribeIcpcJudgeEvents("contest-b", (evt) => receivedB.push(evt));

    assert.equal(getIcpcJudgeListenerCount("contest-a"), 1);
    assert.equal(getIcpcJudgeListenerCount("contest-b"), 1);

    const delivered = publishIcpcJudgeEvent({
      type: "submission",
      contestId: "contest-a",
      submissionId: "sub-42",
      problemLetter: "A",
      teamName: "PSUT Alpha",
    });

    assert.equal(delivered, 1);
    assert.equal(receivedA.length, 1);
    assert.equal(receivedA[0]?.submissionId, "sub-42");
    assert.equal(receivedA[0]?.type, "submission");
    assert.equal(receivedB.length, 0);

    unsubA();
    unsubA(); // idempotent
    unsubB();
    assert.equal(getIcpcJudgeListenerCount("contest-a"), 0);
    assert.equal(getIcpcJudgeListenerCount("contest-b"), 0);
  });

  it("evicts throwing listeners safely and invokes their onEvict teardown", () => {
    const received: IcpcJudgeEvent[] = [];
    let evicted = 0;
    const unsubGood = subscribeIcpcJudgeEvents("contest-err", (evt) => received.push(evt));
    subscribeIcpcJudgeEvents(
      "contest-err",
      () => {
        throw new Error("closed stream");
      },
      {
        onEvict: () => {
          evicted += 1;
        },
      },
    );

    const delivered = publishIcpcJudgeEvent({
      type: "verdict",
      contestId: "contest-err",
      submissionId: "sub-99",
      verdict: "AC",
    });

    assert.equal(delivered, 1);
    assert.equal(evicted, 1);
    assert.equal(received.length, 1);
    assert.equal(getIcpcJudgeListenerCount("contest-err"), 1);
    unsubGood();
    assert.equal(getIcpcJudgeListenerCount("contest-err"), 0);
  });

  it("enforces per-actor cap with clean eviction without blinding other judges", () => {
    let evictedActor = 0;
    let evictedOther = 0;
    const unsubs: Array<() => void> = [];

    unsubs.push(
      subscribeIcpcJudgeEvents("contest-cap", () => {}, {
        actorId: "judge-good",
        onEvict: () => {
          evictedOther += 1;
        },
      }),
    );

    for (let i = 0; i < MAX_LISTENERS_PER_ACTOR + 2; i++) {
      unsubs.push(
        subscribeIcpcJudgeEvents("contest-cap", () => {}, {
          actorId: "judge-spam",
          onEvict: () => {
            evictedActor += 1;
          },
        }),
      );
    }

    assert.equal(evictedActor, 2);
    assert.equal(evictedOther, 0);
    assert.equal(getIcpcJudgeListenerCount("contest-cap"), MAX_LISTENERS_PER_ACTOR + 1);

    for (const u of unsubs) u();
    assert.equal(getIcpcJudgeListenerCount("contest-cap"), 0);
  });

  it("closes matching streams immediately on revocation via closeIcpcJudgeStreams", () => {
    let seatClosed = 0;
    let userClosed = 0;

    subscribeIcpcJudgeEvents("contest-rev", () => {}, {
      actorId: "seat:req-1",
      onEvict: () => {
        seatClosed += 1;
      },
    });
    const unsubUser = subscribeIcpcJudgeEvents("contest-rev", () => {}, {
      actorId: "user-1",
      onEvict: () => {
        userClosed += 1;
      },
    });

    const closedCount = closeIcpcJudgeStreams("contest-rev", (id) => id === "seat:req-1");
    assert.equal(closedCount, 1);
    assert.equal(seatClosed, 1);
    assert.equal(userClosed, 0);
    assert.equal(getIcpcJudgeListenerCount("contest-rev"), 1);

    unsubUser();
    assert.equal(getIcpcJudgeListenerCount("contest-rev"), 0);
  });

  it("enforces MAX_LISTENERS_PER_CONTEST and calls onEvict for evicted streams", () => {
    let evicted = 0;
    const unsubs: Array<() => void> = [];
    for (let i = 0; i < MAX_LISTENERS_PER_CONTEST + 3; i++) {
      unsubs.push(
        subscribeIcpcJudgeEvents("contest-max", () => {}, {
          actorId: `judge-${i}`,
          onEvict: () => {
            evicted += 1;
          },
        }),
      );
    }
    assert.equal(evicted, 3);
    assert.equal(getIcpcJudgeListenerCount("contest-max"), MAX_LISTENERS_PER_CONTEST);
    for (const u of unsubs) u();
    assert.equal(getIcpcJudgeListenerCount("contest-max"), 0);
  });
});
