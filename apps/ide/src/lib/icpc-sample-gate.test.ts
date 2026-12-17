import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeSampleCheckKey,
  evaluateSampleRunResult,
  formatSampleVerdictLabel,
  hasOutputMismatch,
  isOutputMismatchOnly,
  type SampleCaseInput,
} from "./icpc-sample-gate";

const SAMPLES: SampleCaseInput[] = [
  { name: "1", input: "2 3\n", output: "5\n" },
  { name: "2", input: "10 20\n", output: "30\n" },
];

describe("computeSampleCheckKey", () => {
  it("changes when code, language, problem, or sample content changes", () => {
    const base = computeSampleCheckKey("prob-a", "cpp", "int main(){}", SAMPLES);
    assert.equal(base, computeSampleCheckKey("prob-a", "cpp", "int main(){}", SAMPLES));
    assert.notEqual(base, computeSampleCheckKey("prob-b", "cpp", "int main(){}", SAMPLES));
    assert.notEqual(base, computeSampleCheckKey("prob-a", "python", "int main(){}", SAMPLES));
    assert.notEqual(base, computeSampleCheckKey("prob-a", "cpp", "int main(){return 0;}", SAMPLES));
    assert.notEqual(
      base,
      computeSampleCheckKey("prob-a", "cpp", "int main(){}", [
        { name: "1", input: "2 3\n", output: "6\n" },
        SAMPLES[1],
      ]),
    );
  });
});

describe("evaluateSampleRunResult", () => {
  it("passes vacuously when a problem has no samples", () => {
    const res = evaluateSampleRunResult([], { ok: true, compile: "", runs: [] });
    assert.equal(res.status, "passed");
    assert.equal(res.passedCount, 0);
    assert.equal(res.totalCount, 0);
  });

  it("passes when all samples match (ignoring trailing whitespace)", () => {
    const res = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "5   \r\n\n", stderr: "", exitCode: 0, ms: 12, verdict: "ok", truncated: false },
        { stdout: "30", stderr: "", exitCode: 0, ms: 15, verdict: "accepted", truncated: false },
      ],
    });
    assert.equal(res.status, "passed");
    assert.equal(res.passedCount, 2);
    assert.equal(res.totalCount, 2);
    assert.equal(res.cases[0]?.verdict, "accepted");
    assert.equal(res.cases[1]?.passed, true);
  });

  it("fails when one sample produces wrong answer or runtime error", () => {
    const res = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "5\n", stderr: "", exitCode: 0, ms: 10, verdict: "accepted", truncated: false },
        { stdout: "29\n", stderr: "", exitCode: 0, ms: 11, verdict: "wrong-answer", truncated: false },
      ],
    });
    assert.equal(res.status, "failed");
    assert.equal(res.passedCount, 1);
    assert.equal(res.cases[0]?.passed, true);
    assert.equal(res.cases[1]?.passed, false);
    assert.equal(res.cases[1]?.verdict, "wrong-answer");
  });

  it("marks compile errors as failed with compileError populated", () => {
    const res = evaluateSampleRunResult(SAMPLES, {
      ok: false,
      error: "Compilation failed",
      compile: "main.cpp:4:1: error: expected ';'",
    });
    assert.equal(res.status, "failed");
    assert.equal(res.passedCount, 0);
    assert.match(res.compileError ?? "", /expected ';'/);
    assert.equal(res.cases[0]?.verdict, "compile-error");
  });

  it("marks runner/network outages as error (not compile failure)", () => {
    const res = evaluateSampleRunResult(SAMPLES, {
      ok: false,
      error: "Couldn't reach the runner.",
    });
    assert.equal(res.status, "error");
    assert.equal(res.compileError, null);
    assert.equal(res.cases[0]?.verdict, "error");
  });
});

describe("formatSampleVerdictLabel", () => {
  it("formats verdicts into short uppercase badges", () => {
    assert.equal(formatSampleVerdictLabel("accepted"), "PASS");
    assert.equal(formatSampleVerdictLabel("wrong-answer"), "WA");
    assert.equal(formatSampleVerdictLabel("time-limit"), "TLE");
    assert.equal(formatSampleVerdictLabel("runtime-error"), "RE");
    assert.equal(formatSampleVerdictLabel("compile-error"), "CE");
    assert.equal(formatSampleVerdictLabel("error"), "ERR");
  });
});

describe("isOutputMismatchOnly & hasOutputMismatch", () => {
  it("returns true when all failing cases are wrong-answer (output mismatch)", () => {
    const partialWa = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "5\n", stderr: "", exitCode: 0, ms: 8, verdict: "accepted", truncated: false },
        { stdout: "99\n", stderr: "", exitCode: 0, ms: 9, verdict: "wrong-answer", truncated: false },
      ],
    });
    assert.equal(isOutputMismatchOnly(partialWa), true);
    assert.equal(hasOutputMismatch(partialWa), true);

    const allWa = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "99\n", stderr: "", exitCode: 0, ms: 8, verdict: "wrong-answer", truncated: false },
        { stdout: "0\n", stderr: "", exitCode: 0, ms: 9, verdict: "wrong-answer", truncated: false },
      ],
    });
    assert.equal(isOutputMismatchOnly(allWa), true);
    assert.equal(hasOutputMismatch(allWa), true);
  });

  it("returns false for isOutputMismatchOnly when a sample has RE, TLE, or runner error alongside WA", () => {
    const mixed = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "99\n", stderr: "", exitCode: 0, ms: 8, verdict: "wrong-answer", truncated: false },
        { stdout: "", stderr: "segfault", exitCode: 139, ms: 4, verdict: "runtime-error", truncated: false },
      ],
    });
    assert.equal(isOutputMismatchOnly(mixed), false);
    assert.equal(hasOutputMismatch(mixed), true);

    const missingSecondRun = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "99\n", stderr: "", exitCode: 0, ms: 8, verdict: "wrong-answer", truncated: false },
      ],
    });
    assert.equal(isOutputMismatchOnly(missingSecondRun), false);
    assert.equal(hasOutputMismatch(missingSecondRun), true);
  });

  it("returns false for compile errors, runner errors, passed runs, and empty samples", () => {
    const ce = evaluateSampleRunResult(SAMPLES, { ok: false, error: "CE", compile: "error: bad syntax" });
    assert.equal(isOutputMismatchOnly(ce), false);
    assert.equal(hasOutputMismatch(ce), false);

    const err = evaluateSampleRunResult(SAMPLES, { ok: false, error: "Runner offline" });
    assert.equal(isOutputMismatchOnly(err), false);
    assert.equal(hasOutputMismatch(err), false);

    const pass = evaluateSampleRunResult(SAMPLES, {
      ok: true,
      compile: "",
      runs: [
        { stdout: "5\n", stderr: "", exitCode: 0, ms: 5, verdict: "accepted", truncated: false },
        { stdout: "30\n", stderr: "", exitCode: 0, ms: 5, verdict: "accepted", truncated: false },
      ],
    });
    assert.equal(isOutputMismatchOnly(pass), false);
    assert.equal(hasOutputMismatch(pass), false);

    const empty = evaluateSampleRunResult([], { ok: true, compile: "", runs: [] });
    assert.equal(isOutputMismatchOnly(empty), false);
    assert.equal(hasOutputMismatch(empty), false);
  });
});
