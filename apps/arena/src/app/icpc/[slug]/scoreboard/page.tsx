import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { blindHourKvKey, parseBlindHourPolicy } from "@/lib/icpc-blind-hour";
import { getActiveIcpcJudgeSeat } from "@/lib/icpc-judge-invite";
import { verifyProjectorKey } from "@/lib/icpc-projector";
import { parseStandingsPolicy, parseStandingsScopeParam, standingsPolicyKvKey } from "@/lib/icpc-standings-policy";
import { getKv } from "@/lib/kv";
import { ProjectorScoreboardClient } from "./ProjectorScoreboardClient";

export const metadata: Metadata = { title: "Projector Scoreboard · PXL Arena" };

export default async function IcpcProjectorScoreboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ key?: string; scope?: string }>;
}) {
  const { slug } = await params;
  const { key, scope: rawScope } = await searchParams;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const keyValid = verifyProjectorKey(contest.projectorKey, key);
  let canOpenResolver = false;
  let canManageFreeze = false;
  let isStaffViewer = false;
  if (!keyValid) {
    const [user, labJudgeSeat] = await Promise.all([
      currentUser(),
      getActiveIcpcJudgeSeat(contest.id),
    ]);
    const [canViewBoard, isUnfrozenStaff, canOpenResolverPerm, canManage] = await Promise.all([
      hasAnyIcpcPermission(
        user,
        ["icpc.manage", "icpc.judge", "icpc.problems.edit", "icpc.balloons.run", "icpc.balloons.manage"],
        contest.id,
      ),
      hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge", "icpc.problems.edit"], contest.id),
      hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id),
      hasAnyIcpcPermission(user, ["icpc.manage"], contest.id),
    ]);
    if (!canViewBoard && !labJudgeSeat) notFound();
    isStaffViewer = isUnfrozenStaff || Boolean(labJudgeSeat);
    canOpenResolver = canOpenResolverPerm;
    canManageFreeze = canManage;
  }

  const [rawBlindHour, rawStandingsPolicy, origin] = await Promise.all([
    getKv(blindHourKvKey(contest.id)),
    getKv(standingsPolicyKvKey(contest.id)),
    baseUrl(),
  ]);
  const blindHourPolicy = parseBlindHourPolicy(rawBlindHour);
  const standingsPolicy = parseStandingsPolicy(rawStandingsPolicy);
  const initialScope = parseStandingsScopeParam(rawScope) ?? standingsPolicy.projectorDefaultScope;
  const cleanOrigin = origin.replace(/\/+$/, "");
  const seatMapUrl = `${cleanOrigin}/icpc/${encodeURIComponent(contest.slug)}/seat-map`;
  const contestHubUrl = `${cleanOrigin}/c/${encodeURIComponent(contest.shortCode)}`;

  return (
    <ProjectorScoreboardClient
      slug={contest.slug}
      title={contest.title}
      projectorKey={keyValid ? (key ?? null) : null}
      canOpenResolver={canOpenResolver}
      canManageFreeze={canManageFreeze}
      isStaffViewer={isStaffViewer}
      initialStatus={contest.status}
      initialFrozen={contest.isFrozen}
      initialRequireUnfreezeApproval={blindHourPolicy.requireUnfreezeApproval}
      initialScope={initialScope}
      freezeMinutesBeforeEnd={contest.freezeMinutesBeforeEnd}
      startsAt={contest.startsAt.toISOString()}
      endsAt={contest.endsAt.toISOString()}
      seatMapUrl={seatMapUrl}
      contestHubUrl={contestHubUrl}
    />
  );
}
