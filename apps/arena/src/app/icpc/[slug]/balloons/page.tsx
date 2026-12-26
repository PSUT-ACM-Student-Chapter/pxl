import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import {
  getCachedRunnerInviteConfig,
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
  UUID_RE,
} from "@/lib/icpc";
import {
  computeNextFreezeBoundaryMs,
  getIcpcBalloonBusEpoch,
  getIcpcBalloonVersion,
  shouldSyncBalloonsFromDomjudge,
} from "@/lib/icpc-balloon-events";
import { getBalloonQueuePageData, syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { prepareRunnerInviteForViewer } from "@/lib/icpc-runner-invite";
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

  const {
    canRun,
    canManageBalloons: canManage,
    canManageContest: canAdminStudio,
    canManageQr,
  } = await getIcpcBalloonPermissions(user, contest.id);
  if (!canRun && !canManage) notFound();

  const effective = await getEffectiveContestState(contest);
  const heldForFreeze = effective.isEffectivelyFrozen;
  const needsDomjudgeSync = shouldSyncBalloonsFromDomjudge(contest, false);
  if (shouldSyncBalloonsFromDomjudge(contest, heldForFreeze)) {
    await syncBalloonsFromDomjudge(contest.id).catch(() => ({
      added: 0,
      heldForFreeze,
    }));
  }
  const [data, rawBlueprints, rawRunnerInviteConfig, origin] = await Promise.all([
    getBalloonQueuePageData(contest.id),
    getKv(labBlueprintsKvKey(contest.id)),
    getCachedRunnerInviteConfig(contest.id),
    baseUrl(),
  ]);
  const nowMs = currentServerMs();
  const initialNextFreezeBoundaryMs = computeNextFreezeBoundaryMs(
    effective.freezeStartsAtMs,
    effective.endsAtMs,
    nowMs,
  );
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
  const { runnerInvite: initialRunnerInvite, runnerShareRef: initialRunnerShareRef } =
    prepareRunnerInviteForViewer(
      contest.id,
      rawRunnerInviteConfig,
      user.id,
      { canManage: canManageQr, canRun },
      nowMs,
    );

  return (
    <BalloonRunnerClient
      contest={{ slug: contest.slug, title: contest.title }}
      baseUrl={origin.replace(/\/+$/, "")}
      currentUserId={user.id}
      canManage={canManage}
      canManageQr={canManageQr}
      canRun={canRun}
      canAdminStudio={canAdminStudio}
      pushPublicKey={pushConfigured() ? vapidPublicKey() : null}
      initialBalloons={data.balloons}
      initialHeldForFreeze={heldForFreeze}
      initialNextFreezeBoundaryMs={initialNextFreezeBoundaryMs}
      needsDomjudgeSync={needsDomjudgeSync}
      initialEpoch={getIcpcBalloonBusEpoch()}
      initialVersion={getIcpcBalloonVersion(contest.id)}
      initialServerNowMs={nowMs}
      initialPendingPrintCount={data.pendingPrintCount}
      initialPendingPrintsByLab={data.pendingPrintsByLab}
      initialLab={query.lab?.trim().slice(0, 64) || null}
      initialDeskTeam={scannedDeskTeam}
      initialRunnerInvite={initialRunnerInvite}
      initialRunnerShareRef={initialRunnerShareRef}
      teams={canManage ? data.teams : []}
      problems={canManage ? data.problems : []}
      labBlueprints={labBlueprints}
      allLabs={allLabs}
    />
  );
}
