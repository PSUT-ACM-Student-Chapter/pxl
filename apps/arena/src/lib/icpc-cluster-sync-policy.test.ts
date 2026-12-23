import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildEventMerkleBuckets,
  compareVerdictPrecedence,
  diffEventMerkleBuckets,
  evaluateClusterNodeHealth,
  IncrementalScoreboardIndex,
} from "./icpc-cluster-sync-policy";

describe("icpc-cluster-sync-policy", () => {
  it("detects exact divergent buckets via Bucketed Event Merkle Tree", () => {
    const baseEvents = [
      { eventId: "01A", originNodeId: "cloud-1", originSeq: 1, hlcTs: "1798043746001:0000:cloud-1" },
      { eventId: "01B", originNodeId: "cloud-1", originSeq: 2, hlcTs: "1798043746002:0000:cloud-1" },
      { eventId: "01C", originNodeId: "lan-1", originSeq: 105, hlcTs: "1798043746003:0000:lan-1" },
    ];
    const local = buildEventMerkleBuckets(baseEvents, 100);
    const same = buildEventMerkleBuckets([...baseEvents].reverse(), 100);
    assert.equal(local.rootHash, same.rootHash);
    assert.deepEqual(diffEventMerkleBuckets(local, same), []);

    const remoteWithExtra = buildEventMerkleBuckets(
      [
        ...baseEvents,
        { eventId: "01D", originNodeId: "lan-1", originSeq: 106, hlcTs: "1798043746004:0000:lan-1" },
        { eventId: "01E", originNodeId: "lan-1", originSeq: 205, hlcTs: "1798043746005:0000:lan-1" },
      ],
      100,
    );
    const diffs = diffEventMerkleBuckets(local, remoteWithExtra);
    assert.deepEqual(diffs, [
      { originNodeId: "lan-1", bucketIndex: 1, side: "divergent" },
      { originNodeId: "lan-1", bucketIndex: 2, side: "missing_local" },
    ]);
  });

  it("enforces deterministic conflict-free verdict precedence lattice using HLC", () => {
    const autoOfficial = {
      verdictSource: "auto" as const,
      isReferenceVerified: false,
      problemRevision: 1,
      hlcTs: "1798043746100:0000:cloud-1",
      eventId: "01A",
    };
    const autoReference = {
      verdictSource: "auto" as const,
      isReferenceVerified: true,
      problemRevision: 1,
      hlcTs: "1798043746101:0000:cloud-1",
      eventId: "01B",
    };
    const autoRev2 = {
      verdictSource: "auto" as const,
      isReferenceVerified: false,
      problemRevision: 2,
      hlcTs: "1798043746102:0000:cloud-1",
      eventId: "01C",
    };
    const manualLockedOlder = {
      verdictSource: "manual_locked" as const,
      isReferenceVerified: false,
      problemRevision: 1,
      hlcTs: "1798043746099:0000:cloud-1",
      eventId: "01D",
    };
    const manualLockedNewer = {
      verdictSource: "manual_locked" as const,
      isReferenceVerified: false,
      problemRevision: 1,
      hlcTs: "1798043746200:0000:lan-1",
      eventId: "01E",
    };

    assert.ok(compareVerdictPrecedence(autoReference, autoOfficial) > 0);
    assert.ok(compareVerdictPrecedence(autoRev2, autoReference) > 0);
    assert.ok(compareVerdictPrecedence(manualLockedOlder, autoRev2) > 0);
    assert.ok(compareVerdictPrecedence(autoRev2, manualLockedOlder) < 0);
    assert.ok(compareVerdictPrecedence(manualLockedNewer, manualLockedOlder) > 0);
  });

  it("updates standings incrementally including rejudge downgrades, CE exclusions, and disqualifications", () => {
    const idx = new IncrementalScoreboardIndex([
      { id: "t1", penaltyAdjustmentMin: 0 },
      { id: "t2", penaltyAdjustmentMin: 0 },
      { id: "t3", isDisqualified: true },
    ]);
    idx.applyVerdict({ submissionId: "s1", teamId: "t1", problemId: "A", verdict: "WA", contestMinutes: 10 });
    idx.applyVerdict({ submissionId: "s2", teamId: "t1", problemId: "A", verdict: "CE", contestMinutes: 12 });
    idx.applyVerdict({ submissionId: "s3", teamId: "t1", problemId: "A", verdict: "AC", contestMinutes: 15 });
    idx.applyVerdict({ submissionId: "s4", teamId: "t2", problemId: "A", verdict: "AC", contestMinutes: 20 });
    idx.applyVerdict({ submissionId: "s5", teamId: "t3", problemId: "A", verdict: "AC", contestMinutes: 5 });

    const first = idx.getStandings();
    assert.equal(first[0]!.teamId, "t2");
    assert.equal(first[0]!.penaltyMinutes, 20);
    assert.equal(first[1]!.teamId, "t1");
    assert.equal(first[1]!.penaltyMinutes, 35);
    assert.equal(first[2]!.teamId, "t3");
    assert.equal(first[2]!.isDisqualified, true);

    // Rejudge downgrades t2's AC to WA -> t1 immediately becomes #1!
    idx.applyVerdict({ submissionId: "s4", teamId: "t2", problemId: "A", verdict: "WA", contestMinutes: 20 });
    const afterRejudge = idx.getStandings();
    assert.equal(afterRejudge[0]!.teamId, "t1");
    assert.equal(afterRejudge[0]!.rank, 1);
    assert.equal(afterRejudge[1]!.teamId, "t2");
    assert.equal(afterRejudge[1]!.solvedCount, 0);
  });

  it("classifies cluster node health states", () => {
    const now = 1_000_000;
    assert.equal(evaluateClusterNodeHealth({ status: "revoked", lastSeenAtMs: now, nowMs: now, eventLag: 0 }), "revoked");
    assert.equal(evaluateClusterNodeHealth({ status: "active", lastSeenAtMs: now - 90_000, nowMs: now, eventLag: 0 }), "offline");
    assert.equal(evaluateClusterNodeHealth({ status: "active", lastSeenAtMs: now - 5_000, nowMs: now, eventLag: 40 }), "lagging");
    assert.equal(evaluateClusterNodeHealth({ status: "active", lastSeenAtMs: now - 5_000, nowMs: now, eventLag: 3 }), "online");
  });
});
