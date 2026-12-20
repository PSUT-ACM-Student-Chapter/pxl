import "server-only";
import { and, eq } from "drizzle-orm";
import {
  db,
  featureUserOverrides,
  icpcSubmissionReviews,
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
import type { IcpcApiActor } from "./icpc-ide-auth";
import type { ExtractedTestcasePreview } from "./icpc-package";
import { resolveProblemJudgingMode } from "./icpc-rules";
import { getGlobalByteLruCache, getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import {
  canViewerOpenOwnSubmissionDetails,
  decodeCompileOutput,
  normalizeDomjudgeMemoryKb,
  resolveSubmissionDetailAccess,
  shapeSubmissionDetailForScope,
  type SubmissionDetailPayload,
} from "./icpc-submission-policy";
import { ARENA_FEATURES, getPolicySnapshot, policyForUser } from "./policy";
import { evaluatePolicy } from "./policy-engine";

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
  "id" | "slug" | "title" | "domjudgeContestId" | "judgingMode" | "showSubmissionDetails"
>;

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
      `${uid}:g${getIcpcCacheGen()}`,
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
 * submission details (judges/admins always yes; teams require both policy + contest toggle).
 */
export async function canActorViewSubmissionDetails(
  contest: Pick<ContestForSubmission, "showSubmissionDetails">,
  actor: Pick<IcpcApiActor, "isStaff" | "teamId" | "userId">,
  providedUser?: User | null,
): Promise<boolean> {
  if (actor.isStaff) return true;
  if (!actor.teamId || !contest.showSubmissionDetails) return false;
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
 * Load and authorize a single ICPC submission detail payload for judges, admins, or the submitting team.
 * Authorization runs through the Policy Engine (`icpc_submission_details`) + per-contest toggle +
 * team ownership, and secret testcases are never read from disk for non-staff viewers.
 */
export async function loadIcpcSubmissionDetail(
  contest: ContestForSubmission,
  actor: IcpcApiActor,
  submissionId: string,
  opts?: { user?: User | null; canJudge?: boolean },
): Promise<LoadSubmissionDetailResult> {
  const cleanSubId = submissionId.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cleanSubId)) {
    return { ok: false, status: 400, error: "Invalid submission ID." };
  }

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!dj || !djContestId) {
    return { ok: false, status: 503, error: "DOMjudge is not connected for this contest." };
  }

  let subMeta: ClicsSubmission | null = null;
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
      return { ok: false, status: 502, error: "Could not reach DOMjudge to load submission metadata." };
    }
  }

  if (!subMeta) {
    return { ok: false, status: 404, error: "Submission not found." };
  }

  const isOwner = Boolean(actor.domjudgeTeamId && subMeta.team_id === actor.domjudgeTeamId);
  const policyFeatureVisible =
    actor.isStaff || !isOwner || !contest.showSubmissionDetails
      ? true
      : await isSubmissionDetailsFeatureVisible(actor, opts?.user);

  const access = resolveSubmissionDetailAccess({
    isStaff: actor.isStaff,
    isOwner,
    policyFeatureVisible,
    contestShowSubmissionDetails: contest.showSubmissionDetails,
  });

  if (!access.allowed) {
    const error =
      access.reason === "not_owner"
        ? "You can only inspect your own team's submissions."
        : access.reason === "contest_disabled"
          ? "Submission details are disabled for contestants in this contest."
          : "Submission details are currently disabled by policy.";
    return { ok: false, status: 403, error };
  }

  try {
    const staffUserPromise =
      access.scope === "staff" && opts?.canJudge === undefined
        ? resolvePolicyUser(actor, opts?.user)
        : Promise.resolve(null);

    const [rawFiles, judgAndRuns, contestProblems, teamRows, reviewRows, staffUser] = await Promise.all([
      getCachedDomjudgeSubmissionSource(dj, contest.id, djContestId, cleanSubId),
      getCachedDomjudgeSubmissionJudgementAndRuns(dj, contest.id, djContestId, cleanSubId),
      getIcpcContestProblemsCached(contest.id),
      db
        .select({
          id: icpcTeams.id,
          name: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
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
      staffUserPromise,
    ]);

    const canJudge =
      access.scope !== "staff"
        ? false
        : opts?.canJudge !== undefined
          ? opts.canJudge
          : actor.isLabJudgeSeat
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

    const { latest, runs } = judgAndRuns;

    const prob = contestProblems.find((p) => p.domjudgeProblemId === subMeta.problem_id) ?? null;
    const team = teamRows[0] ?? null;
    const rev = reviewRows[0] ?? null;

    // Defense-in-depth & performance: NEVER read or inflate the problem ZIP (secret testcases) for contestants.
    // Contestants only ever get cached sample testcases from Postgres.
    let packageTestcases: ExtractedTestcasePreview[] = [];
    if (prob) {
      if (access.scope === "staff") {
        packageTestcases = await readProblemTestcasePreviews(contest.id, prob.id, {
          maxPreviewChars: 12_000,
          versionKey: prob.statementVersion,
        });
      } else if (Array.isArray(prob.samples)) {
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

    const effectiveJudgingMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
    const includeManualReview = access.scope === "staff" || effectiveJudgingMode === "auto_manual";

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
