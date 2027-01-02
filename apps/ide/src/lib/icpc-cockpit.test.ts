import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildIcpcStatementUrl,
  clearCachedIcpcState,
  extractIcpcProblemLetterFromFolder,
  fetchIcpcClarifications,
  fetchIcpcScoreboard,
  fetchIcpcState,
  formatCountdownMs,
  groupIcpcClarifications,
  icpcStateCacheKey,
  icpcStatementCacheKey,
  loadCachedIcpcState,
  loadCachedIcpcStatement,
  MAX_CACHED_STATEMENTS,
  parseIcpcHash,
  problemVerdictMap,
  saveCachedIcpcState,
  saveCachedIcpcStatement,
  sortIdeProblems,
  type IcpcContestState,
} from "./icpc-cockpit";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(idx: number) {
      return Array.from(map.keys())[idx] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

describe("parseIcpcHash", () => {
  it("extracts icpc slug, token, and sanitized optional icpc-problem from combined Arena hash", () => {
    const parsed = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&arena-auth=xyz");
    assert.deepEqual(parsed, { slug: "psut-2026", token: "abc.def" });
    const withProb = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&icpc-problem=c");
    assert.deepEqual(withProb, { slug: "psut-2026", token: "abc.def", initialProblemLetter: "C" });
    const sanitized = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&icpc-problem=../ab123456789!");
    assert.deepEqual(sanitized, { slug: "psut-2026", token: "abc.def", initialProblemLetter: "AB123456" });
    const emptyProb = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&icpc-problem=!!!");
    assert.deepEqual(emptyProb, { slug: "psut-2026", token: "abc.def" });
    assert.equal(parseIcpcHash("#arena-auth=xyz"), null);
    assert.equal(parseIcpcHash("#share=something"), null);
  });
});

describe("extractIcpcProblemLetterFromFolder", () => {
  it("extracts problem letter from both <cleanRoot>/<letter> and legacy icpc/<slug>/<letter> virtual folders", async () => {
    const { icpcProblemFolderPath } = await import("./icpc-drafts");
    // Modern Compiler.tsx folder format produced by icpcProblemFolderPath
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", icpcProblemFolderPath("psut-2026", "A")), "A");
    assert.equal(extractIcpcProblemLetterFromFolder("Winter 2026!", icpcProblemFolderPath("Winter 2026!", "c")), "C");
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "psut-2026/B/helpers"), "B");
    // Legacy icpc/<slug>/<letter> format
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "icpc/psut-2026/B"), "B");
    assert.equal(extractIcpcProblemLetterFromFolder("PSUT-2026", "/ICPC/PSUT-2026/a/helpers/"), "A");
    // Non-matching / invalid
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "icpc/other-contest/B"), null);
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "other-contest/B"), null);
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "icpc/psut-2026/"), null);
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", "psut-2026/"), null);
    assert.equal(extractIcpcProblemLetterFromFolder("psut-2026", null), null);
  });
});

describe("problemVerdictMap", () => {
  it("prioritizes AC over PENDING and ATTEMPTED", () => {
    const map = problemVerdictMap([
      { problemId: "pA", verdict: "WA" },
      { problemId: "pA", verdict: "AC" },
      { problemId: "pB", verdict: "WA" },
      { problemId: "pB", verdict: "PENDING" },
      { problemId: "pC", verdict: "TLE" },
    ]);
    assert.equal(map.get("pA"), "AC");
    assert.equal(map.get("pB"), "PENDING");
    assert.equal(map.get("pC"), "ATTEMPTED");
  });
});

describe("formatCountdownMs", () => {
  it("formats HH:MM:SS and clamps negatives to 00:00:00", () => {
    assert.equal(formatCountdownMs(5 * 3600_000 + 4 * 60_000 + 9_000), "05:04:09");
    assert.equal(formatCountdownMs(-1000), "00:00:00");
  });
});

describe("groupIcpcClarifications", () => {
  it("pairs a question with its judge reply into 1 thread and keeps broadcasts standalone", () => {
    const threads = groupIcpcClarifications([
      {
        id: "q1",
        fromJudge: false,
        isBroadcast: false,
        problemLetter: "B",
        text: "Can input be empty?",
        time: "2026-05-01T10:01:00Z",
        contestTime: "0:01:00",
        replyToId: null,
      },
      {
        id: "r1",
        fromJudge: true,
        isBroadcast: false,
        problemLetter: "B",
        text: "No, N >= 1.",
        time: "2026-05-01T10:02:00Z",
        contestTime: "0:02:00",
        replyToId: "q1",
      },
      {
        id: "b1",
        fromJudge: true,
        isBroadcast: true,
        problemLetter: null,
        text: "10 minutes left!",
        time: "2026-05-01T10:10:00Z",
        contestTime: "0:10:00",
        replyToId: null,
      },
    ]);
    assert.equal(threads.length, 2);
    assert.equal(threads[0].kind, "broadcast");
    assert.equal(threads[1].kind, "question");
    assert.equal(threads[1].replies.length, 1);
    assert.equal(threads[1].replies[0].text, "No, N >= 1.");
  });
});

