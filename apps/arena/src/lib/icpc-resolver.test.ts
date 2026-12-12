import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDemoResolverDataset,
  createResolverState,
  medalForRank,
  revealAllResolver,
  stepResolver,
  synthesizeFrozenRows,
  type ResolverRowInput,
} from "./icpc-resolver";

function samplePair(): { frozen: ResolverRowInput[]; final: ResolverRowInput[] } {
  const frozen: ResolverRowInput[] = [
    {
      rank: 1,
      teamId: "alpha",
      teamName: "Alpha",
      affiliation: "PSUT",
      solved: 2,
      penalty: 90,
      problems: [
        { letter: "A", solved: true, attempts: 1, pending: 0, time: 30, firstToSolve: true },
        { letter: "B", solved: true, attempts: 1, pending: 0, time: 60, firstToSolve: false },
        { letter: "C", solved: false, attempts: 0, pending: 1, time: null, firstToSolve: false },
      ],
    },
    {
      rank: 2,
      teamId: "beta",
      teamName: "Beta",
      affiliation: "PSUT",
      solved: 1,
      penalty: 40,
      problems: [
        { letter: "A", solved: true, attempts: 1, pending: 0, time: 40, firstToSolve: false },
        { letter: "B", solved: false, attempts: 1, pending: 1, time: null, firstToSolve: false },
        { letter: "C", solved: false, attempts: 0, pending: 1, time: null, firstToSolve: false },
      ],
    },
  ];

  const final: ResolverRowInput[] = [
    {
      rank: 1,
      teamId: "beta",
      teamName: "Beta",
      affiliation: "PSUT",
      solved: 3,
      penalty: 440,
      problems: [
        { letter: "A", solved: true, attempts: 1, pending: 0, time: 40, firstToSolve: false },
        { letter: "B", solved: true, attempts: 2, pending: 0, time: 180, firstToSolve: false },
        { letter: "C", solved: true, attempts: 1, pending: 0, time: 200, firstToSolve: true },
      ],
    },
    {
      rank: 2,
      teamId: "alpha",
      teamName: "Alpha",
      affiliation: "PSUT",
      solved: 2,
      penalty: 90,
      problems: [
        { letter: "A", solved: true, attempts: 1, pending: 0, time: 30, firstToSolve: true },
        { letter: "B", solved: true, attempts: 1, pending: 0, time: 60, firstToSolve: false },
        { letter: "C", solved: false, attempts: 1, pending: 0, time: null, firstToSolve: false },
      ],
    },
  ];

  return { frozen, final };
}

