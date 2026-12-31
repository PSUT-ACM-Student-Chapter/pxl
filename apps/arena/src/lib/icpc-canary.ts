export type CanaryStepStatus = "pass" | "warn" | "fail";

export type CanaryStep = {
  id: string;
  label: string;
  status: CanaryStepStatus;
  latencyMs: number;
  detail: string;
};

export type RosterReadinessInput = {
  problemsTotal: number;
  problemsLinked: number;
  problemsWithStatement: number;
  teamsTotal: number;
  teamsLinked: number;
  teamsSeated: number;
  /** False on pure Native PXL contests where DOMjudge sync is optional. Defaults to true. */
  requireDomjudgeSync?: boolean;
};

export function evaluateRosterReadiness(input: RosterReadinessInput): {
  status: CanaryStepStatus;
  detail: string;
} {
  const requireDj = input.requireDomjudgeSync !== false;
  const notes: string[] = [];
  if (input.problemsTotal === 0) notes.push("no problems added");
  else if (requireDj && input.problemsLinked < input.problemsTotal) {
    notes.push(`${input.problemsTotal - input.problemsLinked} problem(s) not synced to DOMjudge`);
  }
  if (input.problemsTotal > 0 && input.problemsWithStatement < input.problemsTotal) {
    notes.push(`${input.problemsTotal - input.problemsWithStatement} missing statement/PDF`);
  }
  if (input.teamsTotal === 0) notes.push("no teams registered");
  else if (requireDj && input.teamsLinked < input.teamsTotal) {
    notes.push(`${input.teamsTotal - input.teamsLinked} team(s) not synced to DOMjudge`);
  }
  if (input.teamsTotal > 0 && input.teamsSeated < input.teamsTotal) {
    notes.push(`${input.teamsTotal - input.teamsSeated} team(s) missing lab/seat`);
  }

  const base = requireDj
    ? `${input.problemsTotal} problem(s) (${input.problemsLinked} synced), ${input.teamsTotal} team(s) (${input.teamsLinked} synced, ${input.teamsSeated} seated).`
    : `${input.problemsTotal} problem(s), ${input.teamsTotal} team(s) (${input.teamsSeated} seated).`;
  if (notes.length === 0) {
    return { status: "pass", detail: base };
  }
  return { status: "warn", detail: `${base} Attention: ${notes.join("; ")}.` };
}

export function evaluateDomjudgeLanguages(
  languages: ReadonlyArray<{ id: string; name?: string; allow_submit?: boolean }>,
): { status: CanaryStepStatus; detail: string } {
  const enabled = languages.filter((l) => l.allow_submit !== false);
  const ids = new Set(enabled.map((l) => l.id.toLowerCase()));
  const hasCpp = ids.has("cpp") || ids.has("c++") || ids.has("g++");
  const hasJava = ids.has("java");
  const hasPython = ids.has("python3") || ids.has("py3") || ids.has("python");
  const missing: string[] = [];
  if (!hasCpp) missing.push("cpp");
  if (!hasJava) missing.push("java");
  if (!hasPython) missing.push("python3");
  if (enabled.length === 0) {
    return { status: "fail", detail: "No submittable languages enabled in DOMjudge." };
  }
  if (missing.length > 0) {
    return {
      status: "warn",
      detail: `${enabled.length} language(s) enabled — missing recommended: ${missing.join(", ")}.`,
    };
  }
  return {
    status: "pass",
    detail: `${enabled.length} language(s) enabled (C++, Java, Python 3 ready).`,
  };
}

export function evaluateIntegrationSubmission(input: {
  usedModelSolution: boolean;
  probeLanguage?: "cpp" | "java" | "python";
  problemLetter: string;
  submissionId: string;
  verdict: string | null;
  maxRunTimeMs: number | null;
}): { status: CanaryStepStatus; detail: string } {
  const { usedModelSolution, probeLanguage = "cpp", problemLetter, submissionId, verdict, maxRunTimeMs } = input;
  const rt = maxRunTimeMs !== null ? ` · ${maxRunTimeMs}ms` : "";
  const langLabel = probeLanguage === "python" ? "Python" : probeLanguage === "java" ? "Java" : "C++";
  const label = usedModelSolution
    ? `model AC solution on Prob ${problemLetter}`
    : `${langLabel} probe on Prob ${problemLetter}`;

  if (!verdict || verdict === "PENDING") {
    return {
      status: "fail",
      detail: `Submission #${submissionId} (${label}) timed out waiting for a judgehost verdict.`,
    };
  }
  if (verdict === "CE") {
    return {
      status: "fail",
      detail: `Submission #${submissionId} (${label}) returned Compile Error (CE) — check judgehost compilers.`,
    };
  }
  if (usedModelSolution && verdict !== "AC") {
    return {
      status: "fail",
      detail: `Submission #${submissionId} (${label}) returned ${verdict}${rt} instead of AC.`,
    };
  }
  return {
    status: "pass",
    detail: `Submission #${submissionId} (${label}) judged → ${verdict}${rt} (hidden jury team; scoreboard untouched).`,
  };
}

export function evaluateContestSafeguards(input: {
  contestStatus: string;
  startsAtMs: number;
  endsAtMs: number;
  prodDeployPaused: boolean;
  ideOriginsConfigured: boolean;
}): { status: CanaryStepStatus; detail: string } {
  const issues: string[] = [];
  if (!Number.isFinite(input.startsAtMs) || !Number.isFinite(input.endsAtMs) || input.endsAtMs <= input.startsAtMs) {
    return { status: "fail", detail: "Contest end time is not after start time." };
  }
  const activeOrUpcoming = input.contestStatus === "running" || input.contestStatus === "scheduled";
  if (activeOrUpcoming && !input.prodDeployPaused) {
    issues.push("prod auto-deploys are ACTIVE (pause before contest)");
  }
  if (!input.ideOriginsConfigured) {
    issues.push("PUBLIC_IDE_ORIGINS not explicitly set");
  }
  if (issues.length === 0) {
    return {
      status: "pass",
      detail: input.prodDeployPaused
        ? "Schedule valid · prod auto-deploys PAUSED · IDE CORS configured."
        : "Schedule valid · IDE CORS configured.",
    };
  }
  return { status: "warn", detail: `Schedule valid — ${issues.join("; ")}.` };
}
