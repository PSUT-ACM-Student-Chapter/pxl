import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyBalloonDelta,
  closeIcpcBalloonStreams,
  collectNewBalloonAlerts,
  computeNextFreezeBoundaryMs,
  flushIcpcBalloonEvents,
  getIcpcBalloonBusEpoch,
  getIcpcBalloonListenerCount,
  getIcpcBalloonMutationSeq,
  getIcpcBalloonVersion,
  hasSnapshotCrossedFreezeBoundary,
  MAX_BALLOON_LISTENERS_PER_ACTOR,
  MAX_BALLOON_LISTENERS_PER_CONTEST,
  MAX_COALESCED_DELTAS,
  publishIcpcBalloonEvent,
  shouldSyncBalloonsFromDomjudge,
  subscribeIcpcBalloonEvents,
  type BalloonEvictReason,
  type EnrichedBalloon,
  type IcpcBalloonBurstEvent,
} from "./icpc-balloon-events";

function makeBalloon(overrides: Partial<EnrichedBalloon> & { id: string }): EnrichedBalloon {
  return {
    contestId: "contest-1",
    teamId: "team-1",
    teamName: "PSUT Alpha",
    lab: "Lab 1",
    seat: "A1",
    problemId: "prob-a",
    problemLetter: "A",
    problemTitle: "Alpha",
    balloonColor: "#ef4444",
    balloonLabel: "Red",
    solvedAt: "2026-12-26T10:00:00.000Z",
    isFirstSolve: false,
    isFirstEverSolve: false,
    balloonCount: 1,
    prizeLabel: null,
    extraItems: null,
    runnerNote: null,
    isManual: false,
    status: "unclaimed",
    claimedBy: null,
    claimedByName: null,
    claimedAt: null,
    deliveredBy: null,
    deliveredByName: null,
    deliveredAt: null,
    ...overrides,
  };
}

describe("icpc-balloon-events pub/sub & coalescing", () => {
  it("delivers events only to matching contest subscribers and enforces per-actor/per-contest caps", () => {
    const receivedA: IcpcBalloonBurstEvent[] = [];
    const receivedB: IcpcBalloonBurstEvent[] = [];
    let actorEvicted = 0;

    const unsubA = subscribeIcpcBalloonEvents("b-contest-a", (evt) => receivedA.push(evt), {
      actorId: "runner-1",
    });
    const unsubB = subscribeIcpcBalloonEvents("b-contest-b", (evt) => receivedB.push(evt), {
      actorId: "runner-2",
    });

    const extraUnsubs: Array<() => void> = [];
    for (let i = 0; i < MAX_BALLOON_LISTENERS_PER_ACTOR + 1; i++) {
      extraUnsubs.push(
        subscribeIcpcBalloonEvents("b-contest-a", () => {}, {
          actorId: "runner-spam",
          onEvict: () => {
            actorEvicted += 1;
          },
        }),
      );
    }

    assert.equal(actorEvicted, 1);
    assert.equal(getIcpcBalloonListenerCount("b-contest-a"), 1 + MAX_BALLOON_LISTENERS_PER_ACTOR);

    const b1 = makeBalloon({ id: "bal-1", status: "claimed", claimedBy: "runner-1", claimedByName: "Alice" });
    publishIcpcBalloonEvent(
      { contestId: "b-contest-a", type: "claimed", balloons: [b1] },
      { coalesceMs: 0 },
    );

    assert.equal(receivedA.length, 1);
    assert.equal(receivedA[0]?.types[0], "claimed");
    assert.equal(receivedA[0]?.balloons?.[0]?.id, "bal-1");
    assert.equal(receivedA[0]?.needsResync, false);
    assert.equal(receivedB.length, 0);

    unsubA();
    unsubB();
    for (const u of extraUnsubs) u();
    assert.equal(getIcpcBalloonListenerCount("b-contest-a"), 0);
    assert.equal(getIcpcBalloonListenerCount("b-contest-b"), 0);
  });

  it("enforces MAX_BALLOON_LISTENERS_PER_CONTEST and closes revoked runner streams", () => {
    let evicted = 0;
    const unsubs: Array<() => void> = [];
    for (let i = 0; i < MAX_BALLOON_LISTENERS_PER_CONTEST + 2; i++) {
      unsubs.push(
        subscribeIcpcBalloonEvents("b-contest-max", () => {}, {
          actorId: `runner-${i}`,
          onEvict: () => {
            evicted += 1;
          },
        }),
      );
    }
    assert.equal(evicted, 2);
    assert.equal(getIcpcBalloonListenerCount("b-contest-max"), MAX_BALLOON_LISTENERS_PER_CONTEST);

    const closed = closeIcpcBalloonStreams("b-contest-max", (id) => id === "runner-5");
    assert.equal(closed, 1);
    assert.equal(getIcpcBalloonListenerCount("b-contest-max"), MAX_BALLOON_LISTENERS_PER_CONTEST - 1);

    for (const u of unsubs) u();
    assert.equal(getIcpcBalloonListenerCount("b-contest-max"), 0);
  });

  it("coalesces burst events into a single broadcast with monotonic version increment", async () => {
    const contestId = "b-contest-burst";
    const received: IcpcBalloonBurstEvent[] = [];
    const unsub = subscribeIcpcBalloonEvents(contestId, (evt) => received.push(evt));
    const v0 = getIcpcBalloonVersion(contestId);

    const b1 = makeBalloon({ id: "bal-1", status: "claimed" });
    const b2 = makeBalloon({ id: "bal-2", status: "delivered" });
    const b1Updated = makeBalloon({ id: "bal-1", status: "delivered" });

    publishIcpcBalloonEvent({ contestId, type: "claimed", balloons: [b1] }, { coalesceMs: 30 });
    publishIcpcBalloonEvent({ contestId, type: "delivered", balloons: [b2] }, { coalesceMs: 30 });
    publishIcpcBalloonEvent({ contestId, type: "delivered", balloons: [b1Updated] }, { coalesceMs: 30 });

    // Not flushed yet within the coalesce window.
    assert.equal(received.length, 0);

    await new Promise((r) => setTimeout(r, 60));

    assert.equal(received.length, 1);
    const evt = received[0]!;
    assert.equal(evt.version, v0 + 1);
    assert.equal(evt.needsResync, false);
    assert.deepEqual(evt.types.sort(), ["claimed", "delivered"]);
    assert.equal(evt.balloons?.length, 2);
    // Latest state for bal-1 wins inside the batch.
    assert.equal(evt.balloons?.find((b) => b.id === "bal-1")?.status, "delivered");

    unsub();
  });

  it("escalates large delta bursts above MAX_COALESCED_DELTAS to needsResync without bloated payloads", () => {
    const contestId = "b-contest-storm";
    const received: IcpcBalloonBurstEvent[] = [];
    const unsub = subscribeIcpcBalloonEvents(contestId, (evt) => received.push(evt));

    for (let i = 0; i <= MAX_COALESCED_DELTAS; i++) {
      publishIcpcBalloonEvent(
        { contestId, type: "awarded", addedCount: 1, balloons: [makeBalloon({ id: `bal-${i}` })] },
        { coalesceMs: 5_000 },
      );
    }
    flushIcpcBalloonEvents(contestId);

    assert.equal(received.length, 1);
    assert.equal(received[0]?.needsResync, true);
    assert.equal(received[0]?.balloons, undefined);
    assert.equal(received[0]?.addedCount, MAX_COALESCED_DELTAS + 1);

    unsub();
  });

  it("still bumps monotonic version even when zero SSE listeners are connected", () => {
    const contestId = "b-contest-nolisteners";
    const v0 = getIcpcBalloonVersion(contestId);
    publishIcpcBalloonEvent({ contestId, type: "awarded", addedCount: 1, needsResync: true });
    assert.equal(getIcpcBalloonVersion(contestId), v0 + 1);
  });
});

