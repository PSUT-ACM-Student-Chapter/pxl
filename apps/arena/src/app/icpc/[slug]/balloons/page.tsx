import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { parseRunnerInviteConfig, runnerInviteKvKey } from "@/lib/icpc-runner-invite";
import { labBlueprintsKvKey, parseLabBlueprints } from "@/lib/icpc-seat-map";
import { getKv } from "@/lib/kv";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import { BalloonRunnerClient } from "./BalloonRunnerClient";

export const metadata: Metadata = { title: "Balloon Runner Queue · PXL Arena" };

function currentServerMs() {
  return Date.now();
}

export default async function IcpcBalloonsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lab?: string; desk?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const user = await currentUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  if (!user) {
    const returnParams = new URLSearchParams();
    if (query.desk?.trim()) returnParams.set("desk", query.desk.trim());
    if (query.lab?.trim()) returnParams.set("lab", query.lab.trim().slice(0, 64));
    const qs = returnParams.toString();
    const nextPath = `/icpc/${encodeURIComponent(contest.slug)}/balloons${qs ? `?${qs}` : ""}`;
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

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
  const [data, rawBlueprints, rawRunnerInvite, origin] = await Promise.all([
    getBalloonQueuePageData(contest.id),
    getKv(labBlueprintsKvKey(contest.id)),
    canManage ? getKv(runnerInviteKvKey(contest.id)) : Promise.resolve(null),
    baseUrl(),
  ]);
  const labBlueprints = parseLabBlueprints(rawBlueprints);
  const allLabs = Array.from(
    new Set([
      ...labBlueprints.map((l) => l.name),
      ...data.teams.map((t) => t.lab?.trim()).filter((x): x is string => Boolean(x)),
    ]),
  ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const initialDeskTeamId = query.desk && UUID_RE.test(query.desk) ? query.desk : null;
  const scannedDeskTeam = initialDeskTeamId
    ? data.teams.find((t) => t.id === initialDeskTeamId) ?? null
    : null;

  return (
    <BalloonRunnerClient
      contest={{ slug: contest.slug, title: contest.title }}
      baseUrl={origin.replace(/\/+$/, "")}
      currentUserId={user.id}
      canManage={canManage}
      canAdminStudio={canAdminStudio}
      pushPublicKey={pushConfigured() ? vapidPublicKey() : null}
      initialBalloons={data.balloons}
      initialHeldForFreeze={Boolean(syncRes.heldForFreeze)}
      initialServerNowMs={currentServerMs()}
      initialPendingPrintCount={data.pendingPrintCount}
      initialPendingPrintsByLab={data.pendingPrintsByLab}
      initialLab={query.lab?.trim().slice(0, 64) || null}
      initialDeskTeam={scannedDeskTeam}
      initialRunnerInvite={canManage ? parseRunnerInviteConfig(rawRunnerInvite) : null}
      teams={canManage ? data.teams : []}
      problems={canManage ? data.problems : []}
      labBlueprints={labBlueprints}
      allLabs={allLabs}
    />
  );
}
