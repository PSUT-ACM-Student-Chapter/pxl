import "server-only";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  featureUserOverrides,
  icpcJudgements,
  icpcSubmissionArchives,
  icpcSubmissionReviews,
  icpcSubmissions,
  icpcTeams,
  users,
  type icpcContests,
} from "@/db";
import type { User } from "./auth";
import { getIcpcContestProblemsCached, hasIcpcPermission, readProblemTestcasePreviews } from "./icpc";
import {
  DomjudgeApiError,
  getDomjudgeClient,
  isCurrentJudgement,
  type ClicsJudgement,
  type ClicsSubmission,
  type DomjudgeClient,
} from "./icpc-client";
import { normalizeTeamFileLanguage } from "./icpc-code-policy";
import { getEffectiveContestState } from "./icpc-control-plane";
import type { IcpcApiActor } from "./icpc-ide-auth";
import { isNativeBackedContest } from "./icpc-native-judge";
import type { ExtractedTestcasePreview } from "./icpc-package";
import {
  formatContestClock,
  isManualJudgingMode,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
} from "./icpc-rules";
import { getGlobalByteLruCache, getGlobalTtlCache, getIcpcCacheGen, getIcpcConfigGen } from "./icpc-runtime-cache";
import {
  canViewerOpenOwnSubmissionDetails,
  decodeCompileOutput,
  normalizeDomjudgeMemoryKb,
  resolveSubmissionDetailAccess,
  shapeSubmissionDetailForScope,
  type SubmissionDetailPayload,
} from "./icpc-submission-policy";
import { ARENA_FEATURES, getPolicySnapshot, policyForUser } from "./policy";
import { evaluatePolicy } from "@pxl/policy";

const MAX_SOURCE_CHARS = 128 * 1024;
const SUB_DETAILS_OVERRIDE_TTL_MS = 20_000;
const SUB_META_TTL_MS = 10 * 60_000;
const FINALIZED_JUDGEMENT_TTL_MS = 15_000;

const subDetailsOverrideCache = getGlobalTtlCache<"allow" | "deny" | null>(
  "icpc:sub-details-override",
  2_000,
);
const subMetaCache = getGlobalTtlCache<ClicsSubmission>("icpc:sub-meta", 2_000);
type CachedSubmissionSourceFiles = Awaited<ReturnType<DomjudgeClient["getSubmissionSourceCode"]>>;
const subSourceCache = getGlobalByteLruCache<CachedSubmissionSourceFiles>("icpc:sub-source", {
  maxBytes: 24 * 1024 * 1024,
  maxEntries: 2_000,
});
type CachedFinalJudgement = {
  latest: ClicsJudgement | null;
  runs: Array<{
    id: string;
    ordinal: number;
    verdict: string;
    runTimeMs: number | null;
    memoryKb: number | null;
  }>;
  finalized: boolean;
};
const subFinalJudgementCache = getGlobalTtlCache<CachedFinalJudgement>(
  "icpc:sub-final-judgement",
  1_500,
);
const lazyArchivedSubCache = getGlobalTtlCache<true>("icpc:lazy-archived-sub", 4_000);
const LAZY_ARCHIVE_TTL_MS = 30 * 60_000;

export type ArchiveSubmissionRowInput = {
  contestId: string;
  teamId: string;
  problemId: string | null;
  domjudgeSubmissionId: string;
  problemLetter: string;
  language: string;
  filename: string;
  code: string;
  contestTime?: string | null;
  verdict?: string | null;
  maxRunTimeMs?: number | null;
  submittedAt?: Date;
};

/**
 * Batch-persist submitted ICPC source code & verdicts into Postgres in a single query.
 * Preserves existing non-null `max_run_time_ms` and `verdict` when incoming values are null/pending.
 */
