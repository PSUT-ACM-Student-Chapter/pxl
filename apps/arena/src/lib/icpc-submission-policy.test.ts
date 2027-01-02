import assert from "node:assert/strict";
import test from "node:test";
import {
  canViewerOpenOwnSubmissionDetails,
  decodeCompileOutput,
  normalizeDomjudgeMemoryKb,
  resolveSubmissionDetailAccess,
  shapeSubmissionDetailForScope,
  type RawSubmissionDetailInput,
} from "./icpc-submission-policy";

function makeRaw(overrides?: Partial<RawSubmissionDetailInput>): RawSubmissionDetailInput {
  return {
    submissionId: "42",
    contestSlug: "psut-icpc-2026",
    contestTitle: "PSUT ICPC 2026",
    judgingMode: "auto",
    problem: {
      id: "prob-1",
      letter: "A",
      title: "Two Sum",
      timeLimitMs: 2000,
      memoryLimitMb: 256,
    },
    team: {
      id: "team-1",
      name: "Team Alpha",
      lab: "Lab 1",
      seat: "PC-05",
    },
    language: "cpp",
    contestTime: "0:14:22",
    submittedAt: "2026-12-12T10:14:22.000Z",
    autoVerdict: "WA",
    maxRunTimeMs: 48,
    maxMemoryKb: 16384,
    compileOutput: "warning: unused variable",
    files: [{ id: "f1", filename: "main.cpp", source: "int main() { return 0; }" }],
    runs: [
      { id: "r1", ordinal: 1, verdict: "AC", runTimeMs: 12, memoryKb: 4096 },
      { id: "r2", ordinal: 2, verdict: "WA", runTimeMs: 48, memoryKb: 16384 },
    ],
    packageTestcases: [
      {
        ordinal: 1,
        group: "sample",
        name: "sample1",
        input: "2 3\n",
        expectedOutput: "5\n",
        inputBytes: 4,
        outputBytes: 2,
        inputTruncated: false,
        outputTruncated: false,
      },
      {
        ordinal: 2,
        group: "secret",
        name: "secret_edge_case",
        input: "999999999 999999999\n",
        expectedOutput: "1999999998\n",
        inputBytes: 20,
        outputBytes: 11,
        inputTruncated: false,
        outputTruncated: false,
      },
    ],
    manualReview: null,
    ...overrides,
  };
}

test("resolveSubmissionDetailAccess: staff always allowed even when contest & policy disabled", () => {
  const res = resolveSubmissionDetailAccess({
    isStaff: true,
    isOwner: false,
    policyFeatureVisible: false,
    contestShowSubmissionDetails: false,
  });
  assert.deepEqual(res, { allowed: true, scope: "staff" });
});

test("resolveSubmissionDetailAccess: submitter requires ownership + contest toggle + policy feature", () => {
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: false,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: true,
    }),
    { allowed: false, reason: "not_owner" },
  );

  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: true,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: false,
    }),
    { allowed: false, reason: "contest_disabled" },
  );

  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: true,
      policyFeatureVisible: false,
      contestShowSubmissionDetails: true,
    }),
    { allowed: false, reason: "policy_disabled" },
  );

  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: true,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: true,
    }),
    { allowed: true, scope: "submitter" },
  );
});

test("canViewerOpenOwnSubmissionDetails reflects staff & dual policy+contest gate", () => {
  assert.equal(
    canViewerOpenOwnSubmissionDetails({
      isStaff: true,
      hasTeam: false,
      policyFeatureVisible: false,
      contestShowSubmissionDetails: false,
    }),
    true,
  );
  assert.equal(
    canViewerOpenOwnSubmissionDetails({
      isStaff: false,
      hasTeam: true,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: true,
    }),
    true,
  );
  assert.equal(
    canViewerOpenOwnSubmissionDetails({
      isStaff: false,
      hasTeam: true,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: false,
    }),
    false,
  );
});

