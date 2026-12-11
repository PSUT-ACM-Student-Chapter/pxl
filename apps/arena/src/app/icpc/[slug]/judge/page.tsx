import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { JudgeConsoleClient, type JudgeClarRow, type JudgeSubRow } from "./JudgeConsoleClient";

export const metadata: Metadata = { title: "ICPC Judge Console · PXL Arena" };

export default async function IcpcJudgePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) notFound();

  const [problems, teams, canManage, canBalloons] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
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
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
  ]);

  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));
  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));

  let clarifications: JudgeClarRow[] = [];
  let submissions: JudgeSubRow[] = [];
  let domjudgeOffline = false;

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    domjudgeOffline = true;
  } else {
    try {
      const [clars, subs, judgements] = await Promise.all([
        dj.listClarificationsCached(contest.domjudgeContestId, 4_000),
        dj.listSubmissionsCached(contest.domjudgeContestId, 3_000),
        dj.listJudgementsCached(contest.domjudgeContestId, 3_000),
      ]);

      const repliedToIds = new Set(
        clars
          .filter((x) => x.from_team_id === null && x.reply_to_id)
          .map((x) => x.reply_to_id!),
      );

      clarifications = [...clars]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .map((c) => {
          const prob = c.problem_id ? probByDjId.get(c.problem_id) : null;
          return {
            id: c.id,
            fromTeamDjId: c.from_team_id,
            fromTeamName: c.from_team_id ? (teamByDjId.get(c.from_team_id)?.name ?? `Team ${c.from_team_id}`) : null,
            toTeamDjId: c.to_team_id,
            toTeamName: c.to_team_id ? (teamByDjId.get(c.to_team_id)?.name ?? `Team ${c.to_team_id}`) : null,
            problemId: prob?.id ?? null,
            problemLetter: prob?.letter ?? null,
            text: c.text,
            contestTime: c.contest_time,
            answered: Boolean(c.answered) || repliedToIds.has(c.id),
          };
        });

      const latestBySub = latestJudgementsBySubmission(judgements);

      submissions = [...subs]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .slice(0, 150)
        .map((s) => {
          const team = teamByDjId.get(s.team_id);
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          return {
            id: s.id,
            teamName: team?.name ?? `Team ${s.team_id}`,
            lab: team?.lab ?? null,
            seat: team?.seat ?? null,
            problemLetter: prob?.letter ?? "?",
            language: s.language_id,
            verdict: j?.verdict ?? "PENDING",
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time,
          };
        });
    } catch {
      domjudgeOffline = true;
    }
  }

  return (
    <JudgeConsoleClient
      contest={{ slug: contest.slug, title: contest.title }}
      canManage={canManage}
      canBalloons={canBalloons}
      domjudgeOffline={domjudgeOffline}
      problems={problems.map((p) => ({ id: p.id, letter: p.letter, title: p.title }))}
      clarifications={clarifications}
      submissions={submissions}
    />
  );
}