export async function batchArchiveSubmittedIcpcCodes(
  rows: readonly ArchiveSubmissionRowInput[],
): Promise<void> {
  const now = new Date();
  const dedup = new Map<string, ArchiveSubmissionRowInput>();
  for (const r of rows) {
    if (!r.code || !r.domjudgeSubmissionId) continue;
    dedup.set(`${r.contestId}:${r.domjudgeSubmissionId}`, r);
  }
  const values = [...dedup.values()].map((r) => {
    const cleanVerdict = r.verdict && r.verdict !== "PENDING" && r.verdict !== "AWAITING_REVIEW" ? r.verdict : null;
    const submittedAt =
      r.submittedAt && Number.isFinite(r.submittedAt.getTime()) ? r.submittedAt : now;
    return {
      contestId: r.contestId,
      teamId: r.teamId,
      problemId: r.problemId,
      domjudgeSubmissionId: r.domjudgeSubmissionId,
      problemLetter: r.problemLetter,
      language: normalizeTeamFileLanguage(r.language),
      filename: r.filename.slice(0, 120) || "solution.cpp",
      code: r.code.slice(0, 128_000),
      contestTime: r.contestTime ?? null,
      verdict: cleanVerdict,
      maxRunTimeMs: r.maxRunTimeMs ?? null,
      submittedAt,
      updatedAt: now,
    };
  });
  if (values.length === 0) return;

  await db
    .insert(icpcSubmissionArchives)
    .values(values)
    .onConflictDoUpdate({
      target: [icpcSubmissionArchives.contestId, icpcSubmissionArchives.domjudgeSubmissionId],
      set: {
        verdict: sql`coalesce(excluded.verdict, ${icpcSubmissionArchives.verdict})`,
        maxRunTimeMs: sql`coalesce(excluded.max_run_time_ms, ${icpcSubmissionArchives.maxRunTimeMs})`,
        updatedAt: now,
      },
    });
}

/** Shared singleflight cache for immutable DOMjudge submission metadata (10m TTL). */
export function getCachedDomjudgeSubmissionMeta(
  dj: DomjudgeClient,
  contestId: string,
  djContestId: string,
  submissionId: string,
): Promise<ClicsSubmission> {
  const key = `${djContestId}:${contestId}:${submissionId}`;
  return subMetaCache.getOrLoad(key, SUB_META_TTL_MS, () => dj.getSubmission(djContestId, submissionId));
}

/** Shared byte-budgeted singleflight LRU for immutable DOMjudge submission source code (24 MB cap). */
export function getCachedDomjudgeSubmissionSource(
  dj: DomjudgeClient,
  contestId: string,
  djContestId: string,
  submissionId: string,
): Promise<CachedSubmissionSourceFiles> {
  const key = `${djContestId}:${contestId}:${submissionId}`;
  return subSourceCache.getOrLoad(
    key,
    () => dj.getSubmissionSourceCode(djContestId, submissionId),
    (arr) => arr.reduce((sum, f) => sum + Buffer.byteLength(f.source ?? "", "utf8") + 128, 64),
    (arr) => arr.length > 0,
  );
}

/**
 * Shared singleflight lookup for a submission's latest DOMjudge judgement and per-testcase runs.
 * Coalesces concurrent callers via `getOrLoad` and caches finalized judgements (`end_time` present
 * + valid verdict) for 15s (keyed on `getIcpcCacheGen()`) without caching in-progress judgements.
 */
export async function getCachedDomjudgeSubmissionJudgementAndRuns(
  dj: DomjudgeClient,
  contestId: string,
  djContestId: string,
  submissionId: string,
): Promise<{
  latest: ClicsJudgement | null;
  runs: CachedFinalJudgement["runs"];
}> {
  const finalJudgKey = `${djContestId}:${contestId}:${submissionId}:g${getIcpcCacheGen()}`;
  const res = await subFinalJudgementCache.getOrLoad(
    finalJudgKey,
    FINALIZED_JUDGEMENT_TTL_MS,
    async () => {
      const judgements = await dj.listJudgementsForSubmission(djContestId, submissionId);
      const validJudgements = judgements
        .filter((j) => isCurrentJudgement(j))
        .sort((a, b) => (Date.parse(b.start_time) || 0) - (Date.parse(a.start_time) || 0));
      const latest = validJudgements[0] ?? judgements[0] ?? null;
      if (!latest) {
        return { latest: null, runs: [], finalized: false };
      }

      let runsOk = true;
      const rawRuns = await dj.listRunsForJudgement(djContestId, latest.id).catch(() => {
        runsOk = false;
        return [];
      });
      const runs = rawRuns
        .filter((r) => r.judgement_id === latest.id)
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((r) => ({
          id: r.id,
          ordinal: r.ordinal,
          verdict: r.judgement_type_id ?? "PENDING",
          runTimeMs: r.run_time != null ? Math.round(r.run_time * 1000) : null,
          memoryKb: normalizeDomjudgeMemoryKb(r.memory ?? r.max_memory),
        }));

      const finalized =
        runsOk &&
        isCurrentJudgement(latest) &&
        Boolean(latest.judgement_type_id) &&
        latest.judgement_type_id !== "PENDING" &&
        Boolean(latest.end_time);

      return { latest, runs, finalized };
    },
    (val) => val.finalized,
  );
  return { latest: res.latest, runs: res.runs };
}

type ContestForSubmission = Pick<
  typeof icpcContests.$inferSelect,
  | "id"
  | "slug"
  | "title"
  | "domjudgeContestId"
  | "judgingMode"
  | "showSubmissionDetails"
  | "status"
  | "startsAt"
  | "endsAt"
  | "isFrozen"
  | "freezeMinutesBeforeEnd"