test("shapeSubmissionDetailForScope: submitter NEVER receives secret testcase I/O", () => {
  const shaped = shapeSubmissionDetailForScope(makeRaw(), "submitter");
  assert.equal(shaped.scope, "submitter");
  assert.equal(shaped.canSeeSecretTestcases, false);
  assert.equal(shaped.canReview, false);
  assert.equal(shaped.canRunSandbox, false);
  assert.equal(shaped.testcases.length, 1);
  assert.equal(shaped.testcases[0].group, "sample");
  assert.equal(shaped.testcases[0].ordinal, 1);
  assert.equal(shaped.runs.length, 2);
  assert.equal(shaped.runs[0].isSample, true);
  assert.equal(shaped.runs[1].isSample, false);
  assert.equal(shaped.firstFailingOrdinal, 2);
  assert.equal(shaped.passedCount, 1);
  assert.equal(shaped.maxRunTimeMs, 48);
  assert.equal(shaped.maxMemoryKb, 16384);
  assert.equal(shaped.team.lab, null);
  assert.equal(shaped.team.seat, null);
});

test("shapeSubmissionDetailForScope: staff receives full secret testcases & review flags", () => {
  const shaped = shapeSubmissionDetailForScope(makeRaw(), "staff");
  assert.equal(shaped.scope, "staff");
  assert.equal(shaped.canSeeSecretTestcases, true);
  assert.equal(shaped.canReview, true);
  assert.equal(shaped.canRunSandbox, true);
  assert.equal(shaped.testcases.length, 2);
  assert.equal(shaped.testcases[1].group, "secret");
  assert.equal(shaped.team.lab, "Lab 1");
  assert.equal(shaped.team.seat, "PC-05");
});

test("shapeSubmissionDetailForScope: hybrid PENDING & AWAITING_REVIEW redact runs & compileOutput for submitter", () => {
  const pendingRaw = makeRaw({ judgingMode: "auto_manual", autoVerdict: "PENDING", manualReview: null });
  const pendingSub = shapeSubmissionDetailForScope(pendingRaw, "submitter");
  assert.equal(pendingSub.verdict, "PENDING");
  assert.equal(pendingSub.runs.length, 0);
  assert.equal(pendingSub.maxRunTimeMs, null);
  assert.equal(pendingSub.maxMemoryKb, null);
  assert.equal(pendingSub.compileOutput, null);
  assert.equal(pendingSub.firstFailingOrdinal, null);

  const raw = makeRaw({ judgingMode: "auto_manual", manualReview: null });
  const sub = shapeSubmissionDetailForScope(raw, "submitter");
  assert.equal(sub.verdict, "AWAITING_REVIEW");
  assert.equal(sub.autoVerdict, null);
  assert.equal(sub.runs.length, 0);
  assert.equal(sub.maxRunTimeMs, null);
  assert.equal(sub.maxMemoryKb, null);
  assert.equal(sub.compileOutput, null);
  assert.equal(sub.firstFailingOrdinal, null);

  // Staff without icpc.judge (e.g. icpc.manage only) sees secret testcases but cannot review/run sandbox.
  const managerOnly = shapeSubmissionDetailForScope(raw, "staff", { canJudge: false });
  assert.equal(managerOnly.canSeeSecretTestcases, true);
  assert.equal(managerOnly.canReview, false);
  assert.equal(managerOnly.canRunSandbox, false);

  // Judge staff sees the raw auto-verdict and runs to perform review.
  const staff = shapeSubmissionDetailForScope(raw, "staff", { canJudge: true });
  assert.equal(staff.verdict, "AWAITING_REVIEW");
  assert.equal(staff.autoVerdict, "WA");
  assert.equal(staff.runs.length, 2);
  assert.equal(staff.maxRunTimeMs, 48);
  assert.equal(staff.canReview, true);
  assert.equal(staff.canRunSandbox, true);
});

test("shapeSubmissionDetailForScope: pure manual redacts unreviewed submitters & auto preserves manual_locked", () => {
  const manualRaw = makeRaw({ judgingMode: "manual", autoVerdict: "WA", manualReview: null });
  const manualSub = shapeSubmissionDetailForScope(manualRaw, "submitter");
  assert.equal(manualSub.verdict, "AWAITING_REVIEW");
  assert.equal(manualSub.autoVerdict, null);
  assert.equal(manualSub.runs.length, 0);
  assert.equal(manualSub.compileOutput, null);
  assert.equal(manualSub.maxRunTimeMs, null);
  assert.equal(manualSub.maxMemoryKb, null);

  const manualStaff = shapeSubmissionDetailForScope(manualRaw, "staff", { canJudge: true });
  assert.equal(manualStaff.runs.length, 2);
  assert.equal(manualStaff.canReview, true);

  const lockedAutoRaw = makeRaw({
    judgingMode: "auto",
    verdictSource: "manual_locked",
    autoVerdict: "WA",
    manualReview: {
      verdict: "AC",
      note: "Override approved",
      reviewedByName: "Chief Judge",
      reviewedAt: "2026-05-01T10:30:00Z",
    },
  });
  const lockedSub = shapeSubmissionDetailForScope(lockedAutoRaw, "submitter");
  assert.equal(lockedSub.verdict, "AC");
});

