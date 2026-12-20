import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildJudgeSandboxCacheKey,
  isDomjudgeJudgementFinal,
  mapDomjudgeLanguageToSandbox,
  pickFirstFailingOrdinal,
  shouldPreRunVerdict,
} from "./icpc-judge-sandbox-policy";

describe("icpc-judge-sandbox-policy", () => {
  it("maps DOMjudge language IDs to sandbox languages", () => {
    assert.equal(mapDomjudgeLanguageToSandbox("cpp"), "cpp");
    assert.equal(mapDomjudgeLanguageToSandbox("C++"), "cpp");
    assert.equal(mapDomjudgeLanguageToSandbox("java"), "java");
    assert.equal(mapDomjudgeLanguageToSandbox("python3"), "python");
    assert.equal(mapDomjudgeLanguageToSandbox("py"), "python");
    assert.equal(mapDomjudgeLanguageToSandbox("rust"), null);
    assert.equal(mapDomjudgeLanguageToSandbox(null), null);
  });

  it("pre-runs failing non-TLE verdicts and skips AC, TLE, and pending verdicts", () => {
    assert.equal(shouldPreRunVerdict("WA"), true);
    assert.equal(shouldPreRunVerdict("RTE"), true);
    assert.equal(shouldPreRunVerdict("CE"), true);
    assert.equal(shouldPreRunVerdict("MLE"), true);
    assert.equal(shouldPreRunVerdict("NO-OUTPUT"), true);

    assert.equal(shouldPreRunVerdict("AC"), false);
    assert.equal(shouldPreRunVerdict("TLE"), false);
    assert.equal(shouldPreRunVerdict("PENDING"), false);
    assert.equal(shouldPreRunVerdict("JUDGING"), false);
    assert.equal(shouldPreRunVerdict(""), false);
    assert.equal(shouldPreRunVerdict(null), false);
  });

  it("picks the first failing testcase ordinal, skips JUDGING/optional TLE, or falls back to testcase 1 on CE", () => {
    assert.equal(
      pickFirstFailingOrdinal(
        [
          { ordinal: 1, verdict: " AC " },
          { ordinal: 2, verdict: "JUDGING" },
          { ordinal: 3, verdict: " WA " },
          { ordinal: 4, verdict: "WA" },
        ],
        "WA",
      ),
      3,
    );
    assert.equal(
      pickFirstFailingOrdinal(
        [
          { ordinal: 1, verdict: "TLE" },
          { ordinal: 2, verdict: "WA" },
        ],
        "WA",
        1,
        { skipTle: true },
      ),
      2,
    );
    assert.equal(pickFirstFailingOrdinal([], "CE", 1), 1);
    assert.equal(pickFirstFailingOrdinal([{ ordinal: 1, verdict: "AC" }], "AC", 1), null);
  });

  it("requires both final verdict and end_time in isDomjudgeJudgementFinal", () => {
    assert.equal(isDomjudgeJudgementFinal({ judgement_type_id: "WA", end_time: "2026-12-20T12:00:00Z" }), true);
    assert.equal(isDomjudgeJudgementFinal({ judgement_type_id: "WA", end_time: null }), false);
    assert.equal(isDomjudgeJudgementFinal({ judgement_type_id: "QUEUED", end_time: "2026-12-20T12:00:00Z" }), false);
    assert.equal(isDomjudgeJudgementFinal({ judgement_type_id: "RUNNING", end_time: "2026-12-20T12:00:00Z" }), false);
    assert.equal(isDomjudgeJudgementFinal(null), false);
  });

  it("builds deterministic sandbox cache keys", () => {
    assert.equal(
      buildJudgeSandboxCacheKey({
        djContestId: "dj1",
        contestId: "c1",
        submissionId: "s99",
        problemId: "p1",
        statementVersion: 3,
        ordinal: 4,
      }),
      "dj1:c1:s99:p1:v3:o4",
    );
  });
});
