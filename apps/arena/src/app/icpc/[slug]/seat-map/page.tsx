import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import {
  buildDefaultBlueprintsFromTeams,
  labBlueprintsKvKey,
  parseLabBlueprints,
} from "@/lib/icpc-seat-map";
import { getKv } from "@/lib/kv";
import { SeatMapClient } from "./SeatMapClient";

export const metadata: Metadata = { title: "Visual Lab Seat Map · PXL Arena" };

async function loadSeatMapInitialData(contestId: string) {
  const [rawBlueprints, teams] = await Promise.all([
    getKv(labBlueprintsKvKey(contestId)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        category: icpcTeams.category,
        lastSeenAt: icpcTeams.lastSeenAt,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contestId))
      .orderBy(asc(icpcTeams.name)),
  ]);
  return { rawBlueprints, teams, serverNowMs: Date.now() };
}

export default async function IcpcSeatMapPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const [allowed, canManage, canRunBalloons, canManageBalloons] = await Promise.all([
    hasAnyIcpcPermission(
      user,
      ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
      contest.id,
    ),
    hasAnyIcpcPermission(user, ["icpc.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.manage"], contest.id),
  ]);
  if (!allowed) notFound();

  const { rawBlueprints, teams, serverNowMs } = await loadSeatMapInitialData(contest.id);

  const initialTeams = teams.map((t) => ({
    ...t,
    lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
  }));

  const savedBlueprints = parseLabBlueprints(rawBlueprints);
  const initialBlueprints =
    savedBlueprints.length > 0 ? savedBlueprints : buildDefaultBlueprintsFromTeams(initialTeams);

  return (
    <SeatMapClient
      contest={{ slug: contest.slug, title: contest.title }}
      currentUserId={user.id}
      canManage={canManage}
      canRunBalloons={canRunBalloons}
      canManageBalloons={canManageBalloons}
      initialServerNowMs={serverNowMs}
      initialBlueprints={initialBlueprints}
      initialTeams={initialTeams}
    />
  );
}