> & {
  judgeBackend?: (typeof icpcContests.$inferSelect)["judgeBackend"] | null;
};

async function resolvePolicyUser(
  actor: Pick<IcpcApiActor, "userId">,
  providedUser?: User | null,
): Promise<User | null> {
  if (providedUser !== undefined) return providedUser;
  if (!actor.userId) return null;
  const [row] = await db.select().from(users).where(eq(users.id, actor.userId)).limit(1);
  return row ?? null;
}

/**
 * Fast Policy Engine evaluation for `icpc_submission_details` on hot polling paths (`/state`).
 * Uses the cached policy snapshot + short per-user override cache to avoid DB hits per poll.
 */
async function isSubmissionDetailsFeatureVisible(
  actor: Pick<IcpcApiActor, "userId">,
  providedUser?: User | null,
): Promise<boolean> {
  const snapshot = await getPolicySnapshot();
  if (!actor.userId) {
    return evaluatePolicy(snapshot, ARENA_FEATURES, { signedIn: false, roles: [] }).canViewFeature(
      "icpc_submission_details",
    );
  }

  const row = snapshot.features.icpc_submission_details;
  const mode = row?.mode ?? "enabled";
  const aud = row?.audience ?? {};
  const hasAudienceFilter = Boolean(
    aud.requiresAuth || aud.requiresHandle || aud.roles?.length || aud.memberKinds?.length || aud.batches?.length,
  );
  const hasSchedule = Boolean(row?.startsAt || row?.endsAt);

  // Common steady-state fast path: global enabled/disabled without audience/schedule filters.
  // Cached 20s per user so hot `/state` polls don't query `feature_user_overrides` every few seconds.
  if ((mode === "enabled" || mode === "disabled") && !hasAudienceFilter && !hasSchedule) {
    const uid = actor.userId;
    const effect = await subDetailsOverrideCache.getOrLoad(
      `${uid}:c${getIcpcConfigGen()}`,
      SUB_DETAILS_OVERRIDE_TTL_MS,
      async () => {
        const [override] = await db
          .select({ effect: featureUserOverrides.effect })
          .from(featureUserOverrides)
          .where(
            and(
              eq(featureUserOverrides.userId, uid),
              eq(featureUserOverrides.featureKey, "icpc_submission_details"),
            ),
          )
          .limit(1);
        return override?.effect === "allow" || override?.effect === "deny" ? override.effect : null;
      },
    );
    if (effect === "deny") return false;
    if (effect === "allow") return true;
    return mode === "enabled";
  }

  const user = await resolvePolicyUser(actor, providedUser);
  return (await policyForUser(user)).canViewFeature("icpc_submission_details");
}

/**
 * Evaluate via the Policy Engine + per-contest setting whether this actor can open
 * submission details (judges/admins always yes; teams require policy + contest toggle,
 * or post-contest own-team code release).
 */
export async function canActorViewSubmissionDetails(
  contest: Pick<ContestForSubmission, "showSubmissionDetails">,
  actor: Pick<IcpcApiActor, "isStaff" | "teamId" | "userId">,
  providedUser?: User | null,
  opts?: { allowOwnPostContest?: boolean },
): Promise<boolean> {
  if (actor.isStaff) return true;
  if (!actor.teamId) return false;
  if (opts?.allowOwnPostContest) return true;
  if (!contest.showSubmissionDetails) return false;
  const policyFeatureVisible = await isSubmissionDetailsFeatureVisible(actor, providedUser);
  return canViewerOpenOwnSubmissionDetails({
    isStaff: false,
    hasTeam: true,
    policyFeatureVisible,
    contestShowSubmissionDetails: true,
  });
}

export type LoadSubmissionDetailResult =
  | { ok: true; data: SubmissionDetailPayload }
  | { ok: false; status: number; error: string };

/**
 * Load and authorize a single ICPC submission detail payload for judges, admins,
 * the submitting team, or (post-contest when opted in) public viewers of Accepted solutions.
 * Falls back to Postgres `icpc_submission_archives` when DOMjudge is unavailable.
 */
