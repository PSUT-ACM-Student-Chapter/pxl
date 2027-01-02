// Pure Phase 3 policy helpers: PDF-invariant verdict memoization key,
// Shadow Mode verdict-diff evaluation, Pre-Contest "Green Light" Readiness Drill,
// and Native Ops anomaly detection (0% AC, JUDGE_ERROR clusters, gray-zone spikes).

import { createHash } from "node:crypto";
import type { DomjudgeOpsAlert, DomjudgePressure } from "./icpc-ops-alerts";

/**
 * Compute a deterministic, statement-PDF-invariant verdict memoization key.
 * Re-uploading a typo-fixed statement PDF preserves `judgeSpecHash` so identical code
 * reuses verified judgements without wasting worker CPU.
 */
export function buildVerdictMemoKey(input: {
  sourceSha256: string;
  language: string;
  judgeSpecHash: string;
  toolchainHash?: string | null;
  filename?: string | null;
}): string {
  const lang = input.language.trim().toLowerCase();
  const normalizedFilename =
    lang === "java" && input.filename ? input.filename.trim() : "";
  const canonical = [
    input.sourceSha256.trim().toLowerCase(),
    lang,
    input.judgeSpecHash.trim().toLowerCase(),
    (input.toolchainHash ?? "").trim().toLowerCase(),
    ...(normalizedFilename ? [normalizedFilename] : []),
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

export type ShadowVerdictPair = {
  submissionId: string;
  problemLetter: string;
  teamName: string;
  nativeVerdict: string;
  domjudgeVerdict: string;
  submittedAtIso: string;
};

export type ShadowVerdictDiffSummary = {
  comparedCount: number;
  matchedCount: number;
  mismatchCount: number;
  pendingComparisonCount: number;
  mismatchRatePct: number;
  parityStatus: "green" | "warn" | "critical" | "idle";
  mismatches: ShadowVerdictPair[];
};

const PENDING_SET = new Set(["PENDING", "QUEUED", "RUNNING", "JUDGING", "AWAITING_REVIEW"]);

/**
 * Compare native worker auto-verdicts against mirrored DOMjudge verdicts in Shadow Mode.
 * Goal before flipping `judge_backend = 'native'`: 0% mismatch across practice contests.
 */
export function computeShadowVerdictDiffs(
  rows: ReadonlyArray<{
    submissionId: string;
    problemLetter: string;
    teamName: string;
    nativeVerdict: string | null;
    domjudgeVerdict: string | null;
    submittedAtIso: string;
  }>,
): ShadowVerdictDiffSummary {
  let comparedCount = 0;
  let matchedCount = 0;
  let pendingComparisonCount = 0;
  const mismatches: ShadowVerdictPair[] = [];

  for (const r of rows) {
    const nat = r.nativeVerdict?.trim().toUpperCase() ?? null;
    const dj = r.domjudgeVerdict?.trim().toUpperCase() ?? null;
    if (!nat || !dj || PENDING_SET.has(nat) || PENDING_SET.has(dj)) {
      pendingComparisonCount += 1;
      continue;
    }
    comparedCount += 1;
    if (nat === dj) {
      matchedCount += 1;
    } else if (mismatches.length < 50) {
      mismatches.push({
        submissionId: r.submissionId,
        problemLetter: r.problemLetter,
        teamName: r.teamName,
        nativeVerdict: nat,
        domjudgeVerdict: dj,
        submittedAtIso: r.submittedAtIso,
      });
    }
  }

  const mismatchCount = comparedCount - matchedCount;
  const mismatchRatePct =
    comparedCount > 0 ? Math.round((mismatchCount / comparedCount) * 1000) / 10 : 0;

  let parityStatus: ShadowVerdictDiffSummary["parityStatus"] = "idle";
  if (comparedCount > 0) {
    parityStatus = mismatchCount === 0 ? "green" : mismatchRatePct <= 2 ? "warn" : "critical";
  }

  return {
    comparedCount,
    matchedCount,
    mismatchCount,
    pendingComparisonCount,
    mismatchRatePct,
    parityStatus,
    mismatches,
  };
}

export type ReadinessCheckStatus = "pass" | "warn" | "fail";

export type ReadinessCheckItem = {
  id: string;
  label: string;
  status: ReadinessCheckStatus;
  detail: string;
};

export type ContestReadinessReport = {
  overall: ReadinessCheckStatus;
  checkedAtIso: string;
  checks: ReadinessCheckItem[];
};

/**
 * Evaluate Pre-Contest "Green Light" Readiness Drill checks across packages, workers,
 * reference tie-breaker pool, model solutions, and shadow parity.
 */
export function evaluateContestReadiness(input: {
  judgeBackend: "domjudge" | "native" | "shadow";
  totalProblems: number;
  indexedProblems: number;
  hasActiveSnapshot: boolean;
  onlineWorkers: number;
  referenceOnlineWorkers: number;
  totalOnlineSlots: number;
  problemsWithModelSolutions: number;
  shadowMismatchCount?: number;
  shadowComparedCount?: number;
  hasBackupConfigured: boolean;
  checkedAtIso: string;
}): ContestReadinessReport {
  const checks: ReadinessCheckItem[] = [];

  // 1. Problem Packages & Merkle Snapshot
  if (input.totalProblems === 0) {
    checks.push({
      id: "packages",
      label: "Problem Packages & Snapshot",
      status: "fail",
      detail: "No problems uploaded yet.",
    });
  } else if (input.indexedProblems < input.totalProblems || !input.hasActiveSnapshot) {
    checks.push({
      id: "packages",
      label: "Problem Packages & Snapshot",
      status: input.judgeBackend === "domjudge" ? "warn" : "fail",
      detail: `${input.indexedProblems}/${input.totalProblems} problem(s) indexed in local package cache. Click "Sync Packages to Judge Cache" before start.`,
    });
  } else {
    checks.push({
      id: "packages",
      label: "Problem Packages & Snapshot",
      status: "pass",
      detail: `All ${input.totalProblems} problem(s) verified and sealed in the active contest snapshot.`,
    });
  }

  // 2. Judge Workers Fleet
  if (input.judgeBackend === "domjudge") {
    checks.push({
      id: "workers",
      label: "Native Judge Workers",
      status: input.onlineWorkers > 0 ? "pass" : "warn",
      detail:
        input.onlineWorkers > 0
          ? `${input.onlineWorkers} native worker(s) (${input.totalOnlineSlots} slots) standing by.`
          : "0 native workers connected (optional while using DOMjudge backend).",
    });
  } else if (input.onlineWorkers <= 0) {
    checks.push({
      id: "workers",
      label: "Native Judge Workers",
      status: "fail",
      detail: "0 online workers connected. Connect at least one pxl-worker before starting the contest.",
    });
  } else if (input.totalOnlineSlots < 2) {
    checks.push({
      id: "workers",
      label: "Native Judge Workers",
      status: "warn",
      detail: `${input.onlineWorkers} worker online with only ${input.totalOnlineSlots} slot. Add a second worker for failover.`,
    });
  } else {
    checks.push({
      id: "workers",
      label: "Native Judge Workers",
      status: "pass",
      detail: `${input.onlineWorkers} worker(s) online with ${input.totalOnlineSlots} total judging slots.`,
    });
  }

  // 3. Reference Tie-Breaker Pool
  if (input.judgeBackend !== "domjudge") {
    if (input.referenceOnlineWorkers > 0) {
      checks.push({
        id: "reference_pool",
        label: "Reference Timing Pool",
        status: "pass",
        detail: `${input.referenceOnlineWorkers} canonical reference worker(s) ready for borderline timing checks.`,
      });
    } else {
      checks.push({
        id: "reference_pool",
        label: "Reference Timing Pool",
        status: "warn",
        detail: "No Reference-pool worker online. Borderline timing runs will fall back to standard Official workers.",
      });
    }
  }

  // 4. Model Solutions Coverage
  if (input.totalProblems > 0) {
    if (input.problemsWithModelSolutions >= input.totalProblems) {
      checks.push({
        id: "model_solutions",
        label: "Model Solutions Coverage",
        status: "pass",
        detail: `All ${input.totalProblems} problem(s) have reference solutions ready for testcase impact previews.`,
      });
    } else if (input.problemsWithModelSolutions > 0) {
      checks.push({
        id: "model_solutions",
        label: "Model Solutions Coverage",
        status: "warn",
        detail: `${input.problemsWithModelSolutions}/${input.totalProblems} problem(s) have model solutions attached.`,
      });
    } else {
      checks.push({
        id: "model_solutions",
        label: "Model Solutions Coverage",
        status: "warn",
        detail: "No model solutions stored yet. Upload model solutions to validate new testcases automatically.",
      });
    }
  }

  // 5. Shadow Parity (when in shadow mode)
  if (input.judgeBackend === "shadow") {
    const compared = input.shadowComparedCount ?? 0;
    const mismatches = input.shadowMismatchCount ?? 0;
    if (compared === 0) {
      checks.push({
        id: "shadow_parity",
        label: "Shadow Verdict Parity",
        status: "warn",
        detail: "No paired Native vs DOMjudge submissions compared yet. Run a test submission to confirm 0% mismatch.",
      });
    } else if (mismatches === 0) {
      checks.push({
        id: "shadow_parity",
        label: "Shadow Verdict Parity",
        status: "pass",
        detail: `100% match across ${compared} paired submission(s) (0 mismatches).`,
      });
    } else {
      checks.push({
        id: "shadow_parity",
        label: "Shadow Verdict Parity",
        status: "fail",
        detail: `${mismatches} verdict mismatch(es) out of ${compared} paired submission(s). Inspect Shadow Diff before switching.`,
      });
    }
  }

  // 6. Backup Readiness
  checks.push({
    id: "backup",
    label: "Backup Export / Failover",
    status: input.hasBackupConfigured ? "pass" : "warn",
    detail: input.hasBackupConfigured
      ? "Backup export channel (DOMjudge / PC²) is available."
      : "No external DOMjudge backup linked; PC² package export remains available on demand.",
  });

  const overall: ReadinessCheckStatus = checks.some((c) => c.status === "fail")
    ? "fail"
    : checks.some((c) => c.status === "warn")
      ? "warn"
      : "pass";

  return { overall, checkedAtIso: input.checkedAtIso, checks };
}

/**
 * Evaluate live Native PXL Judging telemetry into actionable alerts for Judges & Admins
 * (including JUDGE_ERROR clusters and gray-zone timing spikes).
 */
export function evaluateNativeOpsAlerts(input: {
  contestStatus: string;
  onlineWorkers: number;
  totalWorkers: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  judgeErrorCount: number;
  totalJudgedCount: number;
  grayZoneEscalatedCount: number;
}): { pressure: DomjudgePressure; alerts: DomjudgeOpsAlert[] } {
  const alerts: DomjudgeOpsAlert[] = [];
  const isRunning = input.contestStatus === "running";

  if (input.onlineWorkers <= 0) {
    alerts.push({
      code: "no_active_judgehosts",
      severity: isRunning ? "critical" : "warning",
      title: "0 native workers online",
      detail:
        input.totalWorkers > 0
          ? `All ${input.totalWorkers} registered worker(s) are offline or draining. Submissions will wait in PENDING until a worker connects.`
          : "No pxl-worker nodes have connected yet. Mint a join token in Admin Studio → Judge Workers.",
    });
  } else if (input.totalWorkers > 1 && input.onlineWorkers < input.totalWorkers) {
    const offline = input.totalWorkers - input.onlineWorkers;
    alerts.push({
      code: "judgehosts_degraded",
      severity: "warning",
      title: `${offline} of ${input.totalWorkers} workers offline`,
      detail: `${input.onlineWorkers}/${input.totalWorkers} workers are actively judging.`,
    });
  }

  if (isRunning && input.oldestPendingSec >= 60) {
    alerts.push({
      code: "submissions_stuck",
      severity: "critical",
      title: `Submissions waiting ${input.oldestPendingSec}s`,
      detail: `${input.pendingSubmissions} pending submission(s). Check worker pool capacity or quarantined nodes.`,
    });
  } else if (isRunning && input.oldestPendingSec >= 20) {
    alerts.push({
      code: "submissions_stuck",
      severity: "warning",
      title: `Judging latency rising (${input.oldestPendingSec}s)`,
      detail: `${input.pendingSubmissions} pending submission(s) waiting in queue.`,
    });
  }

  if (input.judgeErrorCount >= 2) {
    alerts.push({
      code: "telemetry_degraded",
      severity: "critical",
      title: `${input.judgeErrorCount} JUDGE_ERROR submission(s)`,
      detail: "Multiple submissions hit internal worker errors or unsupported checkers. Review in Judge Console.",
    });
  }

  if (input.totalJudgedCount >= 10 && input.grayZoneEscalatedCount / input.totalJudgedCount > 0.15) {
    const pct = Math.round((input.grayZoneEscalatedCount / input.totalJudgedCount) * 100);
    alerts.push({
      code: "queue_approaching_limit",
      severity: "warning",
      title: `High gray-zone timing spike (${pct}%)`,
      detail: `${input.grayZoneEscalatedCount}/${input.totalJudgedCount} judged runs fell near time limits and required reference verification.`,
    });
  }

  const hasCritical = alerts.some((a) => a.severity === "critical");
  const hasWarning = alerts.some((a) => a.severity === "warning");
  const pressure: DomjudgePressure = hasCritical ? "critical" : hasWarning ? "tight" : "ok";
  return { pressure, alerts };
}
