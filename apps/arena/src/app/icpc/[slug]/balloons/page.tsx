import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { vapidPublicKey } from "@/lib/web-push";
import { BalloonRunnerClient } from "./BalloonRunnerClient";

export const metadata: Metadata = { title: "Balloon Runner Queue · PXL Arena" };

export default async function IcpcBalloonsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const [canRun, canManage, canAdminStudio] = await Promise.all([
    hasIcpcPermission(user, "icpc.balloons.run", contest.id),
    hasIcpcPermission(user, "icpc.balloons.manage", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canRun && !canManage) notFound();

  await syncBalloonsFromDomjudge(contest.id).catch(() => {});
  const data = await getBalloonQueuePageData(contest.id);

  return (
    <BalloonRunnerClient
      contest={{ slug: contest.slug, title: contest.title }}
      currentUserId={user.id}
      canManage={canManage}
      canAdminStudio={canAdminStudio}
      pushPublicKey={vapidPublicKey()}
      initialBalloons={data.balloons}
      teams={canManage ? data.teams : []}
      problems={canManage ? data.problems : []}
    />
  );
}
