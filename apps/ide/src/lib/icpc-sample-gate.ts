import { sameOutput, type CompareOptions, type Language, type RunResult, type Verdict } from "./ide";

export type SampleCaseInput = {
  name: string;
  input: string;
  output: string;
};

export type SampleCaseOutcome = {
  name: string;
  index: number;
  input: string;
  expected: string;
  passed: boolean;
  verdict: Verdict | "error";
  stdout: string;
  stderr: string;
  ms: number | null;
};

export type SampleCheckSummary = {
  status: "passed" | "failed" | "error";
  passedCount: number;
  totalCount: number;
  compileError: string | null;
  errorMessage: string | null;
  cases: SampleCaseOutcome[];
};

/**
 * Deterministic fingerprint for a (problem, language, code, samples) tuple.
 * Used to avoid re-running samples on Submit when the exact same code already passed all samples.
 */
export function computeSampleCheckKey(
  problemId: string,
  language: Language,
  code: string,
  samples: readonly SampleCaseInput[],
): string {
  const sampleSig = samples.map((s) => `${s.name}\x1f${s.input}\x1f${s.output}`).join("\x1e");
  return `${problemId}\x00${language}\x00${code}\x00${sampleSig}`;
}

/**
 * Evaluate a batched IDE RunResult against a problem's sample test cases.
 * Uses judge-style whitespace normalization (`sameOutput`) when comparing stdout.
 */
export function evaluateSampleRunResult(
  samples: readonly SampleCaseInput[],
  runResult: RunResult,
  compareOpts?: CompareOptions,
): SampleCheckSummary {
  if (samples.length === 0) {
    return {
      status: "passed",
      passedCount: 0,
      totalCount: 0,
      compileError: null,
      errorMessage: null,
      cases: [],
    };
  }

  if (!runResult.ok) {
    const compileText = runResult.compile?.trim() || null;
    const isCompileFailure = Boolean(compileText);
    return {
      status: isCompileFailure ? "failed" : "error",
      passedCount: 0,
      totalCount: samples.length,
      compileError: compileText,
      errorMessage: runResult.error || (compileText ? "Compilation failed." : "Could not run samples."),
      cases: samples.map((s, idx) => ({
        name: s.name,
        index: idx,
        input: s.input,
        expected: s.output,
        passed: false,
        verdict: isCompileFailure ? "compile-error" : "error",
        stdout: "",
        stderr: compileText ?? runResult.error ?? "",
        ms: null,
      })),
    };
  }

  const cases: SampleCaseOutcome[] = samples.map((sample, idx) => {
    const run = runResult.runs[idx];
    if (!run) {
      return {
        name: sample.name,
        index: idx,
        input: sample.input,
        expected: sample.output,
        passed: false,
        verdict: "error",
        stdout: "",
        stderr: "Missing runner output for this sample.",
        ms: null,
      };
    }

    let passed = false;
    let verdict: Verdict | "error" = run.verdict;
    if (run.verdict === "accepted") {
      passed = true;
    } else if (run.verdict === "ok" || run.verdict === "wrong-answer") {
      passed = sameOutput(run.stdout, sample.output, compareOpts);
      verdict = passed ? "accepted" : "wrong-answer";
    }

    return {
      name: sample.name,
      index: idx,
      input: sample.input,
      expected: sample.output,
      passed,
      verdict,
      stdout: run.stdout,
      stderr: run.stderr,
      ms: Number.isFinite(run.ms) ? run.ms : null,
    };
  });

  const passedCount = cases.filter((c) => c.passed).length;
  return {
    status: passedCount === samples.length ? "passed" : "failed",
    passedCount,
    totalCount: samples.length,
    compileError: null,
    errorMessage: null,
    cases,
  };
}

export function formatSampleVerdictLabel(verdict: Verdict | "error"): string {
  switch (verdict) {
    case "accepted":
      return "PASS";
    case "wrong-answer":
      return "WA";
    case "time-limit":
      return "TLE";
    case "runtime-error":
      return "RE";
    case "compile-error":
      return "CE";
    case "ok":
      return "OK";
    default:
      return "ERR";
  }
}

/**
 * True when the code compiled and ran cleanly on every sample, and the only reason
 * the sample gate paused is that stdout differed from the sample's expected output
 * (common for problems with multiple valid answers / custom checkers).
 */
export function isOutputMismatchOnly(summary: SampleCheckSummary): boolean {
  if (summary.status !== "failed" || summary.compileError || summary.cases.length === 0) {
    return false;
  }
  const failing = summary.cases.filter((c) => !c.passed);
  return failing.length > 0 && failing.every((c) => c.verdict === "wrong-answer");
}

/** True when at least one sample failed with a stdout mismatch (WA). */
export function hasOutputMismatch(summary: SampleCheckSummary): boolean {
  if (summary.status !== "failed" || summary.compileError) return false;
  return summary.cases.some((c) => !c.passed && c.verdict === "wrong-answer");
}