describe("sortIdeProblems", () => {
  it("sorts by solvedCount descending with letter tie-breaker and respects allowSolveCounts", () => {
    const list = [
      { id: "1", letter: "A", solvedCount: 4 },
      { id: "2", letter: "B", solvedCount: 15 },
      { id: "3", letter: "C", solvedCount: 15 },
      { id: "4", letter: "D", solvedCount: 0 },
    ];
    assert.deepEqual(
      sortIdeProblems(list, "solves_desc", true).map((p) => p.letter),
      ["B", "C", "A", "D"],
    );
    assert.deepEqual(
      sortIdeProblems(list, "solves_desc", false).map((p) => p.letter),
      ["A", "B", "C", "D"],
    );
  });
});

describe("ICPC local caches and versioned statement URLs", () => {
  it("includes ?v=<statementVersion> on both PDF and JSON statement URLs", () => {
    assert.equal(
      buildIcpcStatementUrl("https://arena.example", "psut-2026", "prob-a", 3, "pdf"),
      "https://arena.example/api/icpc/psut-2026/problems/prob-a/statement?v=3",
    );
    assert.equal(
      buildIcpcStatementUrl("https://arena.example", "psut-2026", "prob-a", 3, "json"),
      "https://arena.example/api/icpc/psut-2026/problems/prob-a/statement?format=json&v=3",
    );
  });

  it("caches and loads non-degraded /state snapshots in sessionStorage", () => {
    const store = createMemoryStorage();
    const state: IcpcContestState = {
      ok: true,
      serverNowMs: 1_700_000_000_000,
      contest: {
        id: "c1",
        slug: "psut-2026",
        shortCode: "PSUT",
        title: "PSUT 2026",
        status: "running",
        isFrozen: false,
        idePolicy: "open_ide",
        startsAt: "2026-05-01T10:00:00Z",
        endsAt: "2026-05-01T15:00:00Z",
      },
      actor: { teamId: "t1", teamName: "Team 1", lab: null, seat: null, isStaff: false },
      problems: [],
      submissions: [],
    };
    assert.equal(icpcStateCacheKey("PSUT-2026"), "pxl:icpc:state:psut-2026");
    assert.notEqual(icpcStateCacheKey("psut-2026", "tok-team-a"), icpcStateCacheKey("psut-2026", "tok-team-b"));
    assert.equal(saveCachedIcpcState("psut-2026", state, store, "tok-team-a"), true);
    assert.deepEqual(loadCachedIcpcState("psut-2026", store, "tok-team-a"), state);
    assert.equal(loadCachedIcpcState("psut-2026", store, "tok-team-b"), null);
    assert.equal(saveCachedIcpcState("psut-2026", { ...state, degraded: true }, store, "tok-team-a"), false);
    clearCachedIcpcState("psut-2026", store, "tok-team-a");
    assert.equal(loadCachedIcpcState("psut-2026", store, "tok-team-a"), null);
  });

  it("bounds localStorage statement cache and evicts older versions of the same problem", () => {
    const store = createMemoryStorage();
    assert.equal(icpcStatementCacheKey("psut-2026", "pA", 2), "pxl:icpc:stmt:psut-2026:pA:v2");

    saveCachedIcpcStatement("psut-2026", "pA", 1, { format: "latex", legend: "old" }, 100, store);
    saveCachedIcpcStatement("psut-2026", "pA", 2, { format: "latex", legend: "new" }, 200, store);
    assert.equal(loadCachedIcpcStatement("psut-2026", "pA", 1, store), null);
    assert.deepEqual(loadCachedIcpcStatement("psut-2026", "pA", 2, store), { format: "latex", legend: "new" });

    for (let i = 0; i < MAX_CACHED_STATEMENTS + 5; i++) {
      saveCachedIcpcStatement("psut-2026", `p${i}`, 1, { format: "latex", legend: `body ${i}` }, 1000 + i, store);
    }
    assert.ok(store.length <= MAX_CACHED_STATEMENTS);
    assert.equal(loadCachedIcpcStatement("psut-2026", "p0", 1, store), null);
    assert.deepEqual(loadCachedIcpcStatement("psut-2026", `p${MAX_CACHED_STATEMENTS + 4}`, 1, store), {
      format: "latex",
      legend: `body ${MAX_CACHED_STATEMENTS + 4}`,
    });
  });

  it("handles HTTP 304 Not Modified with ETag and X-Server-Now-Ms without parsing JSON", async () => {
    const origFetch = globalThis.fetch;
    let lastIfNoneMatch: string | null = null;
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      lastIfNoneMatch = headers.get("If-None-Match");
      return new Response(null, {
        status: 304,
        headers: {
          ETag: 'W/"abc-2"',
          "X-Server-Now-Ms": "1760000123456",
        },
      });
    }) as typeof fetch;
    try {
      const creds = { slug: "psut-2026", token: "tok" };
      const st = await fetchIcpcState("https://arena.example", creds, 'W/"abc-1"');
      assert.equal(lastIfNoneMatch, 'W/"abc-1"');
      assert.deepEqual(st, {
        ok: true,
        notModified: true,
        etag: 'W/"abc-2"',
        serverNowMs: 1760000123456,
      });

      const sb = await fetchIcpcScoreboard("https://arena.example", creds, 'W/"sb-1"');
      assert.deepEqual(sb, {
        ok: true,
        notModified: true,
        etag: 'W/"abc-2"',
        serverNowMs: 1760000123456,
      });

      const cl = await fetchIcpcClarifications("https://arena.example", creds, 'W/"cl-1"');
      assert.deepEqual(cl, {
        ok: true,
        notModified: true,
        etag: 'W/"abc-2"',
        serverNowMs: 1760000123456,
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
