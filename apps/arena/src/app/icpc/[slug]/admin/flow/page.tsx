import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, count, eq, inArray } from "drizzle-orm";
import { db, icpcBalloons, icpcProblems, icpcProblemSolutions, icpcTeams } from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { shouldPollDomjudgeForBackend } from "@/lib/icpc-studio-sections";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { dateTimeFmt } from "@/components/format";
import { createIdleDomjudgeHealth, loadDomjudgeHealth } from "../domjudge-health";
import { ContestFlowPageClient } from "./ContestFlowPageClient";

export const metadata: Metadata = { title: "Contest Flow & Runbook · PXL Arena" };

export default async function IcpcAdminFlowPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const effective = await getEffectiveContestState(contest);
  const pollDomjudgeNow = shouldPollDomjudgeForBackend(contest.judgeBackend);

  const [problemRows, teamRows, balloonGroups, domjudge, prodDeployPause] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        manifestSha256: icpcProblems.manifestSha256,
        judgeSpecHash: icpcProblems.judgeSpecHash,
        statementPath: icpcProblems.statementPath,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        lastSeenAt: icpcTeams.lastSeenAt,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id))
      .orderBy(asc(icpcTeams.lab), asc(icpcTeams.seat), asc(icpcTeams.name)),
    db
      .select({ status: icpcBalloons.status, n: count() })
      .from(icpcBalloons)
      .where(eq(icpcBalloons.contestId, contest.id))
      .groupBy(icpcBalloons.status),
    pollDomjudgeNow
      ? loadDomjudgeHealth(contest.domjudgeContestId, effective.status, false)
      : Promise.resolve(createIdleDomjudgeHealth(Boolean(getDomjudgeClient()), contest.domjudgeContestId)),
    effective.status === "scheduled" || effective.status === "running"
      ? getProdDeployPauseState().catch(() => null)
      : Promise.resolve(null),
  ]);

  const problemIds = problemRows.map((p) => p.id);
  const solutionRows =
    problemIds.length > 0
      ? await db
          .select({
            id: icpcProblemSolutions.id,
            problemId: icpcProblemSolutions.problemId,
            name: icpcProblemSolutions.name,
            expectedVerdict: icpcProblemSolutions.expectedVerdict,
            lastVerdict: icpcProblemSolutions.lastVerdict,
          })
          .from(icpcProblemSolutions)
          .where(inArray(icpcProblemSolutions.problemId, problemIds))
          .orderBy(asc(icpcProblemSolutions.name))
      : [];

  const solutionsByProblem = new Map<
    string,
    Array<{ id: string; name: string; expectedVerdict: string; lastVerdict: string | null }>
  >();
  for (const s of solutionRows) {
    const list = solutionsByProblem.get(s.problemId) ?? [];
    list.push({
      id: s.id,
      name: s.name,
      expectedVerdict: s.expectedVerdict,
      lastVerdict: s.lastVerdict,
    });
    solutionsByProblem.set(s.problemId, list);
  }

  const balloonSummary = { unclaimed: 0, claimed: 0, delivered: 0 };
  for (const row of balloonGroups) {
    if (row.status === "unclaimed") balloonSummary.unclaimed = Number(row.n);
    else if (row.status === "claimed") balloonSummary.claimed = Number(row.n);
    else if (row.status === "delivered") balloonSummary.delivered = Number(row.n);
  }

  const isEffectivelyFrozen =
    effective.isEffectivelyFrozen ||
    Boolean(domjudge.state?.frozen && !domjudge.state?.thawed);

  return (
    <ContestFlowPageClient
      contest={{
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        status: effective.status,
        isFrozen: contest.isFrozen,
        isEffectivelyFrozen,
        idePolicy: contest.idePolicy,
        submissionCooldownSec: contest.submissionCooldownSec,
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        projectorKey: contest.projectorKey ?? null,
        domjudgeContestId: contest.domjudgeContestId?.trim() || null,
        judgeBackend: contest.judgeBackend,
        startsAtIso: contest.startsAt.toISOString(),
        endsAtIso: contest.endsAt.toISOString(),
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
        endsAtLabel: dateTimeFmt.format(contest.endsAt),
      }}
      problems={problemRows.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        domjudgeProblemId: p.domjudgeProblemId ?? null,
        casReady: Boolean(p.manifestSha256 && p.judgeSpecHash),
        hasStatementPdf: Boolean(p.statementPath),
        solutions: solutionsByProblem.get(p.id) ?? [],
      }))}
      teams={teamRows.map((t) => ({
        id: t.id,
        name: t.name,
        lab: t.lab,
        seat: t.seat,
        domjudgeTeamId: t.domjudgeTeamId,
        lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
      }))}
      balloonSummary={balloonSummary}
      domjudge={{
        configured: domjudge.configured,
        ok: domjudge.ok,
        skipped: domjudge.skipped,
        activeJudgehosts: domjudge.activeJudgehosts,
        totalJudgehosts: domjudge.totalJudgehosts,
        pendingSubmissions: domjudge.pendingSubmissions,
        oldestPendingSec: domjudge.oldestPendingSec,
        telemetryError: domjudge.telemetryError,
        pressure: domjudge.pressure,
        contestLinkStatus: domjudge.contestLinkStatus,
        languages: domjudge.languages,
        state: domjudge.state,
      }}
      serverNowMs={effective.nowMs}
      prodDeployPaused={Boolean(prodDeployPause?.paused)}
      canPauseProdDeploys={Boolean(user.isAdmin && !isTestUser(user))}
    />
  );
}
