import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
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
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) notFound();

  const [canManage, canBalloons] = await Promise.all([
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
  ]);

  const [data, serverNowMs, rawJudgeNotes] = await Promise.all([
    loadJudgeConsoleData(contest, { canManage }),
    serverNow(),
    getKv(judgeNotesKvKey(contest.id)),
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
      currentUserId={user.id}
      canManage={canManage}
      canBalloons={canBalloons}
      pushPublicKey={vapidPublicKey()}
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
