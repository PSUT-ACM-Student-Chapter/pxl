import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { labBlueprintsKvKey, parseLabBlueprints } from "@/lib/icpc-seat-map";
import { getKv } from "@/lib/kv";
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

  const syncRes = await syncBalloonsFromDomjudge(contest.id).catch(() => ({
    added: 0,
    heldForFreeze: false,
  }));
  const [data, rawBlueprints] = await Promise.all([
    getBalloonQueuePageData(contest.id),
    getKv(labBlueprintsKvKey(contest.id)),
  ]);
  const labBlueprints = parseLabBlueprints(rawBlueprints);
  const allLabs = Array.from(
    new Set([
      ...labBlueprints.map((l) => l.name),
      ...data.teams.map((t) => t.lab?.trim()).filter((x): x is string => Boolean(x)),
    ]),
  ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return (
    <BalloonRunnerClient
      contest={{ slug: contest.slug, title: contest.title }}
      currentUserId={user.id}
      canManage={canManage}
      canAdminStudio={canAdminStudio}
      pushPublicKey={vapidPublicKey()}
      initialBalloons={data.balloons}
      initialHeldForFreeze={Boolean(syncRes.heldForFreeze)}
      teams={canManage ? data.teams : []}
      problems={canManage ? data.problems : []}
      labBlueprints={labBlueprints}
      allLabs={allLabs}
    />
  );
}
