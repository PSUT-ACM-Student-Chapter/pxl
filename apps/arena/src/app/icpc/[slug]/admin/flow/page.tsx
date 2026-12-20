import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getContestStudioData, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { dateTimeFmt } from "@/components/format";
import { loadDomjudgeHealth } from "../domjudge-health";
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

  const [data, domjudge, effective, prodDeployPause] = await Promise.all([
    getContestStudioData(contest.id, { includeForms: false }),
    loadDomjudgeHealth(contest.domjudgeContestId, contest.status, false),
    getEffectiveContestState(contest),
    user.isAdmin ? getProdDeployPauseState().catch(() => null) : Promise.resolve(null),
  ]);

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
        startsAtIso: contest.startsAt.toISOString(),
        endsAtIso: contest.endsAt.toISOString(),
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
        endsAtLabel: dateTimeFmt.format(contest.endsAt),
      }}
      problems={data.problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        domjudgeProblemId: p.domjudgeProblemId ?? null,
        hasStatementPdf: Boolean(p.statementPath),
        solutions: p.solutions.map((s) => ({
          id: s.id,
          name: s.name,
          expectedVerdict: s.expectedVerdict,
          lastVerdict: s.lastVerdict,
        })),
      }))}
      teams={data.teams.map((t) => ({
        id: t.id,
        name: t.name,
        lab: t.lab,
        seat: t.seat,
        domjudgeTeamId: t.domjudgeTeamId,
        lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
      }))}
      balloonSummary={data.balloonSummary}
      domjudge={domjudge}
      serverNowMs={effective.nowMs}
      prodDeployPaused={Boolean(prodDeployPause?.paused)}
    />
  );
}
