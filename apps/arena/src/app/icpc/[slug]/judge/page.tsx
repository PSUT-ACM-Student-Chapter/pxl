import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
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

  const data = await loadJudgeConsoleData(contest, { canManage });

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
      initialDomjudgeError={data.domjudgeError}
      problems={data.problems}
      initialThreads={data.threads}
      initialSubmissions={data.submissions}
      initialUnclaimedBalloonsCount={data.unclaimedBalloonsCount}
    />
  );
}