describe("native freeze guard, delta merge & alert deduplication", () => {
  it("skips DOMjudge sync on native contests and whenever effectively frozen", () => {
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "native", domjudgeContestId: "dj-1" }, false), false);
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "native", domjudgeContestId: null }, true), false);
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "domjudge", domjudgeContestId: "dj-1" }, true), false);
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "domjudge", domjudgeContestId: "" }, false), false);
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "domjudge", domjudgeContestId: "dj-1" }, false), true);
    assert.equal(shouldSyncBalloonsFromDomjudge({ judgeBackend: "shadow", domjudgeContestId: "dj-1" }, false), true);
  });

  it("deduplicates alerts using an append-only bounded set so released balloons never double-alert", () => {
    const notified = new Set<string>(["b-initial-unclaimed", "b-initial-claimed"]);

    // 1. Brand-new unclaimed balloon triggers alert once.
    const firstBatch = collectNewBalloonAlerts(
      [
        { id: "b-initial-unclaimed", status: "unclaimed" },
        { id: "b-new-1", status: "unclaimed" },
        { id: "b-already-claimed", status: "claimed" },
      ],
      notified,
      10,
    );
    assert.deepEqual(
      firstBatch.map((b) => b.id),
      ["b-new-1"],
    );

    // 2. b-new-1 gets claimed, then later released back to unclaimed — must NOT re-alert!
    const afterClaim = collectNewBalloonAlerts([{ id: "b-new-1", status: "claimed" }], notified, 10);
    assert.equal(afterClaim.length, 0);

    const afterRelease = collectNewBalloonAlerts(
      [
        { id: "b-new-1", status: "unclaimed" },
        { id: "b-initial-claimed", status: "unclaimed" },
        { id: "b-already-claimed", status: "unclaimed" },
      ],
      notified,
      10,
    );
    assert.equal(afterRelease.length, 0);

    // 3. Respects bounded cap.
    for (let i = 0; i < 15; i++) {
      collectNewBalloonAlerts([{ id: `overflow-${i}`, status: "unclaimed" }], notified, 5);
    }
    assert.equal(notified.size, 5);
  });

  it("merges delta balloon rows and preserves solvedAt asc / firstEverSolve desc ordering", () => {
    const b1 = makeBalloon({ id: "b1", solvedAt: "2026-12-26T10:05:00.000Z" });
    const b2 = makeBalloon({ id: "b2", solvedAt: "2026-12-26T10:01:00.000Z" });
    const b3 = makeBalloon({ id: "b3", solvedAt: "2026-12-26T10:01:00.000Z", isFirstEverSolve: true });

    const merged = applyBalloonDelta([b1, b2], [b3, { ...b1, status: "claimed" }]);
    assert.deepEqual(
      merged.map((b) => b.id),
      ["b3", "b2", "b1"],
    );
    assert.equal(merged.find((b) => b.id === "b1")?.status, "claimed");

    const afterRemove = applyBalloonDelta(merged, [], ["b2"]);
    assert.deepEqual(
      afterRemove.map((b) => b.id),
      ["b3", "b1"],
    );
  });

  it("distinguishes cap eviction ('limit') from revocation ('revoked') and bumps mutationSeq synchronously", () => {
    const contestId = "b-contest-reasons";
    const reasons: BalloonEvictReason[] = [];
    const unsubs: Array<() => void> = [];

    for (let i = 0; i < MAX_BALLOON_LISTENERS_PER_ACTOR + 1; i++) {
      unsubs.push(
        subscribeIcpcBalloonEvents(contestId, () => {}, {
          actorId: "runner-x",
          onEvict: (r) => reasons.push(r),
        }),
      );
    }
    assert.deepEqual(reasons, ["limit"]);

    const seq0 = getIcpcBalloonMutationSeq(contestId);
    const v0 = getIcpcBalloonVersion(contestId);
    publishIcpcBalloonEvent(
      { contestId, type: "claimed", balloons: [makeBalloon({ id: "bal-seq", status: "claimed" })] },
      { coalesceMs: 5_000 },
    );
    // mutationSeq increments immediately even before the 250ms coalesce window flushes.
    assert.equal(getIcpcBalloonMutationSeq(contestId), seq0 + 1);
    assert.equal(getIcpcBalloonVersion(contestId), v0);
    flushIcpcBalloonEvents(contestId);
    assert.equal(getIcpcBalloonVersion(contestId), v0 + 1);

    closeIcpcBalloonStreams(contestId, (id) => id === "runner-x");
    assert.equal(reasons.filter((r) => r === "revoked").length, MAX_BALLOON_LISTENERS_PER_ACTOR);
    for (const u of unsubs) u();
  });

  it("computes the soonest upcoming freeze/end wall-clock boundary accurately", () => {
    const now = 1_000_000;
    assert.equal(computeNextFreezeBoundaryMs(now + 60_000, now + 120_000, now), now + 60_000);
    assert.equal(computeNextFreezeBoundaryMs(now - 10_000, now + 120_000, now), now + 120_000);
    assert.equal(computeNextFreezeBoundaryMs(null, now + 120_000, now), now + 120_000);
    assert.equal(computeNextFreezeBoundaryMs(now - 60_000, now - 1_000, now), null);
  });

  it("detects when a cached live snapshot has crossed a Blind Hour or contest-end boundary", () => {
    const freezeAt = 2_000_000;
    const endsAt = 3_000_000;
    assert.equal(
      hasSnapshotCrossedFreezeBoundary({ fetchedAtMs: freezeAt - 500, freezeStartsAtMs: freezeAt, endsAtMs: endsAt }, freezeAt + 100),
      true,
    );
    assert.equal(
      hasSnapshotCrossedFreezeBoundary({ fetchedAtMs: freezeAt + 100, freezeStartsAtMs: freezeAt, endsAtMs: endsAt }, freezeAt + 1_000),
      false,
    );
    assert.equal(
      hasSnapshotCrossedFreezeBoundary({ fetchedAtMs: endsAt - 500, freezeStartsAtMs: freezeAt, endsAtMs: endsAt }, endsAt + 10),
      true,
    );
  });

  it("emits stable bus epoch and coalesces same-batch update-then-remove cleanly", () => {
    const contestId = "b-contest-epoch-remove";
    const received: IcpcBalloonBurstEvent[] = [];
    const unsub = subscribeIcpcBalloonEvents(contestId, (evt) => received.push(evt));
    const epoch = getIcpcBalloonBusEpoch();
    assert.ok(epoch.length > 0);

    publishIcpcBalloonEvent(
      { contestId, type: "claimed", balloons: [makeBalloon({ id: "bal-del", status: "claimed" })] },
      { coalesceMs: 5_000 },
    );
    publishIcpcBalloonEvent(
      { contestId, type: "removed", removedIds: ["bal-del"] },
      { coalesceMs: 5_000 },
    );
    flushIcpcBalloonEvents(contestId);

    assert.equal(received.length, 1);
    assert.equal(received[0]?.epoch, epoch);
    assert.equal(received[0]?.balloons, undefined);
    assert.deepEqual(received[0]?.removedIds, ["bal-del"]);

    unsub();
  });
});
