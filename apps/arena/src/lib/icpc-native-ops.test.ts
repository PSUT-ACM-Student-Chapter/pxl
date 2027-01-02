import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildVerdictMemoKey,
  computeShadowVerdictDiffs,
  evaluateContestReadiness,
  evaluateNativeOpsAlerts,
} from "./icpc-native-ops";

describe("icpc-native-ops", () => {
  it("computes deterministic PDF-invariant verdict memoization keys", () => {
    const k1 = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "cpp",
      judgeSpecHash: "b".repeat(64),
      toolchainHash: "tc1",
    });
    const k2 = buildVerdictMemoKey({
      sourceSha256: "A".repeat(64),
      language: "CPP",
      judgeSpecHash: "B".repeat(64),
      toolchainHash: "tc1",
    });
    const k3 = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "python",
      judgeSpecHash: "b".repeat(64),
      toolchainHash: "tc1",
    });
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);

    const javaMain = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "java",
      judgeSpecHash: "b".repeat(64),
      filename: "Main.java",
    });
    const javaSolution = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "java",
      judgeSpecHash: "b".repeat(64),
      filename: "Solution.java",
    });
    const cppA = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "cpp",
      judgeSpecHash: "b".repeat(64),
      filename: "a.cpp",
    });
    const cppB = buildVerdictMemoKey({
      sourceSha256: "a".repeat(64),
      language: "cpp",
      judgeSpecHash: "b".repeat(64),
      filename: "b.cpp",
    });
    assert.notEqual(javaMain, javaSolution);
    assert.equal(cppA, cppB);
  });

  it("computes Shadow Mode verdict parity and isolates mismatches", () => {
    const summary = computeShadowVerdictDiffs([
      {
        submissionId: "s1",
        problemLetter: "A",
        teamName: "Alpha",
        nativeVerdict: "AC",
        domjudgeVerdict: "AC",
        submittedAtIso: "2026-01-01T00:00:00Z",
      },
      {
        submissionId: "s2",
        problemLetter: "B",
        teamName: "Beta",
        nativeVerdict: "TLE",
        domjudgeVerdict: "AC",
        submittedAtIso: "2026-01-01T00:01:00Z",
      },
      {
        submissionId: "s3",
        problemLetter: "C",
        teamName: "Gamma",
        nativeVerdict: "PENDING",
        domjudgeVerdict: "AC",
        submittedAtIso: "2026-01-01T00:02:00Z",
      },
    ]);
    assert.equal(summary.comparedCount, 2);
    assert.equal(summary.matchedCount, 1);
    assert.equal(summary.mismatchCount, 1);
    assert.equal(summary.pendingComparisonCount, 1);
    assert.equal(summary.parityStatus, "critical");
    assert.equal(summary.mismatches[0]?.submissionId, "s2");
  });

  it("evaluates Pre-Contest Green Light Readiness accurately", () => {
    const green = evaluateContestReadiness({
      judgeBackend: "native",
      totalProblems: 8,
      indexedProblems: 8,
      hasActiveSnapshot: true,
      onlineWorkers: 3,
      referenceOnlineWorkers: 1,
      totalOnlineSlots: 12,
      problemsWithModelSolutions: 8,
      hasBackupConfigured: true,
      checkedAtIso: "2026-01-01T00:00:00Z",
    });
    assert.equal(green.overall, "pass");

    const blocked = evaluateContestReadiness({
      judgeBackend: "shadow",
      totalProblems: 5,
      indexedProblems: 3,
      hasActiveSnapshot: false,
      onlineWorkers: 0,
      referenceOnlineWorkers: 0,
      totalOnlineSlots: 0,
      problemsWithModelSolutions: 0,
      shadowComparedCount: 10,
      shadowMismatchCount: 2,
      hasBackupConfigured: false,
      checkedAtIso: "2026-01-01T00:00:00Z",
    });
    assert.equal(blocked.overall, "fail");
    assert.ok(blocked.checks.some((c) => c.id === "workers" && c.status === "fail"));
    assert.ok(blocked.checks.some((c) => c.id === "shadow_parity" && c.status === "fail"));
  });

  it("detects JUDGE_ERROR clusters and gray-zone timing spikes in Native Ops alerts", () => {
    const res = evaluateNativeOpsAlerts({
      contestStatus: "running",
      onlineWorkers: 2,
      totalWorkers: 2,
      pendingSubmissions: 1,
      oldestPendingSec: 5,
      judgeErrorCount: 3,
      totalJudgedCount: 20,
      grayZoneEscalatedCount: 5,
    });
    assert.equal(res.pressure, "critical");
    assert.ok(res.alerts.some((a) => a.title.includes("JUDGE_ERROR")));
    assert.ok(res.alerts.some((a) => a.title.includes("gray-zone")));
  });
});
