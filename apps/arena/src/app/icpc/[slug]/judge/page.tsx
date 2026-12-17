import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { serverNow } from "@/lib/clock";
import { getIcpcContestBySlug } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import { listPendingJudgeRequests } from "@/lib/icpc-judge-invite";
import {
  getContestSubmissionHandlers,
  judgeNotesKvKey,
  parseJudgeHandoffNotes,
} from "@/lib/icpc-judge-presence";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { getKv } from "@/lib/kv";
import { vapidPublicKey } from "@/lib/web-push";
import { JudgeConsoleClient } from "./JudgeConsoleClient";

export const metadata: Metadata = { title: "ICPC Judge Console · PXL Arena" };

export default async function IcpcJudgePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const actor = await resolveIcpcJudgeActor(contest.id, { mode: "full" });
  if (!actor) notFound();

  const [data, serverNowMs, rawJudgeNotes, pendingJudgeRequests] = await Promise.all([
    loadJudgeConsoleData(contest, { canManage: actor.canManage }),
    serverNow(),
    getKv(judgeNotesKvKey(contest.id)),
    actor.canApproveJudges ? listPendingJudgeRequests(contest.id) : Promise.resolve([]),
  ]);

  return (
    <JudgeConsoleClient
      contest={{
        slug: contest.slug,
        title: contest.title,
        status: contest.status,
        judgingMode: contest.judgingMode,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
      }}
      currentUserId={actor.actorId}
      canManage={actor.canManage}
      canBalloons={actor.canBalloons}
      canApproveJudges={actor.canApproveJudges}
      canGrantDomjudge={actor.canGrantDomjudge}
      canOpenDomjudge={actor.canOpenDomjudge}
      isLabJudgePass={actor.kind === "seat"}
      judgeDisplayName={actor.displayName}
      initialPendingJudgeRequests={pendingJudgeRequests}
      pushPublicKey={actor.kind === "user" ? vapidPublicKey() : null}
      initialServerNowMs={serverNowMs}
      initialDomjudgeError={data.domjudgeError}
      problems={data.problems}
      teams={data.teams}
      initialThreads={data.threads}
      initialSubmissions={data.submissions}
      initialSubmissionHandlers={getContestSubmissionHandlers(contest.id)}
      initialJudgeNotes={parseJudgeHandoffNotes(rawJudgeNotes)}
      initialProblemHealth={data.problemHealth}
      initialDomjudgeHealth={data.domjudgeHealth}
      initialUnclaimedBalloonsCount={data.unclaimedBalloonsCount}
    />
  );
}
