import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcSubmissionReviews, icpcSubmissions, icpcTeams, type icpcContests } from "@/db";
import { currentUser } from "@/lib/auth";
import { hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";
import {
  computeContestScoreboard,
  isAutoPendingVerdict,
  resolveProblemJudgingMode,
  summarizeContestJudgingModes,
} from "@/lib/icpc-rules";
import { getKv, setKv } from "@/lib/kv";
import {
  canAccessIcpcExport,
  filterExportTeams,
  parseIcpcExportPolicy,
  type ExportFilterOptions,
  type ExportStandingRow,
  type ExportTeamInput,
  type IcpcExportPolicy,
  type StructuredExportInput,
} from "./icpc-export-formats";
import { parseContestTimeSec, type GhostSubmissionInput } from "./icpc-ghost-export";

type ContestRow = typeof icpcContests.$inferSelect;

function exportPolicyKvKey(contestId: string): string {
  return `icpc:export-policy:${contestId}`;
}

export async function getIcpcExportPolicy(contestId: string): Promise<IcpcExportPolicy> {
  const raw = await getKv(exportPolicyKvKey(contestId));
  return parseIcpcExportPolicy(raw);
}

export async function saveIcpcExportPolicy(
  contestId: string,
  policy: IcpcExportPolicy,
): Promise<void> {
  await setKv(exportPolicyKvKey(contestId), JSON.stringify(policy));
}

export async function authorizeIcpcExport(
  request: Request,
  contest: ContestRow,
): Promise<{ allowed: boolean; isStaff: boolean; policy: IcpcExportPolicy }> {
  const [policy, user, effective] = await Promise.all([
    getIcpcExportPolicy(contest.id),
    currentUser(),
    getEffectiveContestState(contest),
  ]);

  const [isAdmin, isJudge, isBalloonRunner] = user
    ? await Promise.all([
        hasIcpcPermission(user, "icpc.manage", contest.id),
        hasIcpcPermission(user, "icpc.judge", contest.id),
        hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
      ])
    : [false, false, false];

  const isStaff = isAdmin || isJudge;

  // Fast path: staff or explicitly granted emails don't need participant lookups.
  // Balloon staff are intentionally excluded from the frozen fast path so Blind Hour cannot be bypassed.
  if (
    canAccessIcpcExport(policy, {
      isAdmin,
      isJudge,
      isBalloonRunner: false,
      isParticipant: false,
      userEmail: user?.email ?? null,
      contestStatus: effective.status,
      isFrozen: true, // force staff/granted-email path only
    })
  ) {
    return { allowed: true, isStaff, policy };
  }

  // Non-staff post-contest path: short-circuit immediately while running/scheduled or frozen
  // so unauthenticated hits during a live contest never amplify into DB or DOMjudge lookups.
  const canTryPostEnd =
    policy.allowPublicAfterEnd ||
    policy.allowParticipantsAfterEnd ||
    (isBalloonRunner && policy.allowBalloonRunners);
  const isPubliclyOver =
    (effective.status === "ended" || effective.status === "archived") &&
    !effective.isEffectivelyFrozen;
  if (!canTryPostEnd || !isPubliclyOver) {
    return { allowed: false, isStaff: false, policy };
  }

  const actor =
    policy.allowParticipantsAfterEnd &&
    !policy.allowPublicAfterEnd &&
    !(isBalloonRunner && policy.allowBalloonRunners)
      ? await resolveIcpcApiActor(request, contest.id)
      : null;

  const allowed = canAccessIcpcExport(policy, {
    isAdmin: false,
    isJudge: false,
    isBalloonRunner,
    isParticipant: Boolean(actor?.teamId),
    userEmail: user?.email ?? null,
    contestStatus: effective.status,
    isFrozen: false,
  });

  return { allowed, isStaff: false, policy };
}

export async function loadIcpcExportBundle(
  contest: ContestRow,
  filters: ExportFilterOptions,
): Promise<{ ok: true; data: StructuredExportInput } | { ok: false; error: string }> {
  const nativeBacked = isNativeBackedContest(contest.judgeBackend);
  const [effective, problems, rawTeams] = await Promise.all([
    getEffectiveContestState(contest),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        judgingMode: icpcProblems.judgingMode,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        category: icpcTeams.category,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        penaltyAdjustmentMin: icpcTeams.penaltyAdjustmentMin,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
  ]);

  const filteredRawTeams = filterExportTeams(rawTeams, filters);
  const filteredTeams: ExportTeamInput[] = filteredRawTeams.map((t) => ({
    id: t.id,
    teamKey: nativeBacked ? t.id : (t.domjudgeTeamId ?? t.id),
    name: t.name,
    affiliation: t.affiliation,
    category: t.category,
    isDisqualified: t.isDisqualified,
    penaltyAdjustmentMin: t.penaltyAdjustmentMin,
  }));

  const teamById = new Map(filteredTeams.map((t) => [t.id, t]));
  const teamByKey = new Map(filteredTeams.map((t) => [t.teamKey, t]));
  const problemLetterById = new Map(problems.map((p) => [p.id, p.letter]));
  const problemLetterByDjId = new Map(
    problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p.letter]),
  );
  const problemModeByDjId = new Map(
    problems
      .filter((p) => p.domjudgeProblemId)
      .map((p) => [p.domjudgeProblemId!, resolveProblemJudgingMode(contest.judgingMode, p.judgingMode)]),
  );

  const durationMin = Math.max(
    1,
    Math.round((effective.endsAtMs - effective.startsAtMs) / 60_000),
  );

  let submissions: GhostSubmissionInput[] = [];
  let standings: ExportStandingRow[] = [];

  if (nativeBacked) {
    const rawSubs = await db
      .select({
        id: icpcSubmissions.id,
        teamId: icpcSubmissions.teamId,
        problemId: icpcSubmissions.problemId,
        submittedAt: icpcSubmissions.submittedAt,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
      })
      .from(icpcSubmissions)
      .where(eq(icpcSubmissions.contestId, contest.id))
      .orderBy(asc(icpcSubmissions.submittedAt));

    const verdicts = new Map<string, string>();
    const inWindowBoardSubs: Array<{
      id: string;
      teamDjId: string;
      problemDjId: string;
      timeIso: string;
    }> = [];

    for (const sub of rawSubs) {
      if (!sub.teamId) continue;
      const letter = problemLetterById.get(sub.problemId);
      const team = teamById.get(sub.teamId);
      if (!letter || !team) continue;
      const subTimeMs = sub.submittedAt.getTime();
      if (!Number.isFinite(subTimeMs) || subTimeMs < effective.startsAtMs || subTimeMs >= effective.endsAtMs) {
        continue;
      }
      const normVerdict = sub.effectiveVerdict?.trim().toUpperCase() ?? "";
      const isPending = !normVerdict || isAutoPendingVerdict(normVerdict) || normVerdict === "AWAITING_REVIEW";
      const finalVerdict = isPending ? null : normVerdict;
      if (finalVerdict) verdicts.set(sub.id, finalVerdict);

      const timeSec = Math.max(0, Math.floor((subTimeMs - effective.startsAtMs) / 1000));
      submissions.push({
        id: sub.id,
        teamKey: team.teamKey,
        problemLetter: letter,
        timeSec,
        verdict: finalVerdict,
      });
      inWindowBoardSubs.push({
        id: sub.id,
        teamDjId: sub.teamId,
        problemDjId: sub.problemId,
        timeIso: sub.submittedAt.toISOString(),
      });
    }

    const computedRows = computeContestScoreboard({
      submissions: inWindowBoardSubs,
      verdicts,
      problems: problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        domjudgeProblemId: p.id,
      })),
      teams: filteredRawTeams.map((t) => ({
        ...t,
        domjudgeTeamId: t.id,
      })),
      contestStartsAtMs: effective.startsAtMs,
      contestEndsAtMs: effective.endsAtMs,
      freezeCutoffMs: null,
      publicOnly: false,
      actorTeamId: null,
    });

    standings = computedRows
      .map((r): ExportStandingRow | null => {
        const team = teamById.get(r.teamId);
        if (!team) return null;
        return {
          rank: r.isDisqualified ? 0 : r.rank,
          teamKey: team.teamKey,
          teamName: team.name,
          affiliation: team.affiliation,
          category: team.category,
          isDisqualified: team.isDisqualified,
          solved: r.solved,
          penalty: r.penalty,
        };
      })
      .filter((row): row is ExportStandingRow => row !== null);
  } else {
    const dj = getDomjudgeClient();
    if (dj && contest.domjudgeContestId) {
      try {
        // Honor Arena's per-problem judging mode (`auto_manual` uses published judge reviews; `auto` uses DOMjudge judgements)
        const modeSummary = summarizeContestJudgingModes(contest.judgingMode, problems);
        const needManual = modeSummary.hasManual || contest.judgingMode === "auto_manual";
        const needAuto = modeSummary.hasAuto || contest.judgingMode === "auto";
        const manualVerdicts = new Map<string, string>();
        const autoVerdicts = new Map<string, string>();
        const [djSubs] = await Promise.all([
          dj.listSubmissionsCached(contest.domjudgeContestId, 10_000),
          needManual
            ? db
                .select({
                  domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
                  verdict: icpcSubmissionReviews.verdict,
                })
                .from(icpcSubmissionReviews)
                .where(eq(icpcSubmissionReviews.contestId, contest.id))
                .then((rows) => {
                  for (const r of rows) manualVerdicts.set(r.domjudgeSubmissionId, r.verdict);
                })
            : Promise.resolve(),
          needAuto
            ? dj.listJudgementsCached(contest.domjudgeContestId, 10_000).then((djJudgements) => {
                const latest = latestJudgementsBySubmission(djJudgements);
                for (const [subId, j] of latest) autoVerdicts.set(subId, j.verdict);
              })
            : Promise.resolve(),
        ]);

        const verdicts = new Map<string, string>();
        for (const sub of djSubs) {
          const mode = problemModeByDjId.get(sub.problem_id) ?? contest.judgingMode;
          const v = mode === "auto_manual" ? manualVerdicts.get(sub.id) : autoVerdicts.get(sub.id);
          if (v) verdicts.set(sub.id, v);
        }

        submissions = djSubs
          .map((sub) => {
            const letter = problemLetterByDjId.get(sub.problem_id);
            const timeSec = parseContestTimeSec(sub.contest_time);
            if (!letter || timeSec === null || !teamByKey.has(sub.team_id)) return null;
            // Restrict to Arena's authoritative [startsAtMs, endsAtMs] window (excluding pre-contest & headroom runs)
            const subTimeMs = Date.parse(sub.time);
            if (!Number.isFinite(subTimeMs) || subTimeMs < effective.startsAtMs || subTimeMs > effective.endsAtMs) {
              return null;
            }
            const v = verdicts.get(sub.id) ?? null;
            return {
              id: sub.id,
              teamKey: sub.team_id,
              problemLetter: letter,
              timeSec,
              verdict: v && v !== "PENDING" ? v : null,
            };
          })
          .filter((s): s is GhostSubmissionInput => s !== null);

        const computedRows = computeContestScoreboard({
          submissions: djSubs.map((s) => ({
            id: s.id,
            teamDjId: s.team_id,
            problemDjId: s.problem_id,
            timeIso: s.time,
          })),
          verdicts,
          problems: problems.map((p) => ({
            id: p.id,
            letter: p.letter,
            domjudgeProblemId: p.domjudgeProblemId,
          })),
          teams: filteredRawTeams,
          contestStartsAtMs: effective.startsAtMs,
          contestEndsAtMs: effective.endsAtMs,
          freezeCutoffMs: null,
          publicOnly: false,
          actorTeamId: null,
        });

        standings = computedRows
          .map((r): ExportStandingRow | null => {
            const team = teamById.get(r.teamId);
            if (!team) return null;
            return {
              rank: r.isDisqualified ? 0 : r.rank,
              teamKey: team.teamKey,
              teamName: team.name,
              affiliation: team.affiliation,
              category: team.category,
              isDisqualified: team.isDisqualified,
              solved: r.solved,
              penalty: r.penalty,
            };
          })
          .filter((row): row is ExportStandingRow => row !== null);
      } catch (err) {
        console.error("[icpc/export] failed to fetch DOMjudge data:", (err as Error).message);
        return { ok: false, error: "Could not load submissions & standings from DOMjudge." };
      }
    }
  }

  return {
    ok: true,
    data: {
      contestSlug: contest.slug,
      contestTitle: contest.title,
      status: effective.status,
      isFrozen: effective.isEffectivelyFrozen,
      startsAtIso: contest.startsAt.toISOString(),
      endsAtIso: new Date(effective.endsAtMs).toISOString(),
      durationMin,
      filters,
      problems: problems.map((p) => ({ letter: p.letter, title: p.title })),
      teams: filteredTeams,
      standings,
      submissions,
    },
  };
}