test("normalizeDomjudgeMemoryKb & decodeCompileOutput handle edge cases", () => {
  assert.equal(normalizeDomjudgeMemoryKb(null), null);
  assert.equal(normalizeDomjudgeMemoryKb(0), null);
  assert.equal(normalizeDomjudgeMemoryKb(16384), 16384);
  assert.equal(normalizeDomjudgeMemoryKb(1_572_864), 1536); // 1.5 MB in bytes -> 1536 KB
  assert.equal(normalizeDomjudgeMemoryKb(16 * 1024 * 1024), 16384);

  const b64 = Buffer.from("error: expected ';'", "utf8").toString("base64");
  assert.equal(decodeCompileOutput(b64), "error: expected ';'");
  assert.equal(decodeCompileOutput(""), null);
});

test("resolveSubmissionDetailAccess: post-contest own-team and public_ac rules", () => {
  // Own team post-contest access works even if live contestShowSubmissionDetails was false
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: true,
      policyFeatureVisible: false,
      contestShowSubmissionDetails: false,
      allowOwnPostContest: true,
    }),
    { allowed: true, scope: "submitter" },
  );

  // Owner inspecting their own publicly-published AC solution when own-team toggles are off falls back to public_ac (never 403)
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: true,
      policyFeatureVisible: false,
      contestShowSubmissionDetails: false,
      allowOwnPostContest: false,
      allowPublicAccepted: true,
      isAccepted: true,
      isTeamDisqualified: false,
    }),
    { allowed: true, scope: "public_ac" },
  );

  // Public AC allowed for non-owner only when AC + non-DQ + toggle on
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: false,
      policyFeatureVisible: false,
      contestShowSubmissionDetails: false,
      allowPublicAccepted: true,
      isAccepted: true,
      isTeamDisqualified: false,
    }),
    { allowed: true, scope: "public_ac" },
  );

  // Non-AC or disqualified teams are NEVER exposed as public_ac
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: false,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: true,
      allowPublicAccepted: true,
      isAccepted: false,
      isTeamDisqualified: false,
    }),
    { allowed: false, reason: "not_owner" },
  );
  assert.deepEqual(
    resolveSubmissionDetailAccess({
      isStaff: false,
      isOwner: false,
      policyFeatureVisible: true,
      contestShowSubmissionDetails: true,
      allowPublicAccepted: true,
      isAccepted: true,
      isTeamDisqualified: true,
    }),
    { allowed: false, reason: "not_owner" },
  );
});

test("shapeSubmissionDetailForScope: public_ac exposes source & headline stats but strips runs, testcases, compileOutput, and judge notes", () => {
  const shaped = shapeSubmissionDetailForScope(
    makeRaw({
      autoVerdict: "AC",
      manualReview: {
        verdict: "AC",
        note: "internal judge remark",
        reviewedByName: "Judge Ali",
        reviewedAt: "2026-12-12T10:20:00.000Z",
      },
    }),
    "public_ac",
  );
  assert.equal(shaped.scope, "public_ac");
  assert.equal(shaped.verdict, "AC");
  assert.equal(shaped.files.length, 1);
  assert.equal(shaped.runs.length, 0);
  assert.equal(shaped.testcases.length, 0);
  assert.equal(shaped.compileOutput, null);
  assert.equal(shaped.manualReview, null);
  assert.equal(shaped.team.name, "Team Alpha");
  assert.equal(shaped.team.lab, null);
  assert.equal(shaped.team.seat, null);
  assert.equal(shaped.canReview, false);
  assert.equal(shaped.canSeeSecretTestcases, false);
});

