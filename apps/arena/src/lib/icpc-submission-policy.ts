import type { ExtractedTestcasePreview } from "./icpc-package";
import { resolveEffectiveVerdict, type IcpcJudgingMode, type IcpcManualVerdict } from "./icpc-rules";

// Pure policy + redaction helpers for ICPC submission details.
// Zero DB/Next.js imports so it can be unit-tested directly with node:test.

export type SubmissionDetailScope = "staff" | "submitter" | "public_ac";

export type SubmissionAccessDecision =
  | { allowed: true; scope: SubmissionDetailScope }
  | { allowed: false; reason: "not_owner" | "contest_disabled" | "policy_disabled" };

/**
 * Determine whether a viewer can open a specific ICPC submission's detail page
 * and at which scope ("staff", "submitter", or "public_ac").
 *
 * - Judges & Admins (`isStaff`) always have full access, regardless of contestant toggles.
 * - Contestants (`isOwner`) require BOTH the per-contest toggle AND the Policy Engine feature,
 *   OR post-contest own-team code access (`allowOwnPostContest`).
 * - Any viewer can read Accepted (AC) solutions of non-disqualified teams when `allowPublicAccepted` is active.
 */
export function resolveSubmissionDetailAccess(input: {
  isStaff: boolean;
  isOwner: boolean;
  policyFeatureVisible: boolean;
  contestShowSubmissionDetails: boolean;
  allowOwnPostContest?: boolean;
  allowPublicAccepted?: boolean;
  isAccepted?: boolean;
  isTeamDisqualified?: boolean;
}): SubmissionAccessDecision {
  if (input.isStaff) return { allowed: true, scope: "staff" };
  if (input.isOwner) {
    if (input.allowOwnPostContest) return { allowed: true, scope: "submitter" };
    if (input.contestShowSubmissionDetails && input.policyFeatureVisible) {
      return { allowed: true, scope: "submitter" };
    }
    if (input.allowPublicAccepted && input.isAccepted && !input.isTeamDisqualified) {
      return { allowed: true, scope: "public_ac" };
    }
    if (!input.contestShowSubmissionDetails) return { allowed: false, reason: "contest_disabled" };
    return { allowed: false, reason: "policy_disabled" };
  }
  if (input.allowPublicAccepted && input.isAccepted && !input.isTeamDisqualified) {
    return { allowed: true, scope: "public_ac" };
  }
  return { allowed: false, reason: "not_owner" };
}

/**
 * Whether a viewer (staff or contestant) should see clickable submission detail links
 * in Contest Hub / IDE Cockpit.
 */
export function canViewerOpenOwnSubmissionDetails(input: {
  isStaff: boolean;
  hasTeam: boolean;
  policyFeatureVisible: boolean;
  contestShowSubmissionDetails: boolean;
  allowOwnPostContest?: boolean;
}): boolean {
  if (input.isStaff) return true;
  if (!input.hasTeam) return false;
  if (input.allowOwnPostContest) return true;
  return input.contestShowSubmissionDetails && input.policyFeatureVisible;
}

export type SubmissionRunDetail = {
  id: string;
  ordinal: number;
  verdict: string;
  runTimeMs: number | null;
  memoryKb: number | null;
  isSample: boolean;
};

export type SubmissionDetailPayload = {
  scope: SubmissionDetailScope;
  submissionId: string;
  contestSlug: string;
  contestTitle: string;
  judgingMode: IcpcJudgingMode;
  problem: {
    id: string | null;
    letter: string;
    title: string;
    timeLimitMs: number | null;
    memoryLimitMb: number | null;
  };
  team: {
    id: string | null;
    name: string;
    lab: string | null;
    seat: string | null;
  };
  language: string | null;
  contestTime: string | null;
  submittedAt: string | null;
  verdict: string;
  autoVerdict: string | null;
  maxRunTimeMs: number | null;
  maxMemoryKb: number | null;
  compileOutput: string | null;
  files: Array<{ id: string; filename: string; source: string }>;
  runs: SubmissionRunDetail[];
  /** For staff: all testcases (sample + secret). For submitters: STRICTLY sample testcases only. */
  testcases: ExtractedTestcasePreview[];
  firstFailingOrdinal: number | null;
  passedCount: number;
  totalTestCount: number;
  manualReview: {
    verdict: IcpcManualVerdict;
    note: string | null;
    reviewedByName: string | null;
    reviewedAt: string;
  } | null;
  canReview: boolean;
  canRunSandbox: boolean;
  canSeeSecretTestcases: boolean;
};

export type RawSubmissionDetailInput = {
  submissionId: string;
  contestSlug: string;
  contestTitle: string;
  judgingMode: IcpcJudgingMode;
  verdictSource?: "auto" | "manual_locked" | null;
  problem: SubmissionDetailPayload["problem"];
  team: SubmissionDetailPayload["team"];
  language: string | null;
  contestTime: string | null;
  submittedAt: string | null;
  autoVerdict: string | null;
  maxRunTimeMs: number | null;
  maxMemoryKb: number | null;
  compileOutput: string | null;
  files: Array<{ id: string; filename: string; source: string }>;
  runs: Array<{
    id: string;
    ordinal: number;
    verdict: string;
    runTimeMs: number | null;
    memoryKb: number | null;
  }>;
  packageTestcases: ExtractedTestcasePreview[];
  manualReview: SubmissionDetailPayload["manualReview"];
};

