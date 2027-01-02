import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeContestScoreboard,
  type ManualScoreboardProblem,
  type ManualScoreboardSubmission,
  type ManualScoreboardTeam,
} from "./icpc-rules";
import {
  applyVerdictToWarmScoreboards,
  getIncrementalScoreboard,
  IncrementalScoreboardState,
  setIncrementalScoreboard,
} from "./icpc-scoreboard-delta";

const START_MS = Date.parse("2026-10-10T09:00:00Z");
const END_MS = START_MS + 5 * 60 * 60_000;
const FREEZE_MS = START_MS + 4 * 60 * 60_000;

const problems: ManualScoreboardProblem[] = [
  { id: "p-a", letter: "A", domjudgeProblemId: "p-a" },
  { id: "p-b", letter: "B", domjudgeProblemId: "p-b" },
];

const teams: ManualScoreboardTeam[] = [
  {
    id: "t-1",
    name: "Alpha",
    affiliation: "PSUT",
    category: "official",
    domjudgeTeamId: "t-1",
    penaltyAdjustmentMin: 0,
    isDisqualified: false,
  },
  {
    id: "t-2",
    name: "Beta",
    affiliation: "PSUT",
    category: "official",
    domjudgeTeamId: "t-2",
    penaltyAdjustmentMin: 5,
    isDisqualified: false,
  },
  {
    id: "t-3",
    name: "Unofficial Guest",
    affiliation: "Guest",
    category: "unofficial",
    domjudgeTeamId: "t-3",
    penaltyAdjustmentMin: 0,
    isDisqualified: false,
  },
  {
    id: "t-4",
    name: "Disqualified Team",
    affiliation: "PSUT",
    category: "official",
    domjudgeTeamId: "t-4",
    penaltyAdjustmentMin: 0,
    isDisqualified: true,
  },
];

function isoAtMin(min: number): string {
  return new Date(START_MS + min * 60_000).toISOString();
}

