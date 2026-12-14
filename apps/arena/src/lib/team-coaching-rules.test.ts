import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeTeamAssignmentState,
  normalizeSafeHttpUrl,
  parseCodeforcesProblemRef,
  validateTeamAssignmentInput,
  validateTeamGoalInput,
  validateTeamNoteInput,
} from "./team-coaching-rules";

describe("team-coaching-rules", () => {
  it("parses Codeforces problem keys and URLs (contest, problemset, gym)", () => {
    assert.deepEqual(parseCodeforcesProblemRef("1950e"), {
      problemKey: "1950-E",
      url: "https://codeforces.com/problemset/problem/1950/E",
      isGym: false,
    });
    assert.deepEqual(parseCodeforcesProblemRef("104128-C2"), {
      problemKey: "104128-C2",
      url: "https://codeforces.com/gym/104128/problem/C2",
      isGym: true,
    });
    assert.deepEqual(
      parseCodeforcesProblemRef("https://codeforces.com/contest/2000/problem/d?locale=en"),
      {
        problemKey: "2000-D",
        url: "https://codeforces.com/problemset/problem/2000/D",
        isGym: false,
      },
    );
    assert.deepEqual(
      parseCodeforcesProblemRef("https://codeforces.com/gym/104128/problem/A"),
      {
        problemKey: "104128-A",
        url: "https://codeforces.com/gym/104128/problem/A",
        isGym: true,
      },
    );
    assert.equal(parseCodeforcesProblemRef("not-a-problem"), null);
    assert.equal(parseCodeforcesProblemRef("javascript:alert(1)"), null);
  });

  it("validates http(s) URLs and rejects unsafe schemes", () => {
    assert.equal(normalizeSafeHttpUrl("https://codeforces.com/gym/104128"), "https://codeforces.com/gym/104128");
    assert.equal(normalizeSafeHttpUrl("javascript:alert(1)"), null);
    assert.equal(normalizeSafeHttpUrl("data:text/html,hi"), null);
    assert.equal(normalizeSafeHttpUrl("  "), null);
  });

  it("validates problem, gym, and link assignments", () => {
    const p = validateTeamAssignmentInput({
      kind: "problem",
      problemOrUrl: "1950E",
      dueDate: "2026-05-01",
    });
    assert.equal(p.ok, true);
    if (p.ok) {
      assert.equal(p.data.title, "CF 1950-E");
      assert.equal(p.data.problemKey, "1950-E");
      assert.ok(p.data.dueAt instanceof Date);
    }

    const bad = validateTeamAssignmentInput({ kind: "problem", problemOrUrl: "hello" });
    assert.equal(bad.ok, false);

    const gym = validateTeamAssignmentInput({
      kind: "gym",
      title: "NERC 2024 Virtual",
      problemOrUrl: "https://codeforces.com/gym/105578",
    });
    assert.equal(gym.ok, true);
    if (gym.ok) {
      assert.equal(gym.data.kind, "gym");
      assert.equal(gym.data.problemKey, null);
    }

    const badUrl = validateTeamAssignmentInput({
      kind: "link",
      title: "Bad link",
      problemOrUrl: "javascript:alert(1)",
    });
    assert.equal(badUrl.ok, false);
  });

  it("validates goals and notes", () => {
    const g = validateTeamGoalInput({ title: "Complete 3 ICPC virtuals", dueDate: "2026-06-01" });
    assert.equal(g.ok, true);
    assert.equal(validateTeamGoalInput({ title: "a" }).ok, false);

    const n1 = validateTeamNoteInput({ body: "Great teamwork on problem D!", visibility: "shared" });
    assert.equal(n1.ok, true);
    if (n1.ok) assert.equal(n1.data.visibility, "shared");

    const n2 = validateTeamNoteInput({ body: "Focus on graph impl speed.", visibility: "coach_only" });
    assert.equal(n2.ok, true);
    if (n2.ok) assert.equal(n2.data.visibility, "coach_only");
  });

  it("computes assignment state from solves, manual doneAt, and dueAt", () => {
    const now = Date.parse("2026-05-10T12:00:00Z");
    assert.equal(
      computeTeamAssignmentState({ doneAt: null, dueAt: new Date("2026-05-01T00:00:00Z"), solvedCount: 1, nowMs: now }),
      "done",
    );
    assert.equal(
      computeTeamAssignmentState({ doneAt: new Date("2026-05-02T00:00:00Z"), dueAt: null, solvedCount: 0, nowMs: now }),
      "done",
    );
    assert.equal(
      computeTeamAssignmentState({ doneAt: null, dueAt: new Date("2026-05-01T00:00:00Z"), solvedCount: 0, nowMs: now }),
      "overdue",
    );
    assert.equal(
      computeTeamAssignmentState({ doneAt: null, dueAt: new Date("2026-05-20T00:00:00Z"), solvedCount: 0, nowMs: now }),
      "open",
    );
  });
});
