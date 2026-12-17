import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeProblemSolveStats,
  countProblemClarBroadcasts,
  effectiveProblemSort,
  filterAndSortHubProblems,
  parseProblemLayout,
  parseProblemSort,
  type SortableHubProblem,
} from "./icpc-hub-problems";

describe("computeProblemSolveStats", () => {
  it("counts solved and attempted teams strictly from public/frozen scoreboard cells", () => {
    const problems = [
      { id: "pA", letter: "A" },
      { id: "pB", letter: "B" },
      { id: "pC", letter: "C" },
    ];
    const rows = [
      {
        problems: [
          { letter: "A", solved: true, attempts: 0, pending: 0 },
          // Frozen blind-hour attempt: solved=false, pending=1 -> MUST NOT increment solvedCount
          { letter: "B", solved: false, attempts: 0, pending: 1 },
          { letter: "C", solved: false, attempts: 2, pending: 0 },
        ],
      },
      {
        problems: [
          { letter: "A", solved: true, attempts: 1, pending: 0 },
          { letter: "B", solved: true, attempts: 0, pending: 0 },
          { letter: "C", solved: false, attempts: 0, pending: 0 },
        ],
      },
    ];

    const stats = computeProblemSolveStats(rows, problems);
    assert.deepEqual(stats, {
      pA: { solvedCount: 2, attemptedCount: 2 },
      pB: { solvedCount: 1, attemptedCount: 2 },
      pC: { solvedCount: 0, attemptedCount: 1 },
    });
  });

  it("returns zeroes for problems with no scoreboard rows yet", () => {
    const stats = computeProblemSolveStats([], [{ id: "pA", letter: "A" }]);
    assert.deepEqual(stats, { pA: { solvedCount: 0, attemptedCount: 0 } });
  });
});

describe("effectiveProblemSort", () => {
  it("falls back to letter when solve counts are disabled (e.g. allowScoreboard=false)", () => {
    assert.equal(effectiveProblemSort("solves_desc", false), "letter");
    assert.equal(effectiveProblemSort("solves_asc", false), "letter");
    assert.equal(effectiveProblemSort("unsolved_first", false), "unsolved_first");
    assert.equal(effectiveProblemSort("solves_desc", true), "solves_desc");
  });
});

describe("filterAndSortHubProblems", () => {
  const sample: SortableHubProblem[] = [
    { id: "pA", letter: "A", title: "Alpha", solvedCount: 5 },
    { id: "pB", letter: "B", title: "Beta", solvedCount: 18 },
    { id: "pC", letter: "C", title: "Gamma", solvedCount: 18 },
    { id: "pD", letter: "D", title: "Delta", solvedCount: 0 },
  ];

  it("sorts by solves_desc with deterministic letter tie-breaker", () => {
    const out = filterAndSortHubProblems(sample, {
      verdicts: {},
      filter: "all",
      sort: "solves_desc",
      allowSolveCounts: true,
    });
    assert.deepEqual(
      out.map((p) => p.letter),
      ["B", "C", "A", "D"],
    );
  });

  it("sorts by solves_asc with deterministic letter tie-breaker", () => {
    const out = filterAndSortHubProblems(sample, {
      verdicts: {},
      filter: "all",
      sort: "solves_asc",
      allowSolveCounts: true,
    });
    assert.deepEqual(
      out.map((p) => p.letter),
      ["D", "A", "B", "C"],
    );
  });

  it("ignores solve sort when allowSolveCounts is false", () => {
    const out = filterAndSortHubProblems(sample, {
      verdicts: {},
      filter: "all",
      sort: "solves_desc",
      allowSolveCounts: false,
    });
    assert.deepEqual(
      out.map((p) => p.letter),
      ["A", "B", "C", "D"],
    );
  });

  it("sorts unsolved_first as PENDING -> ATTEMPTED -> untouched -> AC", () => {
    const out = filterAndSortHubProblems(sample, {
      verdicts: { pA: "AC", pB: "ATTEMPTED", pD: "PENDING" },
      filter: "all",
      sort: "unsolved_first",
      allowSolveCounts: true,
    });
    assert.deepEqual(
      out.map((p) => p.letter),
      ["D", "B", "C", "A"],
    );
  });

  it("filters by solved / unsolved / attempted and text query", () => {
    const verdicts = { pA: "AC", pB: "ATTEMPTED", pD: "PENDING" } as const;
    assert.deepEqual(
      filterAndSortHubProblems(sample, { verdicts, filter: "solved", sort: "letter", allowSolveCounts: true }).map(
        (p) => p.letter,
      ),
      ["A"],
    );
    assert.deepEqual(
      filterAndSortHubProblems(sample, { verdicts, filter: "attempted", sort: "letter", allowSolveCounts: true }).map(
        (p) => p.letter,
      ),
      ["B", "D"],
    );
    assert.deepEqual(
      filterAndSortHubProblems(sample, { verdicts, filter: "unsolved", sort: "letter", allowSolveCounts: true }).map(
        (p) => p.letter,
      ),
      ["B", "C", "D"],
    );
    assert.deepEqual(
      filterAndSortHubProblems(sample, {
        verdicts,
        filter: "all",
        sort: "letter",
        allowSolveCounts: true,
        query: "gam",
      }).map((p) => p.letter),
      ["C"],
    );
  });
});

describe("countProblemClarBroadcasts", () => {
  it("counts only judge broadcasts with a problem letter", () => {
    const counts = countProblemClarBroadcasts([
      { fromJudge: true, isBroadcast: true, problemLetter: "c" },
      { fromJudge: true, isBroadcast: true, problemLetter: "C" },
      { fromJudge: true, isBroadcast: false, problemLetter: "C" },
      { fromJudge: false, isBroadcast: true, problemLetter: "C" },
      { fromJudge: true, isBroadcast: true, problemLetter: null },
      { fromJudge: true, isBroadcast: true, problemLetter: "A" },
    ]);
    assert.deepEqual(counts, { C: 2, A: 1 });
  });
});

describe("storage parsers", () => {
  it("defaults safely on unknown values", () => {
    assert.equal(parseProblemLayout("cards"), "cards");
    assert.equal(parseProblemLayout("split"), "split");
    assert.equal(parseProblemLayout("weird"), "vertical");
    assert.equal(parseProblemLayout(null), "vertical");

    assert.equal(parseProblemSort("solves_desc"), "solves_desc");
    assert.equal(parseProblemSort("bogus"), "letter");
  });
});