describe("IncrementalScoreboardState parity with computeContestScoreboard", () => {
  it("matches full SQL/pure recomputation across WA, CE, AC, tie-breaks, freeze, and rejudge FTS transfer", () => {
    const subs: ManualScoreboardSubmission[] = [];
    const verdicts = new Map<string, string>();

    const makeFreshFull = (publicOnly: boolean) =>
      computeContestScoreboard({
        submissions: subs,
        verdicts,
        problems,
        teams,
        contestStartsAtMs: START_MS,
        contestEndsAtMs: END_MS,
        freezeCutoffMs: FREEZE_MS,
        publicOnly,
        actorTeamId: null,
      });

    const pubEngine = new IncrementalScoreboardState({
      contestId: "c-1",
      problems,
      teams,
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: FREEZE_MS,
      publicOnly: true,
    });
    const staffEngine = new IncrementalScoreboardState({
      contestId: "c-1",
      problems,
      teams,
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: FREEZE_MS,
      publicOnly: false,
    });

    const pushSub = (id: string, teamId: string, problemId: string, min: number, verdict: string | null) => {
      const timeIso = isoAtMin(min);
      const existing = subs.find((s) => s.id === id);
      if (!existing) {
        subs.push({ id, teamDjId: teamId, problemDjId: problemId, timeIso });
      }
      if (verdict) verdicts.set(id, verdict);
      else verdicts.delete(id);

      const delta = {
        id,
        teamId,
        problemId,
        submittedAtMs: Date.parse(timeIso),
        verdict,
      };
      const pubPatch = pubEngine.applySubmissionVerdict(delta);
      const staffPatch = staffEngine.applySubmissionVerdict(delta);
      assert.deepEqual(pubEngine.snapshot(), makeFreshFull(true));
      assert.deepEqual(staffEngine.snapshot(), makeFreshFull(false));
      return { pubPatch, staffPatch };
    };

    // 1. CE incurs 0 penalty (no visible scoreboard change -> null patch, seq stays 0!),
    // WA incurs +20 on eventual AC
    const r1 = pushSub("s1", "t-1", "p-a", 10, "CE");
    assert.equal(r1.pubPatch, null);
    assert.equal(pubEngine.seq, 0);
    const r2 = pushSub("s2", "t-1", "p-a", 12, "WA");
    assert.ok(r2.pubPatch && r2.pubPatch.seq === 1);
    const r3 = pushSub("s3", "t-1", "p-a", 15, "AC"); // Alpha solves A at 15 + 20 = 35 (FTS!)
    assert.ok(r3.pubPatch && r3.pubPatch.seq === 2);

    // 2. Beta solves A at min 30 (penalty 30 + 5 adjustment = 35 -> tied rank 1 with Alpha!)
    pushSub("s4", "t-2", "p-a", 30, "AC");
    const tiedSnap = pubEngine.snapshot();
    assert.equal(tiedSnap[0]?.rank, 1);
    assert.equal(tiedSnap[1]?.rank, 1);

    // 3. Unofficial solves B first -> should NOT steal official FTS!
    pushSub("s5", "t-3", "p-b", 35, "AC");
    pushSub("s6", "t-2", "p-b", 40, "AC"); // Beta gets official FTS on B and overtakes Alpha
    assert.equal(pubEngine.snapshot()[0]?.teamId, "t-2");

    // 4. Frozen submission at min 250 (after 240m freeze):
    // Arrival as PENDING bumps public pending count; committing AC later must be a public no-op (no SSE leak!)
    const frozenPending = pushSub("s7", "t-1", "p-b", 250, "PENDING");
    assert.ok(frozenPending.pubPatch);
    const seqBeforeFrozenCommit = pubEngine.seq;
    const frozenCommit = pushSub("s7", "t-1", "p-b", 250, "AC");
    assert.equal(frozenCommit.pubPatch, null);
    assert.equal(pubEngine.seq, seqBeforeFrozenCommit);
    assert.ok(frozenCommit.staffPatch); // Staff scoreboard DOES receive the AC delta!
    const pubAfterFreeze = pubEngine.snapshot();
    const staffAfterFreeze = staffEngine.snapshot();
    const alphaPub = pubAfterFreeze.find((r) => r.teamId === "t-1")!;
    const alphaStaff = staffAfterFreeze.find((r) => r.teamId === "t-1")!;
    assert.equal(alphaPub.solved, 1);
    assert.equal(alphaPub.problems[1]?.pending, 1);
    assert.equal(alphaStaff.solved, 2);

    // 5. Rejudge downgrades Alpha's s3 (AC -> WA): FTS on problem A transfers cleanly to Beta!
    const rejudge = pushSub("s3", "t-1", "p-a", 15, "WA");
    assert.ok(rejudge.pubPatch);
    const betaAfterRejudge = pubEngine.snapshot().find((r) => r.teamId === "t-2")!;
    assert.equal(betaAfterRejudge.problems[0]?.firstToSolve, true);
    assert.equal(pubEngine.snapshot().find((r) => r.teamId === "t-1")?.solved, 0);

    // 6. Disqualified team submission ignored on public scoreboard, tracked on staff scoreboard
    pushSub("s8", "t-4", "p-a", 5, "AC");
    assert.equal(pubEngine.snapshot().some((r) => r.teamId === "t-4"), false);
    assert.equal(staffEngine.snapshot().find((r) => r.teamId === "t-4")?.rank, 0);
  });

  it("memoizes snapshot & solve stats by seq and validates freshness against cacheGen + safety TTL", () => {
    const engine = new IncrementalScoreboardState({
      contestId: "c-2",
      problems,
      teams,
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: null,
      publicOnly: true,
      syncedCacheGen: 7,
      loadedAtMs: 1_000_000,
    });

    assert.equal(engine.isFresh(7, 1_010_000), true);
    assert.equal(engine.isFresh(8, 1_010_000), false);
    assert.equal(engine.isFresh(7, 1_035_000), false);

    const viewA = engine.getMemoizedView();
    const viewB = engine.getMemoizedView();
    assert.equal(viewA, viewB);

    engine.applySubmissionVerdict({
      id: "s-ac",
      teamId: "t-1",
      problemId: "p-a",
      submittedAtMs: START_MS + 60_000,
      verdict: "AC",
    });
    const viewC = engine.getMemoizedView();
    assert.notEqual(viewC, viewA);
    assert.equal(viewC.solveStatsByProblemId["p-a"]?.solvedCount, 1);

    // Scheduled blind-hour freeze transition: pre-freeze engine with validUntilMs = FREEZE_MS
    // must be evicted by applyVerdictToWarmScoreboards once nowMs >= FREEZE_MS (no public SSE leak!)
    const preFreezeEngine = new IncrementalScoreboardState({
      contestId: "c-freeze-test",
      problems,
      teams,
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: null,
      publicOnly: true,
      syncedCacheGen: 10,
      loadedAtMs: FREEZE_MS - 5_000,
      validUntilMs: FREEZE_MS,
    });
    setIncrementalScoreboard("c-freeze-test", "public", preFreezeEngine);
    const leaked = applyVerdictToWarmScoreboards(
      "c-freeze-test",
      {
        id: "s-post-freeze",
        teamId: "t-1",
        problemId: "p-a",
        submittedAtMs: FREEZE_MS + 1_000,
        verdict: "AC",
      },
      { prevGen: 10, nextGen: 11 },
      FREEZE_MS + 1_000,
    );
    assert.equal(leaked.publicPatch, null);
    assert.equal(getIncrementalScoreboard("c-freeze-test", "public"), undefined);
  });

  it("memoizes pre-serialized scoreboard payloads per variant and invalidates on seq bump", () => {
    const engine = new IncrementalScoreboardState({
      contestId: "c-preser",
      problems,
      teams,
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: null,
      publicOnly: true,
    });

    let builds = 0;
    const p1 = engine.getOrBuildPreSerialized("all|pub", () => {
      builds++;
      return { ok: true, rows: engine.getMemoizedView().rows };
    });
    const p2 = engine.getOrBuildPreSerialized("all|pub", () => {
      builds++;
      return { ok: true, rows: engine.getMemoizedView().rows };
    });
    assert.equal(builds, 1);
    assert.equal(p1, p2);

    engine.applySubmissionVerdict({
      id: "s-ac-preser",
      teamId: "t-1",
      problemId: "p-a",
      submittedAtMs: START_MS + 120_000,
      verdict: "AC",
    });

    const p3 = engine.getOrBuildPreSerialized("all|pub", () => {
      builds++;
      return { ok: true, rows: engine.getMemoizedView().rows };
    });
    assert.equal(builds, 2);
    assert.notEqual(p3.etag, p1.etag);
  });

  it("excludes JUDGE_ERROR and CE from wrong-attempt penalty", () => {
    const engine = new IncrementalScoreboardState({
      contestId: "c-je-test",
      problems,
      teams,
      submissions: [
        { id: "s1", teamDjId: "t-1", problemDjId: "p-a", timeIso: new Date(START_MS + 60_000).toISOString() },
        { id: "s2", teamDjId: "t-1", problemDjId: "p-a", timeIso: new Date(START_MS + 120_000).toISOString() },
        { id: "s3", teamDjId: "t-1", problemDjId: "p-a", timeIso: new Date(START_MS + 300_000).toISOString() },
      ],
      verdicts: new Map([
        ["s1", "JUDGE_ERROR"],
        ["s2", "CE"],
        ["s3", "AC"],
      ]),
      contestStartsAtMs: START_MS,
      contestEndsAtMs: END_MS,
      freezeCutoffMs: null,
      publicOnly: true,
    });
    const alpha = engine.getMemoizedView().rows.find((r) => r.teamId === "t-1")!;
    assert.equal(alpha.solved, 1);
    assert.equal(alpha.penalty, 5);
    assert.equal(alpha.problems[0].attempts, 1);
  });
});
