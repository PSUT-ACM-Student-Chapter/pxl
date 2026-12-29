import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeProgressBucket,
  CONTESTANT_EVENT_RING_SIZE,
  getContestantEventReplay,
  getIcpcContestantBusEpoch,
  getIcpcContestantListenerCount,
  jitteredSseLifetimeMs,
  markContestantTeamPending,
  publishIcpcContestantEvent,
  STREAM_LIFETIME_JITTER_MS,
  STREAM_MIN_LIFETIME_MS,
  subscribeIcpcContestantEvents,
  type ContestantEvictReason,
  type IcpcContestantEvent,
} from "./icpc-contestant-events";

describe("icpc-contestant-events O(1) SSE bus", () => {
  it("routes team-scoped and user-scoped events in O(1) without leaking across teams or relays", () => {
    const contestId = "sse-routing-1";
    const teamA: IcpcContestantEvent[] = [];
    const teamB: IcpcContestantEvent[] = [];
    const soloU: IcpcContestantEvent[] = [];
    const relay: IcpcContestantEvent[] = [];

    const uA = subscribeIcpcContestantEvents(contestId, (e) => teamA.push(e), {
      actorId: "team:a",
      teamId: "a",
      userId: null,
    });
    const uB = subscribeIcpcContestantEvents(contestId, (e) => teamB.push(e), {
      actorId: "team:b",
      teamId: "b",
      userId: null,
    });
    const uU = subscribeIcpcContestantEvents(contestId, (e) => soloU.push(e), {
      actorId: "user:u1",
      teamId: null,
      userId: "u1",
    });
    const uR = subscribeIcpcContestantEvents(contestId, (e) => relay.push(e), {
      actorId: "projector-relay",
      teamId: null,
      userId: null,
      isRelay: true,
    });

    assert.equal(getIcpcContestantListenerCount(contestId).direct, 3);
    assert.equal(getIcpcContestantListenerCount(contestId).relay, 1);

    const d1 = publishIcpcContestantEvent({
      type: "submission_verdict",
      contestId,
      teamId: "a",
      submissionId: "sub-1",
      verdict: "AC",
    });
    assert.equal(d1, 1);
    assert.equal(teamA.length, 1);
    assert.equal(teamB.length, 0);
    assert.equal(soloU.length, 0);
    assert.equal(relay.length, 0);

    const d2 = publishIcpcContestantEvent({
      type: "submission_verdict",
      contestId,
      userId: "u1",
      submissionId: "sub-2",
      verdict: "WA",
    });
    assert.equal(d2, 1);
    assert.equal(soloU.length, 1);
    assert.equal(teamA.length, 1);
    assert.equal(relay.length, 0);

    // Broadcast reaches all direct listeners AND public relay with shared pre-encoded frame.
    const directFrames: Array<Uint8Array | undefined> = [];
    const uC = subscribeIcpcContestantEvents(
      contestId,
      (_e, frame) => directFrames.push(frame),
      { actorId: "team:c", teamId: "c", userId: null },
    );
    const uD = subscribeIcpcContestantEvents(
      contestId,
      (_e, frame) => directFrames.push(frame),
      { actorId: "team:d", teamId: "d", userId: null },
    );

    const d3 = publishIcpcContestantEvent({
      type: "clarification",
      contestId,
    });
    assert.equal(d3, 6); // 5 direct + 1 relay
    assert.equal(relay.length, 1);
    assert.ok(directFrames[0] instanceof Uint8Array);
    assert.equal(directFrames[0], directFrames[1], "broadcast reuses single pre-encoded Uint8Array");

    uA();
    uB();
    uU();
    uR();
    uC();
    uD();
    assert.equal(getIcpcContestantListenerCount(contestId).total, 0);
  });

  it("buckets submission_progress into quartiles, suppresses duplicate buckets, and strips raw counts", () => {
    assert.equal(computeProgressBucket(0, 50), 0);
    assert.equal(computeProgressBucket(12, 50), 0); // 24% -> 0
    assert.equal(computeProgressBucket(13, 50), 25); // 26% -> 25
    assert.equal(computeProgressBucket(25, 50), 50);
    assert.equal(computeProgressBucket(38, 50), 75);
    assert.equal(computeProgressBucket(50, 50), 100);
    assert.equal(computeProgressBucket(undefined, 50), undefined);
    assert.equal(computeProgressBucket(5, 0), undefined);

    const contestId = "sse-progress-1";
    const received: IcpcContestantEvent[] = [];
    const unsub = subscribeIcpcContestantEvents(contestId, (e) => received.push(e), {
      actorId: "team:p1",
      teamId: "p1",
      userId: null,
    });

    // Compiling stage emitted once
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_progress",
        contestId,
        teamId: "p1",
        submissionId: "sub-q1",
        stage: "compiling",
        progressIndex: 0,
        totalCases: 40,
      }),
      1,
    );
    // Duplicate compiling tick suppressed
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_progress",
        contestId,
        teamId: "p1",
        submissionId: "sub-q1",
        stage: "compiling",
        progressIndex: 0,
        totalCases: 40,
      }),
      0,
    );
    // Running 1/40 -> 0%, 5/40 -> still 0% (suppressed), 10/40 -> 25% (emitted), 20/40 -> 50% (emitted)
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_progress",
        contestId,
        teamId: "p1",
        submissionId: "sub-q1",
        stage: "running",
        progressIndex: 1,
        totalCases: 40,
      }),
      1,
    );
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_progress",
        contestId,
        teamId: "p1",
        submissionId: "sub-q1",
        stage: "running",
        progressIndex: 5,
        totalCases: 40,
      }),
      0,
    );
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_progress",
        contestId,
        teamId: "p1",
        submissionId: "sub-q1",
        stage: "running",
        progressIndex: 10,
        totalCases: 40,
      }),
      1,
    );

    assert.equal(received.length, 3);
    assert.equal(received[0]?.stage, "compiling");
    assert.equal(received[0]?.progressBucket, 0);
    assert.equal(received[0]?.progressIndex, undefined);
    assert.equal(received[0]?.totalCases, undefined);
    assert.equal(received[1]?.stage, "running");
    assert.equal(received[1]?.progressBucket, 0);
    assert.equal(received[2]?.progressBucket, 25);

    // Verdict clears progress dedup tracker cleanly.
    publishIcpcContestantEvent({
      type: "submission_verdict",
      contestId,
      teamId: "p1",
      submissionId: "sub-q1",
      verdict: "AC",
    });

    unsub();
  });

  it("evicts duplicate tabs first, then idle non-pending streams, protecting PENDING teams", () => {
    const contestId = "sse-evict-1";
    const evicted: Array<{ label: string; reason: ContestantEvictReason }> = [];
    const unsubs: Array<() => void> = [];

    // Cap = 3. Connect:
    // 1. team-pending (oldest, but has PENDING submission -> MUST be protected!)
    // 2. team-dup tab 1 + tab 2 (duplicate actor -> MUST be evicted first!)
    unsubs.push(
      subscribeIcpcContestantEvents(contestId, () => {}, {
        actorId: "team:pending",
        teamId: "pending",
        userId: null,
        maxPerContest: 3,
        nowMs: 1_000,
        onEvict: (reason) => evicted.push({ label: "pending", reason }),
      }),
    );
    markContestantTeamPending(contestId, "pending", true, 1_000);

    unsubs.push(
      subscribeIcpcContestantEvents(contestId, () => {}, {
        actorId: "team:dup",
        teamId: "dup",
        userId: null,
        maxPerContest: 3,
        nowMs: 2_000,
        onEvict: (reason) => evicted.push({ label: "dup-1", reason }),
      }),
    );
    unsubs.push(
      subscribeIcpcContestantEvents(contestId, () => {}, {
        actorId: "team:dup",
        teamId: "dup",
        userId: null,
        maxPerContest: 3,
        nowMs: 3_000,
        onEvict: (reason) => evicted.push({ label: "dup-2", reason }),
      }),
    );

    // 4th connection triggers smart eviction -> dup-1 evicted first with reason "duplicate"!
    unsubs.push(
      subscribeIcpcContestantEvents(contestId, () => {}, {
        actorId: "team:idle",
        teamId: "idle",
        userId: null,
        maxPerContest: 3,
        nowMs: 4_000,
        onEvict: (reason) => evicted.push({ label: "idle", reason }),
      }),
    );
    assert.deepEqual(evicted, [{ label: "dup-1", reason: "duplicate" }]);

    // 5th connection: remaining are pending (1000, PENDING), dup-2 (3000, idle), idle (4000, idle).
    // Smart eviction MUST skip pending (even though oldest!) and evict dup-2 with reason "capacity"!
    unsubs.push(
      subscribeIcpcContestantEvents(contestId, () => {}, {
        actorId: "team:new",
        teamId: "new",
        userId: null,
        maxPerContest: 3,
        nowMs: 5_000,
        onEvict: (reason) => evicted.push({ label: "new", reason }),
      }),
    );
    assert.deepEqual(evicted, [
      { label: "dup-1", reason: "duplicate" },
      { label: "dup-2", reason: "capacity" },
    ]);

    for (const u of unsubs) u();
  });

  it("replays missed broadcast events from the 50-event Last-Event-ID ring buffer and signals resync on gap", () => {
    const contestId = "sse-ring-1";
    const epoch = getIcpcContestantBusEpoch();

    // Publish 3 broadcasts with 0 connected listeners (e.g. while tabs are hidden).
    publishIcpcContestantEvent({ type: "contest_update", contestId });
    publishIcpcContestantEvent({ type: "clarification", contestId });
    publishIcpcContestantEvent({ type: "contest_update", contestId });

    const r1 = getContestantEventReplay(contestId, `${epoch}:1`);
    assert.equal(r1.status, "ok");
    if (r1.status === "ok") {
      assert.equal(r1.frames.length, 2);
      const text0 = new TextDecoder().decode(r1.frames[0]);
      assert.match(text0, /id: [^\n]+:2\nevent: clarification/);
    }

    // Already at latest -> 0 frames, no resync.
    const rUpToDate = getContestantEventReplay(contestId, `${epoch}:3`);
    assert.equal(rUpToDate.status, "ok");
    if (rUpToDate.status === "ok") {
      assert.equal(rUpToDate.frames.length, 0);
    }

    // Wrong epoch (server restart) -> resync.
    assert.equal(getContestantEventReplay(contestId, "deadbeef:1").status, "resync");

    // Push > 50 more broadcasts -> seq 1 falls off the ring buffer -> resync.
    for (let i = 0; i < CONTESTANT_EVENT_RING_SIZE + 5; i++) {
      publishIcpcContestantEvent({ type: "contest_update", contestId });
    }
    assert.equal(getContestantEventReplay(contestId, `${epoch}:1`).status, "resync");

    // Recent seq still replays cleanly.
    const latestSeq = 3 + CONTESTANT_EVENT_RING_SIZE + 5;
    const rRecent = getContestantEventReplay(contestId, `${epoch}:${latestSeq - 2}`);
    assert.equal(rRecent.status, "ok");
    if (rRecent.status === "ok") {
      assert.equal(rRecent.frames.length, 2);
    }
  });

  it("jitters stream lifetimes within 25-35 minutes", () => {
    assert.equal(jitteredSseLifetimeMs(() => 0), STREAM_MIN_LIFETIME_MS);
    const maxVal = jitteredSseLifetimeMs(() => 0.999999);
    assert.ok(maxVal >= STREAM_MIN_LIFETIME_MS);
    assert.ok(maxVal < STREAM_MIN_LIFETIME_MS + STREAM_LIFETIME_JITTER_MS);
  });

  it("blocks unscoped submission progress/verdict broadcasts and preserves multi-submit & pre-connect PENDING protection", () => {
    const contestId = "sse-privacy-pending-1";
    const received: IcpcContestantEvent[] = [];
    const evicted: string[] = [];

    // Team submits BEFORE its SSE stream reconnects.
    markContestantTeamPending(contestId, "t-sub", true, 1_000, "sub-a");
    markContestantTeamPending(contestId, "t-sub", true, 1_000, "sub-b");

    // Reconnecting stream MUST inherit PENDING protection automatically.
    const uSub = subscribeIcpcContestantEvents(contestId, (e) => received.push(e), {
      actorId: "team:t-sub",
      teamId: "t-sub",
      userId: null,
      maxPerContest: 2,
      nowMs: 1_500,
      onEvict: () => evicted.push("t-sub"),
    });
    const uIdle = subscribeIcpcContestantEvents(contestId, () => {}, {
      actorId: "team:t-idle",
      teamId: "t-idle",
      userId: null,
      maxPerContest: 2,
      nowMs: 2_000,
      onEvict: () => evicted.push("t-idle"),
    });

    // Unscoped submission_verdict/progress MUST be dropped (0 delivered, never broadcast).
    assert.equal(
      publishIcpcContestantEvent({
        type: "submission_verdict",
        contestId,
        submissionId: "sub-leak",
        verdict: "AC",
      }),
      0,
    );
    assert.equal(received.length, 0);

    // Resolving ONLY sub-a leaves sub-b pending -> t-sub stays protected from eviction!
    publishIcpcContestantEvent({
      type: "submission_verdict",
      contestId,
      teamId: "t-sub",
      submissionId: "sub-a",
      verdict: "WA",
      at: 2_100,
    });

    // 3rd team connects -> MUST evict t-idle, NOT t-sub!
    const uNew = subscribeIcpcContestantEvents(contestId, () => {}, {
      actorId: "team:t-new",
      teamId: "t-new",
      userId: null,
      maxPerContest: 2,
      nowMs: 2_500,
      onEvict: () => evicted.push("t-new"),
    });
    assert.deepEqual(evicted, ["t-idle"]);

    uSub();
    uIdle();
    uNew();
  });
});