/**
 * Normalize DOMjudge memory values to KB.
 * DOMjudge cgroup/rusage telemetry reports bytes (typically >= 64 KB = 65_536 bytes);
 * smaller positive integers are treated as KB. Non-positive/non-finite values return null.
 */
export function normalizeDomjudgeMemoryKb(raw: number | null | undefined): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  if (raw >= 65_536) return Math.round(raw / 1024);
  return Math.round(raw);
}

/** Decode optional base64 compiler output from DOMjudge, capped to 32 KB. */
export function decodeCompileOutput(raw: string | null | undefined, maxChars = 32_768): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
    if (!decoded) return null;
    return decoded.length > maxChars ? `${decoded.slice(0, maxChars)}\n… (truncated)` : decoded;
  } catch {
    return null;
  }
}

/**
 * Shape and redact raw DOMjudge submission data according to the viewer's scope.
 * Guarantees that submitters NEVER receive secret testcase inputs/outputs or
 * unreviewed auto-verdicts/runs during hybrid (`auto_manual`) judging (even while PENDING).
 */
export function shapeSubmissionDetailForScope(
  raw: RawSubmissionDetailInput,
  scope: SubmissionDetailScope,
  opts?: { canJudge?: boolean },
): SubmissionDetailPayload {
  const isStaff = scope === "staff";
  const isPublicAc = scope === "public_ac";
  const canJudge = isStaff && (opts?.canJudge ?? true);
  const sampleOrdinals = new Set(
    raw.packageTestcases.filter((tc) => tc.group === "sample").map((tc) => tc.ordinal),
  );

  const effectiveVerdict = resolveEffectiveVerdict(
    raw.judgingMode,
    raw.autoVerdict,
    raw.manualReview?.verdict ?? null,
    raw.verdictSource ?? undefined,
  );
  // In manual / hybrid (auto_manual) mode, redact ANY unreviewed submission (including PENDING) for contestants
  // so partial per-testcase runs cannot leak the verdict before a judge finalizes it.
  const redactedUnreviewed =
    !isStaff && (raw.judgingMode === "auto_manual" || raw.judgingMode === "manual") && !raw.manualReview;

  const runs: SubmissionRunDetail[] =
    redactedUnreviewed || isPublicAc
      ? []
      : raw.runs.map((r) => ({
          id: r.id,
          ordinal: r.ordinal,
          verdict: r.verdict,
          runTimeMs: r.runTimeMs,
          memoryKb: r.memoryKb,
          isSample: sampleOrdinals.has(r.ordinal),
        }));

  // Submitters NEVER see testcases outside of the sample group; public_ac only exposes source + headline stats.
  const testcases: ExtractedTestcasePreview[] = isStaff
    ? raw.packageTestcases
    : isPublicAc
      ? []
      : raw.packageTestcases.filter((tc) => tc.group === "sample");

  const firstFailingRun = runs.find((r) => r.verdict !== "AC" && r.verdict !== "PENDING");
  const firstFailingOrdinal =
    redactedUnreviewed || isPublicAc
      ? null
      : (firstFailingRun?.ordinal ??
        (effectiveVerdict === "CE" ? (testcases[0]?.ordinal ?? null) : null));

  const passedCount = runs.filter((r) => r.verdict === "AC").length;
  const totalTestCount =
    redactedUnreviewed || isPublicAc
      ? 0
      : Math.max(runs.length, isStaff ? raw.packageTestcases.length : 0);

  return {
    scope,
    submissionId: raw.submissionId,
    contestSlug: raw.contestSlug,
    contestTitle: raw.contestTitle,
    judgingMode: raw.judgingMode,
    problem: raw.problem,
    team: isStaff
      ? raw.team
      : { id: raw.team.id, name: raw.team.name, lab: null, seat: null },
    language: raw.language,
    contestTime: raw.contestTime,
    submittedAt: raw.submittedAt,
    verdict: effectiveVerdict,
    autoVerdict: isStaff ? raw.autoVerdict : null,
    maxRunTimeMs: redactedUnreviewed ? null : raw.maxRunTimeMs,
    maxMemoryKb: redactedUnreviewed ? null : raw.maxMemoryKb,
    compileOutput: redactedUnreviewed || isPublicAc ? null : raw.compileOutput,
    files: raw.files,
    runs,
    testcases,
    firstFailingOrdinal,
    passedCount,
    totalTestCount,
    manualReview: isStaff
      ? raw.manualReview
      : !isPublicAc && raw.manualReview
        ? {
            verdict: raw.manualReview.verdict,
            note: raw.manualReview.note,
            reviewedByName: null,
            reviewedAt: raw.manualReview.reviewedAt,
          }
        : null,
    canReview: canJudge,
    canRunSandbox: canJudge,
    canSeeSecretTestcases: isStaff,
  };
}