describe("icpc-resolver", () => {
  it("walks bottom-to-top with highlight -> reveal beats and handles rank climbs", () => {
    const { frozen, final } = samplePair();
    let s = createResolverState(frozen);

    assert.equal(s.focusIndex, 1); // Beta is at bottom
    assert.equal(s.pendingRemaining, 3);
    assert.equal(s.rows[1].teamId, "beta");

    // Step 1: Highlight Beta's leftmost pending cell (B)
    s = stepResolver(s, final);
    assert.equal(s.phase, "highlighting");
    assert.equal(s.activeCellLetter, "B");
    assert.deepEqual(s.lastEvent, {
      kind: "highlight",
      teamId: "beta",
      teamName: "Beta",
      letter: "B",
    });

    // Step 2: Reveal Beta's B -> AC! Beta now has 2 solved, penalty 40 + 180 + 20 = 240 (still rank 2 behind Alpha's 2/90)
    s = stepResolver(s, final);
    assert.equal(s.phase, "ready");
    assert.equal(s.lastEvent?.kind, "reveal");
    if (s.lastEvent?.kind === "reveal") {
      assert.equal(s.lastEvent.solved, true);
      assert.equal(s.lastEvent.rankDelta, 0);
    }
    assert.equal(s.rows[1].teamId, "beta");
    assert.equal(s.rows[1].solved, 2);
    assert.equal(s.rows[1].penalty, 240);

    // Step 3: Highlight Beta's C
    s = stepResolver(s, final);
    assert.equal(s.activeCellLetter, "C");

    // Step 4: Reveal Beta's C -> AC + First to Solve! Beta climbs from rank 2 to rank 1!
    // Because Beta climbed, Alpha is now at focusIndex 1 (bottom), so focus stays at 1.
    s = stepResolver(s, final);
    assert.equal(s.lastEvent?.kind, "reveal");
    if (s.lastEvent?.kind === "reveal") {
      assert.equal(s.lastEvent.solved, true);
      assert.equal(s.lastEvent.firstToSolve, true);
      assert.equal(s.lastEvent.oldRank, 2);
      assert.equal(s.lastEvent.newRank, 1);
      assert.equal(s.lastEvent.rankDelta, 1);
    }
    assert.equal(s.rows[0].teamId, "beta");
    assert.equal(s.rows[0].solved, 3);
    assert.equal(s.rows[0].penalty, 440);
    assert.equal(s.focusIndex, 1);
    assert.equal(s.rows[1].teamId, "alpha");

    // Step 5 & 6: Highlight + reveal Alpha's C -> WA
    s = stepResolver(s, final);
    assert.equal(s.activeCellLetter, "C");
    s = stepResolver(s, final);
    assert.equal(s.lastEvent?.kind, "reveal");
    if (s.lastEvent?.kind === "reveal") {
      assert.equal(s.lastEvent.solved, false);
    }
    assert.equal(s.pendingRemaining, 0);

    // Step 7: Finalize Alpha (rank 2), move focus to Beta (index 0)
    s = stepResolver(s, final);
    assert.equal(s.lastEvent?.kind, "finalize_team");
    assert.equal(s.rows[1].finalized, true);
    assert.equal(s.focusIndex, 0);

    // Step 8: Finalize Beta (rank 1) -> done!
    s = stepResolver(s, final);
    assert.equal(s.phase, "done");
    assert.equal(s.rows[0].finalized, true);
    assert.equal(s.lastEvent?.kind, "done");
  });

  it("snaps team totals to exact finalRows when penaltyAdjustmentMin differs from standard 20m", () => {
    const { frozen, final } = samplePair();
    // Simulate a -15m admin penalty adjustment on Beta in finalRows
    const adjustedFinal = final.map((r) => (r.teamId === "beta" ? { ...r, penalty: 425 } : r));
    let s = createResolverState(frozen);
    for (let i = 0; i < 4; i++) s = stepResolver(s, adjustedFinal);
    const beta = s.rows.find((r) => r.teamId === "beta")!;
    assert.equal(beta.penalty, 425);
  });

  it("revealAllResolver jumps directly to finalized final standings", () => {
    const { final } = samplePair();
    const s = revealAllResolver(final);
    assert.equal(s.phase, "done");
    assert.equal(s.pendingRemaining, 0);
    assert.equal(s.rows[0].teamId, "beta");
    assert.equal(s.rows.every((r) => r.finalized), true);
  });

  it("synthesizeFrozenRows hides solves in the freeze window and recomputes ranks", () => {
    const { final } = samplePair();
    // 240-min contest, 60-min freeze -> cutoff is 180m (Beta's B at 180m and C at 200m become pending)
    const synth = synthesizeFrozenRows(final, 240, 60);
    assert.equal(synth[0].teamId, "alpha"); // Alpha leads before freeze
    const beta = synth.find((r) => r.teamId === "beta")!;
    assert.equal(beta.solved, 1);
    assert.equal(beta.penalty, 40);
    assert.equal(beta.problems.find((p) => p.letter === "B")?.pending, 1);
    assert.equal(beta.problems.find((p) => p.letter === "C")?.pending, 1);
  });

  it("medalForRank assigns gold/silver/bronze accurately", () => {
    const cfg = { enabled: true, gold: 1, silver: 2, bronze: 3 };
    assert.equal(medalForRank(1, cfg), "gold");
    assert.equal(medalForRank(2, cfg), "silver");
    assert.equal(medalForRank(3, cfg), "silver");
    assert.equal(medalForRank(4, cfg), "bronze");
    assert.equal(medalForRank(6, cfg), "bronze");
    assert.equal(medalForRank(7, cfg), null);
    assert.equal(medalForRank(1, { ...cfg, enabled: false }), null);
  });

  it("demo dataset resolves cleanly to exact final standings", () => {
    const demo = buildDemoResolverDataset();
    let s = createResolverState(demo.frozenRows);
    assert.ok(s.pendingRemaining > 0);
    let guard = 0;
    while (s.phase !== "done" && guard < 200) {
      s = stepResolver(s, demo.finalRows);
      guard++;
    }
    assert.equal(s.phase, "done");
    assert.deepEqual(
      s.rows.map((r) => ({ id: r.teamId, solved: r.solved, penalty: r.penalty })),
      demo.finalRows.map((r) => ({ id: r.teamId, solved: r.solved, penalty: r.penalty })),
    );
  });
});