/**
 * Build an authoritative ICPC CLICS 2023-06 Event Feed (`.ndjson`) directly from Arena Postgres
 * for Native & Shadow contests (compatible with official ICPC Tools Resolver and `tools/resolver/`).
 */
export async function loadNativeClicsEventFeed(
  contest: ContestRow,
  filters: ExportFilterOptions,
): Promise<string> {
  const { buildClicsEventFeedNdjson } = await import("./icpc-clics-export");
  const [effective, problems, rawTeams, rawSubs] = await Promise.all([
    getEffectiveContestState(contest),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        balloonColor: icpcProblems.balloonColor,
        timeLimitMs: icpcProblems.timeLimitMs,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        category: icpcTeams.category,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
    db
      .select({
        id: icpcSubmissions.id,
        teamId: icpcSubmissions.teamId,
        problemId: icpcSubmissions.problemId,
        language: icpcSubmissions.language,
        submittedAt: icpcSubmissions.submittedAt,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
        manualAt: icpcSubmissions.manualAt,
      })
      .from(icpcSubmissions)
      .where(eq(icpcSubmissions.contestId, contest.id))
      .orderBy(asc(icpcSubmissions.submittedAt)),
  ]);

  const filteredTeams = filterExportTeams(rawTeams, filters);
  return buildClicsEventFeedNdjson({
    contestId: contest.id,
    contestSlug: contest.slug,
    contestTitle: contest.title,
    status: effective.status,
    startsAtMs: effective.startsAtMs,
    endsAtMs: effective.endsAtMs,
    freezeStartsAtMs: effective.freezeStartsAtMs,
    isFrozen: effective.isEffectivelyFrozen,
    penaltyTimeMin: 20,
    problems,
    teams: filteredTeams,
    submissions: rawSubs
      .filter((s): s is typeof s & { teamId: string } => Boolean(s.teamId))
      .map((s) => ({
        id: s.id,
        teamId: s.teamId,
        problemId: s.problemId,
        language: s.language,
        submittedAtMs: s.submittedAt.getTime(),
        verdict: s.effectiveVerdict,
        judgedAtMs: s.manualAt ? s.manualAt.getTime() : null,
        maxRunTimeMs: s.maxRunTimeMs,
      })),
  });
}