export async function loadIcpcSubmissionDetail(
  contest: ContestForSubmission,
  actor: IcpcApiActor | null,
  submissionId: string,
  opts?: { user?: User | null; canJudge?: boolean },
): Promise<LoadSubmissionDetailResult> {
  const cleanSubId = submissionId.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cleanSubId)) {
    return { ok: false, status: 400, error: "Invalid submission ID." };
  }

  const effective = await getEffectiveContestState(contest);
  const allowOwnPostContest = effective.ownTeamCodeAvailable;
  const allowPublicAccepted = effective.publicAcceptedAvailable;

  const isStaff = Boolean(actor?.isStaff);
  if (!actor && !allowPublicAccepted) {
    return { ok: false, status: 401, error: "Unauthorized." };
  }

  if (isNativeBackedContest(contest.judgeBackend)) {
    const [subRows, contestProblems] = await Promise.all([
      db
        .select({
          id: icpcSubmissions.id,
          problemId: icpcSubmissions.problemId,
          teamId: icpcSubmissions.teamId,
          language: icpcSubmissions.language,
          filename: icpcSubmissions.filename,
          sourceCode: icpcSubmissions.sourceCode,
          submittedAt: icpcSubmissions.submittedAt,
          contestTimeMs: icpcSubmissions.contestTimeMs,
          autoVerdict: icpcSubmissions.autoVerdict,
          manualVerdict: icpcSubmissions.manualVerdict,
          manualNote: icpcSubmissions.manualNote,
          manualByName: icpcSubmissions.manualByName,
          manualAt: icpcSubmissions.manualAt,
          verdictSource: icpcSubmissions.verdictSource,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
          teamName: icpcTeams.name,
          teamLab: icpcTeams.lab,
          teamSeat: icpcTeams.seat,
          teamDisqualified: icpcTeams.isDisqualified,
          reviewerUserName: users.name,
          judgementMaxCpuMs: icpcJudgements.maxCpuMs,
          judgementMaxMemoryKb: icpcJudgements.maxMemoryKb,
          judgementCompileOutput: icpcJudgements.compileOutput,
          judgementRunsJson: icpcJudgements.runsJson,
        })
        .from(icpcSubmissions)
        .leftJoin(icpcTeams, and(eq(icpcTeams.id, icpcSubmissions.teamId), eq(icpcTeams.contestId, contest.id)))
        .leftJoin(users, eq(users.id, icpcSubmissions.manualByUserId))
        .leftJoin(
          icpcJudgements,
          and(eq(icpcJudgements.id, icpcSubmissions.autoJudgementId), eq(icpcJudgements.contestId, contest.id)),
        )
        .where(and(eq(icpcSubmissions.contestId, contest.id), eq(icpcSubmissions.id, cleanSubId)))
        .limit(1),
      getIcpcContestProblemsCached(contest.id),
    ]);

    const sub = subRows[0] ?? null;
    if (!sub) {
      return { ok: false, status: 404, error: "Submission not found." };
    }

    const prob = contestProblems.find((p) => p.id === sub.problemId) ?? null;
    const effectiveJudgingMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
    const effectiveVerdict =
      sub.effectiveVerdict ||
      resolveEffectiveVerdict(
        effectiveJudgingMode,
        sub.autoVerdict ?? "PENDING",
        sub.manualVerdict ?? null,
        sub.verdictSource,
      );

    const isOwner = Boolean(actor?.teamId && sub.teamId && actor.teamId === sub.teamId);
    const policyFeatureVisible =
      isStaff || !isOwner || allowOwnPostContest || !contest.showSubmissionDetails || !actor
        ? true
        : await isSubmissionDetailsFeatureVisible(actor, opts?.user);

    const access = resolveSubmissionDetailAccess({
      isStaff,
      isOwner,
      policyFeatureVisible,
      contestShowSubmissionDetails: contest.showSubmissionDetails,
      allowOwnPostContest,
      allowPublicAccepted,
      isAccepted: effectiveVerdict === "AC",
      isTeamDisqualified: Boolean(sub.teamDisqualified),
    });

    if (!access.allowed) {
      if (!actor) return { ok: false, status: 401, error: "Unauthorized." };
      const error =
        access.reason === "not_owner"
          ? "You can only inspect your own team's submissions."
          : access.reason === "contest_disabled"
            ? "Submission details are disabled for contestants in this contest."
            : "Submission details are currently disabled by policy.";
      return { ok: false, status: 403, error };
    }

    const staffUser =
      access.scope === "staff" && actor && opts?.canJudge === undefined
        ? await resolvePolicyUser(actor, opts?.user)
        : null;

    const canJudge =
      access.scope !== "staff"
        ? false
        : opts?.canJudge !== undefined
          ? opts.canJudge
          : actor?.isLabJudgeSeat
            ? true
            : staffUser
              ? await hasIcpcPermission(staffUser, "icpc.judge", contest.id)
              : false;

    const truncatedSource =
      sub.sourceCode.length > MAX_SOURCE_CHARS
        ? `${sub.sourceCode.slice(0, MAX_SOURCE_CHARS)}\n/* ... truncated (exceeds 128 KB display limit) ... */`
        : sub.sourceCode;

    let packageTestcases: ExtractedTestcasePreview[] = [];
    if (prob) {
      if (access.scope === "staff") {
        packageTestcases = await readProblemTestcasePreviews(contest.id, prob.id, {
          maxPreviewChars: 12_000,
          versionKey: prob.statementVersion,
        });
      } else if (access.scope === "submitter" && Array.isArray(prob.samples)) {
        packageTestcases = prob.samples.map((s, idx) => {
          const input = String(s.input ?? "");
          const output = String(s.output ?? "");
          return {
            ordinal: idx + 1,
            group: "sample" as const,
            name: `sample_${idx + 1}`,
            input,
            expectedOutput: output,
            inputBytes: Buffer.byteLength(input, "utf8"),
            outputBytes: Buffer.byteLength(output, "utf8"),
            inputTruncated: false,
            outputTruncated: false,
          };
        });
      }
    }

    const runs = Array.isArray(sub.judgementRunsJson)
      ? sub.judgementRunsJson.map((r) => ({
          id: `${sub.id}-r${r.ordinal}`,
          ordinal: r.ordinal,
          verdict: r.verdict,
          runTimeMs: r.runTimeMs ?? null,
          memoryKb: r.memoryKb ?? null,
        }))
      : [];

    const includeManualReview =
      access.scope === "staff" ||
      isManualJudgingMode(effectiveJudgingMode) ||
      sub.verdictSource === "manual_locked";

    const payload = shapeSubmissionDetailForScope(
      {
        submissionId: sub.id,
        contestSlug: contest.slug,
        contestTitle: contest.title,
        judgingMode: effectiveJudgingMode,
        verdictSource: sub.verdictSource,
        problem: {
          id: prob?.id ?? sub.problemId,
          letter: prob?.letter ?? "?",
          title: prob?.title ?? "Problem",
          timeLimitMs: prob?.timeLimitMs ?? null,
          memoryLimitMb: prob?.memoryLimitMb ?? null,
        },
        team: {
          id: sub.teamId,
          name: sub.teamName ?? "Team",
          lab: sub.teamLab ?? null,
          seat: sub.teamSeat ?? null,
        },
        language: normalizeTeamFileLanguage(sub.language),
        contestTime: formatContestClock(sub.contestTimeMs ?? 0),
        submittedAt: sub.submittedAt.toISOString(),
        autoVerdict: sub.autoVerdict ?? (effectiveJudgingMode === "manual" ? "AWAITING_REVIEW" : "PENDING"),
        maxRunTimeMs: sub.maxRunTimeMs ?? sub.judgementMaxCpuMs ?? null,
        maxMemoryKb: sub.judgementMaxMemoryKb ?? null,
        compileOutput: sub.judgementCompileOutput ?? null,
        files: [{ id: sub.id, filename: sub.filename, source: truncatedSource }],
        runs,
        packageTestcases,
        manualReview:
          includeManualReview && sub.manualVerdict
            ? {
                verdict: sub.manualVerdict,
                note: sub.manualNote ?? null,
                reviewedByName: sub.reviewerUserName ?? sub.manualByName ?? null,
                reviewedAt: (sub.manualAt ?? sub.submittedAt).toISOString(),
              }
            : null,
      },
      access.scope,
      { canJudge },
    );

    return { ok: true, data: payload };
  }

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  let subMeta: ClicsSubmission | null = null;
  let djError: { status: number; error: string } | null = null;
  if (dj && djContestId) {
    try {
      subMeta = await getCachedDomjudgeSubmissionMeta(dj, contest.id, djContestId, cleanSubId);
    } catch (err) {
      if (err instanceof RangeError || (err instanceof DomjudgeApiError && err.status === 400)) {
        return { ok: false, status: 400, error: "Invalid submission ID." };
      }
      if (err instanceof DomjudgeApiError && err.status === 404) {
        subMeta = null;
      } else {
        console.error("[icpc] getSubmission failed:", err);
        djError = { status: 502, error: "Could not reach DOMjudge to load submission metadata." };
      }
    }
  }

  // Fallback path: serve from Postgres `icpc_submission_archives` if DOMjudge is offline/reset.
  if (!subMeta) {
    const [archived] = await db
      .select()
      .from(icpcSubmissionArchives)
      .where(
        and(
          eq(icpcSubmissionArchives.contestId, contest.id),
          eq(icpcSubmissionArchives.domjudgeSubmissionId, cleanSubId),
        ),
      )
      .limit(1);

    if (!archived) {
      if (djError) return { ok: false, status: djError.status, error: djError.error };
      if (!dj || !djContestId) {
        return { ok: false, status: 503, error: "DOMjudge is not connected for this contest." };
      }
      return { ok: false, status: 404, error: "Submission not found." };
    }

    const [teamRows, contestProblems, reviewRows] = await Promise.all([
      db
        .select({
          id: icpcTeams.id,
          name: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.id, archived.teamId), eq(icpcTeams.contestId, contest.id)))
        .limit(1),
      getIcpcContestProblemsCached(contest.id),
      db
        .select({
          verdict: icpcSubmissionReviews.verdict,
          note: icpcSubmissionReviews.note,
          reviewedAt: icpcSubmissionReviews.reviewedAt,
          reviewerName: users.name,
          reviewedByStoredName: icpcSubmissionReviews.reviewedByName,
        })
        .from(icpcSubmissionReviews)
        .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
        .where(
          and(
            eq(icpcSubmissionReviews.contestId, contest.id),
            eq(icpcSubmissionReviews.domjudgeSubmissionId, cleanSubId),
          ),
        )
        .limit(1),
    ]);

    const team = teamRows[0] ?? null;
    const prob = archived.problemId ? contestProblems.find((p) => p.id === archived.problemId) ?? null : null;
    const rev = reviewRows[0] ?? null;
    const effectiveJudgingMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
    const effectiveVerdict = resolveEffectiveVerdict(
      effectiveJudgingMode,
      archived.verdict ?? "PENDING",
      rev?.verdict ?? null,
    );

    const isOwner = Boolean(actor?.teamId && actor.teamId === archived.teamId);
    const policyFeatureVisible =
      isStaff || !isOwner || allowOwnPostContest || !contest.showSubmissionDetails || !actor
        ? true
        : await isSubmissionDetailsFeatureVisible(actor, opts?.user);

    const access = resolveSubmissionDetailAccess({
      isStaff,
      isOwner,
      policyFeatureVisible,
      contestShowSubmissionDetails: contest.showSubmissionDetails,
      allowOwnPostContest,
      allowPublicAccepted,
      isAccepted: effectiveVerdict === "AC",
      isTeamDisqualified: Boolean(team?.isDisqualified),
    });

    if (!access.allowed) {
      if (!actor) return { ok: false, status: 401, error: "Unauthorized." };
      const error =
        access.reason === "not_owner"
          ? "You can only inspect your own team's submissions."
          : access.reason === "contest_disabled"
            ? "Submission details are disabled for contestants in this contest."
            : "Submission details are currently disabled by policy.";
      return { ok: false, status: 403, error };
    }

    const payload = shapeSubmissionDetailForScope(
      {
        submissionId: cleanSubId,
        contestSlug: contest.slug,
        contestTitle: contest.title,
        judgingMode: effectiveJudgingMode,
        problem: {
          id: prob?.id ?? archived.problemId,
          letter: prob?.letter ?? archived.problemLetter,
          title: prob?.title ?? `Problem ${archived.problemLetter}`,
          timeLimitMs: prob?.timeLimitMs ?? null,
          memoryLimitMb: prob?.memoryLimitMb ?? null,
        },
        team: {
          id: team?.id ?? archived.teamId,
          name: team?.name ?? "Team",
          lab: team?.lab ?? null,
          seat: team?.seat ?? null,
        },
        language: archived.language,
        contestTime: archived.contestTime,
        submittedAt: archived.submittedAt.toISOString(),
        autoVerdict: archived.verdict ?? "PENDING",
        maxRunTimeMs: archived.maxRunTimeMs,
        maxMemoryKb: null,
        compileOutput: null,
        files: [{ id: archived.id, filename: archived.filename, source: archived.code }],
        runs: [],
        packageTestcases: [],
        manualReview:
          rev && (access.scope === "staff" || isManualJudgingMode(effectiveJudgingMode))
            ? {
                verdict: rev.verdict,
                note: rev.note,
                reviewedByName: rev.reviewerName ?? rev.reviewedByStoredName ?? null,
                reviewedAt: rev.reviewedAt.toISOString(),
              }
            : null,
      },
      access.scope,
      { canJudge: false },
    );
    return { ok: true, data: payload };
  }

  const isOwner = Boolean(actor?.domjudgeTeamId && subMeta.team_id === actor.domjudgeTeamId);

  // Fast reject when non-staff, non-owner, and public AC browsing is disabled (no extra DOMjudge calls).
  if (!isStaff && !isOwner && !allowPublicAccepted) {
    return {
      ok: false,
      status: actor ? 403 : 401,
      error: actor ? "You can only inspect your own team's submissions." : "Unauthorized.",
    };
  }

  const policyFeatureVisible =
    isStaff || !isOwner || allowOwnPostContest || !contest.showSubmissionDetails || !actor
      ? true
      : await isSubmissionDetailsFeatureVisible(actor, opts?.user);

  // If owner or staff, check access before touching DOMjudge source/runs,
  // unless public AC is active (where an owner can still inspect their own AC solution in public_ac scope).
  if (isStaff || (isOwner && !allowPublicAccepted)) {
    const preAccess = resolveSubmissionDetailAccess({
      isStaff,
      isOwner,
      policyFeatureVisible,
      contestShowSubmissionDetails: contest.showSubmissionDetails,
      allowOwnPostContest,
    });
    if (!preAccess.allowed) {
      const error =
        preAccess.reason === "contest_disabled"
          ? "Submission details are disabled for contestants in this contest."
          : "Submission details are currently disabled by policy.";
      return { ok: false, status: 403, error };
    }
  }

  const isPublicCandidate = !isStaff && !isOwner;

  try {
    const [judgAndRuns, contestProblems, teamRows, reviewRows] = await Promise.all([
      isPublicCandidate
        ? dj!
            .listJudgementsCached(djContestId!, 5_000)
            .then((allJudgements) => {
              const subJudgements = allJudgements.filter((j) => j.submission_id === cleanSubId);
              const validJudgements = subJudgements
                .filter((j) => isCurrentJudgement(j))
                .sort((a, b) => (Date.parse(b.start_time) || 0) - (Date.parse(a.start_time) || 0));
              const latest = validJudgements[0] ?? subJudgements[0] ?? null;
              return { latest, runs: [] as CachedFinalJudgement["runs"] };
            })
        : getCachedDomjudgeSubmissionJudgementAndRuns(dj!, contest.id, djContestId!, cleanSubId),
      getIcpcContestProblemsCached(contest.id),
      db
        .select({
          id: icpcTeams.id,
          name: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeams.domjudgeTeamId, subMeta.team_id)))
        .limit(1),
      db
        .select({
          verdict: icpcSubmissionReviews.verdict,
          note: icpcSubmissionReviews.note,
          reviewedAt: icpcSubmissionReviews.reviewedAt,
          reviewerName: users.name,
          reviewedByStoredName: icpcSubmissionReviews.reviewedByName,
        })
        .from(icpcSubmissionReviews)
        .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
        .where(
          and(
            eq(icpcSubmissionReviews.contestId, contest.id),
            eq(icpcSubmissionReviews.domjudgeSubmissionId, cleanSubId),
          ),
        )
        .limit(1),
    ]);

    const { latest, runs } = judgAndRuns;
    const prob = contestProblems.find((p) => p.domjudgeProblemId === subMeta.problem_id) ?? null;
    const team = teamRows[0] ?? null;
    const rev = reviewRows[0] ?? null;

    const effectiveJudgingMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
    const effectiveVerdict = resolveEffectiveVerdict(
      effectiveJudgingMode,
      latest?.judgement_type_id ?? "PENDING",
      rev?.verdict ?? null,
    );

    const access = resolveSubmissionDetailAccess({
      isStaff,
      isOwner,
      policyFeatureVisible,
      contestShowSubmissionDetails: contest.showSubmissionDetails,
      allowOwnPostContest,
      allowPublicAccepted,
      isAccepted: effectiveVerdict === "AC",
      isTeamDisqualified: Boolean(team?.isDisqualified),
    });

    if (!access.allowed) {
      return {
        ok: false,
        status: actor ? 403 : 401,
        error: actor ? "You can only inspect your own team's submissions." : "Unauthorized.",
      };
    }

    const staffUserPromise =
      access.scope === "staff" && actor && opts?.canJudge === undefined
        ? resolvePolicyUser(actor, opts?.user)
        : Promise.resolve(null);

    const [rawFiles, staffUser] = await Promise.all([
      getCachedDomjudgeSubmissionSource(dj!, contest.id, djContestId!, cleanSubId),
      staffUserPromise,
    ]);

    const canJudge =
      access.scope !== "staff"
        ? false
        : opts?.canJudge !== undefined
          ? opts.canJudge
          : actor?.isLabJudgeSeat
            ? true
            : staffUser
              ? await hasIcpcPermission(staffUser, "icpc.judge", contest.id)
              : false;

    const files = rawFiles.map((f) => ({
      id: f.id,
      filename: f.filename,
      source:
        f.source.length > MAX_SOURCE_CHARS
          ? `${f.source.slice(0, MAX_SOURCE_CHARS)}\n/* ... truncated (exceeds 128 KB display limit) ... */`
          : f.source,
    }));

    // Defense-in-depth & performance: NEVER read or inflate the problem ZIP (secret testcases) for non-staff.
    let packageTestcases: ExtractedTestcasePreview[] = [];
    if (prob) {
      if (access.scope === "staff") {
        packageTestcases = await readProblemTestcasePreviews(contest.id, prob.id, {
          maxPreviewChars: 12_000,
          versionKey: prob.statementVersion,
        });
      } else if (access.scope === "submitter" && Array.isArray(prob.samples)) {
        packageTestcases = prob.samples.map((s, idx) => {
          const input = String(s.input ?? "");
          const output = String(s.output ?? "");
          return {
            ordinal: idx + 1,
            group: "sample" as const,
            name: `sample_${idx + 1}`,
            input,
            expectedOutput: output,
            inputBytes: Buffer.byteLength(input, "utf8"),
            outputBytes: Buffer.byteLength(output, "utf8"),
            inputTruncated: false,
            outputTruncated: false,
          };
        });
      }
    }

    const runMemoryValues = runs.map((r) => r.memoryKb).filter((m): m is number => m != null);
    const maxMemoryKb =
      normalizeDomjudgeMemoryKb(latest?.max_memory) ??
      (runMemoryValues.length > 0 ? Math.max(...runMemoryValues) : null);

    const includeManualReview = access.scope === "staff" || isManualJudgingMode(effectiveJudgingMode);

    // Best-effort deduplicated lazy archive into Postgres so finalized submissions survive DOMjudge resets
    // without triggering redundant DB writes on every cached GET.
    const rawFirstFile = rawFiles[0];
    if (
      team?.id &&
      rawFirstFile?.source &&
      effectiveVerdict !== "PENDING" &&
      effectiveVerdict !== "AWAITING_REVIEW"
    ) {
      const archiveCacheKey = `${contest.id}:${cleanSubId}:${effectiveVerdict}`;
      if (!lazyArchivedSubCache.get(archiveCacheKey)) {
        lazyArchivedSubCache.set(archiveCacheKey, true, LAZY_ARCHIVE_TTL_MS);
        const maxRunTimeMs =
          latest?.max_run_time != null ? Math.round(latest.max_run_time * 1000) : null;
        const submittedDate = subMeta.time ? new Date(subMeta.time) : new Date();
        void batchArchiveSubmittedIcpcCodes([
          {
            contestId: contest.id,
            teamId: team.id,
            problemId: prob?.id ?? null,
            domjudgeSubmissionId: cleanSubId,
            problemLetter: prob?.letter ?? "?",
            language: subMeta.language_id ?? "cpp",
            filename: rawFirstFile.filename || "solution.cpp",
            code: rawFirstFile.source,
            contestTime: subMeta.contest_time ?? null,
            verdict: effectiveVerdict,
            maxRunTimeMs,
            submittedAt: Number.isFinite(submittedDate.getTime()) ? submittedDate : new Date(),
          },
        ]).catch(() => {
          lazyArchivedSubCache.delete(archiveCacheKey);
        });
      }
    }

    const payload = shapeSubmissionDetailForScope(
      {
        submissionId: cleanSubId,
        contestSlug: contest.slug,
        contestTitle: contest.title,
        judgingMode: effectiveJudgingMode,
        problem: {
          id: prob?.id ?? null,
          letter: prob?.letter ?? "?",
          title: prob?.title ?? `Problem ${subMeta.problem_id}`,
          timeLimitMs: prob?.timeLimitMs ?? null,
          memoryLimitMb: prob?.memoryLimitMb ?? null,
        },
        team: {
          id: team?.id ?? null,
          name: team?.name ?? `Team ${subMeta.team_id}`,
          lab: team?.lab ?? null,
          seat: team?.seat ?? null,
        },
        language: subMeta.language_id ?? null,
        contestTime: subMeta.contest_time ?? null,
        submittedAt: subMeta.time ?? null,
        autoVerdict: latest?.judgement_type_id ?? "PENDING",
        maxRunTimeMs: latest?.max_run_time != null ? Math.round(latest.max_run_time * 1000) : null,
        maxMemoryKb,
        compileOutput: decodeCompileOutput(latest?.output_compile),
        files,
        runs,
        packageTestcases,
        manualReview:
          includeManualReview && rev
            ? {
                verdict: rev.verdict,
                note: rev.note,
                reviewedByName: rev.reviewerName ?? rev.reviewedByStoredName ?? null,
                reviewedAt: rev.reviewedAt.toISOString(),
              }
            : null,
      },
      access.scope,
      { canJudge },
    );

    return { ok: true, data: payload };
  } catch (err) {
    console.error("[icpc] loadIcpcSubmissionDetail failed:", err);
    return {
      ok: false,
      status: 502,
      error: "Could not load submission details from DOMjudge.",
    };
  }
}
