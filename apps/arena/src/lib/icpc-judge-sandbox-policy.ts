// Pure policy & cache-key helpers for ICPC Judge Console sandbox execution & background pre-runs.

import type { Language } from "@/lib/ide";

export function mapDomjudgeLanguageToSandbox(lang: string | null | undefined): Language | null {
  if (!lang) return null;
  const l = lang.trim().toLowerCase();
  if (l === "cpp" || l === "c++" || l === "cxx" || l === "cc") return "cpp";
  if (l === "java") return "java";
  if (l === "python3" || l === "python" || l === "py" || l === "py3") return "python";
  return null;
}

/**
 * Verdicts worth automatically pre-running on the first failing testcase for manual-review problems.
 * - Pre-runs WA, RTE, CE, MLE, NO-OUTPUT, PE, etc. so the judge sees stdout/stderr/compiler output immediately.
 * - Skips AC (no failing testcase to diff), TLE (infinite loops waste shared Piston CPU; manual Run still works),
 *   and unfinished verdicts (PENDING/JUDGING/QUEUED/RUNNING).
 */
export function shouldPreRunVerdict(verdict: string | null | undefined): boolean {
  if (!verdict) return false;
  const v = verdict.trim().toUpperCase();
  if (!v) return false;
  if (v === "AC" || v === "TLE" || v === "PENDING" || v === "JUDGING" || v === "QUEUED" || v === "RUNNING") {
    return false;
  }
  return true;
}

export function buildJudgeSandboxCacheKey(params: {
  djContestId: string;
  contestId: string;
  submissionId: string;
  problemId: string;
  statementVersion: number;
  ordinal: number;
}): string {
  return `${params.djContestId}:${params.contestId}:${params.submissionId}:${params.problemId}:v${params.statementVersion}:o${params.ordinal}`;
}

export function pickFirstFailingOrdinal(
  runs: ReadonlyArray<{ ordinal: number; verdict: string }>,
  overallVerdict: string | null | undefined,
  fallbackOrdinal: number | null = 1,
  options?: { skipTle?: boolean },
): number | null {
  const skipTle = Boolean(options?.skipTle);
  const firstFail = runs.find((r) => {
    const v = r.verdict.trim().toUpperCase();
    if (!v || v === "AC" || v === "PENDING" || v === "JUDGING" || v === "QUEUED" || v === "RUNNING") {
      return false;
    }
    if (skipTle && v === "TLE") return false;
    return true;
  });
  if (firstFail) return firstFail.ordinal;
  if ((overallVerdict ?? "").trim().toUpperCase() === "CE") {
    return fallbackOrdinal;
  }
  return null;
}

const IN_PROGRESS_VERDICTS = new Set(["PENDING", "JUDGING", "QUEUED", "RUNNING"]);

/** Returns true only when DOMjudge has finished judging (final verdict + end_time set). */
export function isDomjudgeJudgementFinal(
  judgement: { judgement_type_id?: string | null; end_time?: string | null } | null | undefined,
): boolean {
  if (!judgement?.end_time) return false;
  const v = (judgement.judgement_type_id ?? "").trim().toUpperCase();
  return Boolean(v) && !IN_PROGRESS_VERDICTS.has(v);
}
