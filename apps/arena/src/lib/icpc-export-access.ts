import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams, type icpcContests } from "@/db";
import { currentUser } from "@/lib/auth";
import { hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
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
import { sortAndRankRows } from "./icpc-resolver";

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

/**
 * Determine whether DOMjudge has auto-frozen the contest without being thawed yet.
 * Fails closed (returns `true`) if DOMjudge is configured & linked but unreachable,
 * preventing premature frozen-standings leakage before the Closing Ceremony.
 */
async function isEffectivelyFrozenForPublic(contest: ContestRow): Promise<boolean> {
  if (contest.isFrozen) return true;
  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) return false;
  try {
    const state = await dj.getContestState(contest.domjudgeContestId, 3_000);
    return Boolean(state.frozen && !state.thawed);
  } catch {
    return true;
  }
}

export async function authorizeIcpcExport(
  request: Request,
  contest: ContestRow,
): Promise<{ allowed: boolean; isStaff: boolean; policy: IcpcExportPolicy }> {
  const [policy, user] = await Promise.all([
    getIcpcExportPolicy(contest.id),
    currentUser(),
  ]);

  const [isAdmin, isJudge, isBalloonRunner] = user
    ? await Promise.all([
        hasIcpcPermission(user, "icpc.manage", contest.id),
        hasIcpcPermission(user, "icpc.judge", contest.id),
        hasIcpcPermission(user, "icpc.balloons.run", contest.id),
      ])
    : [false, false, false];

  const isStaff = isAdmin || isJudge;

  // Fast path: staff or explicitly granted emails don't need DOMjudge state or participant lookups
  if (
    canAccessIcpcExport(policy, {
      isAdmin,
      isJudge,
      isBalloonRunner,
      isParticipant: false,
      userEmail: user?.email ?? null,
      contestStatus: contest.status,
      isFrozen: true, // force staff/granted-email path only
    })
  ) {
    return { allowed: true, isStaff, policy };
  }

  // Non-staff post-contest path: verify live DOMjudge freeze state (fail-closed)
  if (!policy.allowPublicAfterEnd && !policy.allowParticipantsAfterEnd) {
    return { allowed: false, isStaff: false, policy };
  }

  const [effectivelyFrozen, actor] = await Promise.all([
    isEffectivelyFrozenForPublic(contest),
    policy.allowParticipantsAfterEnd && !policy.allowPublicAfterEnd
      ? resolveIcpcApiActor(request, contest.id)
      : Promise.resolve(null),
  ]);

  const allowed = canAccessIcpcExport(policy, {
    isAdmin: false,
    isJudge: false,
    isBalloonRunner: false,
    isParticipant: Boolean(actor?.teamId),
    userEmail: user?.email ?? null,
    contestStatus: contest.status,
    isFrozen: effectivelyFrozen,
  });

  return { allowed, isStaff: false, policy };
}

export async function loadIcpcExportBundle(
  contest: ContestRow,
  filters: ExportFilterOptions,
): Promise<{ ok: true; data: StructuredExportInput } | { ok: false; error: string }> {
  const [problems, rawTeams] = await Promise.all([
    db
      .select({
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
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

  const filteredTeams: ExportTeamInput[] = filterExportTeams(rawTeams, filters).map((t) => ({
    id: t.id,
    teamKey: t.domjudgeTeamId ?? t.id,
    name: t.name,
    affiliation: t.affiliation,
    category: t.category,
    isDisqualified: t.isDisqualified,
    penaltyAdjustmentMin: t.penaltyAdjustmentMin,
  }));

  const teamByKey = new Map(filteredTeams.map((t) => [t.teamKey, t]));
  const problemLetterByDjId = new Map(
    problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p.letter]),
  );

  const durationMin = Math.max(
    1,
    Math.round((contest.endsAt.getTime() - contest.startsAt.getTime()) / 60_000),
  );

  let submissions: GhostSubmissionInput[] = [];
  let standings: ExportStandingRow[] = [];

  const dj = getDomjudgeClient();
  if (dj && contest.domjudgeContestId) {
    try {
      const [djSubs, djJudgements, djBoard] = await Promise.all([
        dj.listSubmissionsCached(contest.domjudgeContestId, 10_000),
        dj.listJudgementsCached(contest.domjudgeContestId, 10_000),
        dj.getScoreboardCached(contest.domjudgeContestId, { publicOnly: false, ttlMs: 5_000 }),
      ]);

      const latest = latestJudgementsBySubmission(djJudgements);

      submissions = djSubs
        .map((sub) => {
          const letter = problemLetterByDjId.get(sub.problem_id);
          const timeSec = parseContestTimeSec(sub.contest_time);
          if (!letter || timeSec === null || !teamByKey.has(sub.team_id)) return null;
          const j = latest.get(sub.id);
          return {
            id: sub.id,
            teamKey: sub.team_id,
            problemLetter: letter,
            timeSec,
            verdict: j && j.verdict !== "PENDING" ? j.verdict : null,
          };
        })
        .filter((s): s is GhostSubmissionInput => s !== null);

      const eligibleStandings: ExportStandingRow[] = [];
      const disqualifiedStandings: ExportStandingRow[] = [];
      for (const r of djBoard.rows) {
        const team = teamByKey.get(r.team_id);
        if (!team) continue;
        const row: ExportStandingRow = {
          rank: r.rank,
          teamKey: team.teamKey,
          teamName: team.name,
          affiliation: team.affiliation,
          category: team.category,
          isDisqualified: team.isDisqualified,
          solved: r.score.num_solved,
          penalty: Math.max(0, r.score.total_time + (team.penaltyAdjustmentMin ?? 0)),
        };
        if (team.isDisqualified) disqualifiedStandings.push({ ...row, rank: 0 });
        else eligibleStandings.push(row);
      }

      standings = [
        ...sortAndRankRows(eligibleStandings),
        ...disqualifiedStandings.sort((a, b) => a.teamName.localeCompare(b.teamName)),
      ];
    } catch (err) {
      console.error("[icpc/export] failed to fetch DOMjudge data:", (err as Error).message);
      return { ok: false, error: "Could not load submissions & standings from DOMjudge." };
    }
  }

  return {
    ok: true,
    data: {
      contestSlug: contest.slug,
      contestTitle: contest.title,
      status: contest.status,
      isFrozen: contest.isFrozen,
      startsAtIso: contest.startsAt.toISOString(),
      endsAtIso: contest.endsAt.toISOString(),
      durationMin,
      filters,
      problems: problems.map((p) => ({ letter: p.letter, title: p.title })),
      teams: filteredTeams,
      standings,
      submissions,
    },
  };
}
