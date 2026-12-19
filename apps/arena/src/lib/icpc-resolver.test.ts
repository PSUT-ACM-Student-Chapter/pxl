import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildCeremonySlides,
  buildDemoResolverDataset,
  createResolverState,
  mapContestScoreboardRows,
  medalForRank,
  revealAllResolver,
  slidesForTeam,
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

  it("mapContestScoreboardRows strictly excludes DOMjudge teams not registered in this contest and disqualified teams", () => {
    const problems = [
      { id: "p1", letter: "A", title: "Alpha", balloonColor: "#EF4444", domjudgeProblemId: "dj-p1" },
    ];
    const teamByDjId = new Map([
      [
        "dj-101",
        {
          id: "team-a",
          name: "Contest Team A",
          affiliation: "PSUT",
          category: "official" as const,
          domjudgeTeamId: "dj-101",
          penaltyAdjustmentMin: 0,
          isDisqualified: false,
          members: ["Alice", "Bob"],
        },
      ],
      [
        "dj-102",
        {
          id: "team-dq",
          name: "Disqualified Team",
          affiliation: "PSUT",
          category: "official" as const,
          domjudgeTeamId: "dj-102",
          penaltyAdjustmentMin: 0,
          isDisqualified: true,
        },
      ],
    ]);

    const boardRows = [
      {
        rank: 1,
        team_id: "dj-other-contest-team",
        score: { num_solved: 5, total_time: 100 },
        problems: [{ problem_id: "dj-p1", num_judged: 1, num_pending: 0, solved: true, time: 5 }],
      },
      {
        rank: 2,
        team_id: "dj-102",
        score: { num_solved: 1, total_time: 20 },
        problems: [{ problem_id: "dj-p1", num_judged: 1, num_pending: 0, solved: true, time: 20 }],
      },
      {
        rank: 3,
        team_id: "dj-101",
        score: { num_solved: 1, total_time: 35 },
        problems: [{ problem_id: "dj-p1", num_judged: 1, num_pending: 0, solved: true, time: 35, first_to_solve: true }],
      },
    ];

    const mapped = mapContestScoreboardRows(boardRows, problems, teamByDjId);
    assert.equal(mapped.length, 1);
    assert.equal(mapped[0].teamId, "team-a");
    assert.equal(mapped[0].rank, 1);
    assert.deepEqual(mapped[0].members, ["Alice", "Bob"]);
  });

  it("buildCeremonySlides builds special prize slides followed by bottom-up individual medal slides", () => {
    const demo = buildDemoResolverDataset();
    const slides = buildCeremonySlides(demo.finalRows, demo.problems, {
      medals: { enabled: true, gold: 1, silver: 1, bronze: 2 },
      showMedalSlides: true,
      showSpecialPrizeSlides: true,
      specialPrizes: [
        {
          id: "fb",
          title: "First Blood",
          subtitle: "First AC",
          kind: "first_blood",
          problemLetter: null,
          teamId: null,
          winnerName: null,
          accent: "rose",
        },
        {
          id: "fts-d",
          title: "First to Solve D",
          subtitle: null,
          kind: "first_to_solve",
          problemLetter: "D",
          teamId: null,
          winnerName: null,
          accent: "sky",
        },
        {
          id: "custom-1",
          title: "Best Freshman Team",
          subtitle: "Top 1st-year squad",
          kind: "custom",
          problemLetter: null,
          teamId: "t7",
          winnerName: null,
          accent: "emerald",
        },
      ],
    });

    // 3 special prizes + 4 medals (ranks 4, 3, 2, 1)
    assert.equal(slides.length, 7);
    assert.equal(slides[0].kind, "special_prize");
    if (slides[0].kind === "special_prize") {
      assert.equal(slides[0].title, "First Blood");
      assert.equal(slides[0].winnerName, "PSUT_SegTree_Enjoyers");
    }
    assert.equal(slides[1].kind, "special_prize");
    if (slides[1].kind === "special_prize") {
      assert.equal(slides[1].winnerName, "Byte_Me_Maybe");
    }
    assert.equal(slides[2].kind, "special_prize");
    if (slides[2].kind === "special_prize") {
      assert.equal(slides[2].winnerName, "Bitmask_Bandits");
    }

    // Medal slides go bottom-up: bronze (#4), bronze (#3), silver (#2), gold (#1 Champion)
    const medalSlides = slides.slice(3);
    assert.deepEqual(
      medalSlides.map((s) => (s.kind === "medal" ? [s.tier, s.rank, s.isChampion] : null)),
      [
        ["bronze", 4, false],
        ["bronze", 3, false],
        ["silver", 2, false],
        ["gold", 1, true],
      ],
    );

    // slidesForTeam matches both special prizes and medals when a team locks during live resolution
    const t1Slides = slidesForTeam(slides, "t1");
    assert.deepEqual(
      t1Slides.map((s) => s.kind),
      ["special_prize", "medal"],
    );
    const t7Slides = slidesForTeam(slides, "t7");
    assert.deepEqual(
      t7Slides.map((s) => s.kind),
      ["special_prize"],
    );
  });

  it("buildCeremonySlides awards first_blood to firstToSolve team on same-minute ties", () => {
    const problems = [{ id: "p1", letter: "A", title: "Warmup", balloonColor: "#EF4444" }];
    const rows: ResolverRowInput[] = [
      {
        rank: 1,
        teamId: "rank1",
        teamName: "Rank One",
        affiliation: "PSUT",
        solved: 2,
        penalty: 10,
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0, time: 1, firstToSolve: false },
        ],
      },
      {
        rank: 2,
        teamId: "rank2",
        teamName: "Faster First Blood",
        affiliation: "PSUT",
        solved: 1,
        penalty: 1,
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0, time: 1, firstToSolve: true },
        ],
      },
    ];

    const slides = buildCeremonySlides(rows, problems, {
      medals: { enabled: false, gold: 0, silver: 0, bronze: 0 },
      showMedalSlides: false,
      showSpecialPrizeSlides: true,
      specialPrizes: [
        {
          id: "fb",
          title: "First Blood",
          subtitle: null,
          kind: "first_blood",
          problemLetter: null,
          teamId: null,
          winnerName: null,
          accent: "rose",
        },
      ],
    });
    assert.equal(slides.length, 1);
    assert.equal(slides[0].kind, "special_prize");
    if (slides[0].kind === "special_prize") {
      assert.equal(slides[0].winnerTeamId, "rank2");
    }
  });

  it("synthesizeFrozenRows leaves standings unchanged when freezeMinutes is 0", () => {
    const { finalRows } = buildDemoResolverDataset();
    const frozen = synthesizeFrozenRows(finalRows, 60, 0);
    const pendingCount = frozen.reduce(
      (sum, row) => sum + row.problems.filter((c) => !c.solved && c.pending > 0).length,
      0,
    );
    assert.equal(pendingCount, 0);
    assert.equal(frozen[0].solved, finalRows[0].solved);
  });

  it("keeps unofficial and guest teams unranked (rank 0) and excludes them from medals, First Blood, and First-to-Solve slides", () => {
    const problems = [{ id: "pA", letter: "A", title: "Alpha", balloonColor: "#ef4444" }];
    const rows: ResolverRowInput[] = [
      {
        rank: 0,
        teamId: "unoff",
        teamName: "Coach Team",
        affiliation: "PSUT",
        category: "unofficial",
        solved: 2,
        penalty: 10,
        problems: [{ letter: "A", solved: true, attempts: 1, pending: 0, time: 2, firstToSolve: false }],
      },
      {
        rank: 0,
        teamId: "guest",
        teamName: "Visiting Uni",
        affiliation: "GuestU",
        category: "guest",
        solved: 1,
        penalty: 5,
        problems: [{ letter: "A", solved: true, attempts: 1, pending: 0, time: 5, firstToSolve: false }],
      },
      {
        rank: 1,
        teamId: "off1",
        teamName: "Official Champs",
        affiliation: "PSUT",
        category: "official",
        solved: 1,
        penalty: 12,
        problems: [{ letter: "A", solved: true, attempts: 1, pending: 0, time: 12, firstToSolve: true }],
      },
    ];

    const state = revealAllResolver(rows);
    assert.deepEqual(
      state.rows.map((r) => ({ id: r.teamId, rank: r.rank })),
      [
        { id: "unoff", rank: 0 },
        { id: "guest", rank: 0 },
        { id: "off1", rank: 1 },
      ],
    );

    const slides = buildCeremonySlides(rows, problems, {
      medals: { enabled: true, gold: 1, silver: 0, bronze: 0 },
      showMedalSlides: true,
      showSpecialPrizeSlides: true,
      specialPrizes: [
        {
          id: "fb",
          title: "First Blood",
          subtitle: null,
          kind: "first_blood",
          problemLetter: null,
          teamId: null,
          winnerName: null,
          accent: "rose",
        },
        {
          id: "fts-a",
          title: "First to Solve A",
          subtitle: null,
          kind: "first_to_solve",
          problemLetter: "A",
          teamId: null,
          winnerName: null,
          accent: "emerald",
        },
      ],
    });

    assert.equal(slides.length, 3);
    assert.equal(slides[0].kind, "special_prize");
    if (slides[0].kind === "special_prize") assert.equal(slides[0].winnerTeamId, "off1");
    assert.equal(slides[1].kind, "special_prize");
    if (slides[1].kind === "special_prize") assert.equal(slides[1].winnerTeamId, "off1");
    assert.equal(slides[2].kind, "medal");
    if (slides[2].kind === "medal") {
      assert.equal(slides[2].teamId, "off1");
      assert.equal(slides[2].rank, 1);
      assert.equal(slides[2].tier, "gold");
    }

    assert.equal(medalForRank(0, { enabled: true, gold: 1, silver: 1, bronze: 1 }), null);
  });

  it("stepResolver keeps rank=0, rankDelta=0, and preserves category on finalize_team for unofficial/guest rows", () => {
    const frozen: ResolverRowInput[] = [
      {
        rank: 1,
        teamId: "off1",
        teamName: "Official One",
        affiliation: "PSUT",
        category: "official",
        solved: 2,
        penalty: 30,
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0, time: 10, firstToSolve: true },
          { letter: "B", solved: true, attempts: 1, pending: 0, time: 20, firstToSolve: true },
        ],
      },
      {
        rank: 2,
        teamId: "off2",
        teamName: "Official Two",
        affiliation: "PSUT",
        category: "official",
        solved: 1,
        penalty: 40,
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0, time: 40, firstToSolve: false },
          { letter: "B", solved: false, attempts: 0, pending: 0, time: null, firstToSolve: false },
        ],
      },
      {
        rank: 0,
        teamId: "g1",
        teamName: "Guest Team",
        affiliation: "GuestU",
        category: "guest",
        solved: 0,
        penalty: 0,
        problems: [
          { letter: "A", solved: false, attempts: 0, pending: 1, time: null, firstToSolve: false },
          { letter: "B", solved: false, attempts: 0, pending: 0, time: null, firstToSolve: false },
        ],
      },
    ];
    const final: ResolverRowInput[] = [
      frozen[0],
      frozen[1],
      {
        ...frozen[2],
        solved: 1,
        penalty: 10,
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0, time: 10, firstToSolve: false },
          { letter: "B", solved: false, attempts: 0, pending: 0, time: null, firstToSolve: false },
        ],
      },
    ];

    let s = createResolverState(frozen);
    s = stepResolver(s, final); // highlight guest pending cell
    assert.equal(s.lastEvent?.kind, "highlight");
    s = stepResolver(s, final); // reveal AC for guest -> climbs above off2, stays rank 0, rankDelta 0
    assert.equal(s.lastEvent?.kind, "reveal");
    if (s.lastEvent?.kind === "reveal") {
      assert.equal(s.lastEvent.newRank, 0);
      assert.equal(s.lastEvent.rankDelta, 0);
    }
    // Official teams keep ranks 1 and 2
    assert.equal(s.rows.find((r) => r.teamId === "off1")?.rank, 1);
    assert.equal(s.rows.find((r) => r.teamId === "off2")?.rank, 2);
    assert.equal(s.rows.find((r) => r.teamId === "g1")?.rank, 0);

    // Step until guest finalizes (at index 1) and verify category is emitted on finalize_team
    let finalizedGuestCategory: string | undefined;
    for (let i = 0; i < 6 && s.phase !== "done"; i++) {
      s = stepResolver(s, final);
      if (s.lastEvent?.kind === "finalize_team" && s.lastEvent.teamId === "g1") {
        finalizedGuestCategory = s.lastEvent.category;
      }
    }
    assert.equal(finalizedGuestCategory, "guest");
  });
});
