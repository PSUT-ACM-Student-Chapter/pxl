import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { db, icpcTeamMembers, icpcTeams } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import {
  buildDefaultBlueprintsFromTeams,
  labBlueprintsKvKey,
  parseLabBlueprints,
} from "@/lib/icpc-seat-map";
import { listSeatMapTemplates } from "@/lib/icpc-seat-map-store";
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

  const membersByTeam = new Map<string, string[]>();
  if (teams.length > 0) {
    const memberRows = await db
      .select({
        teamId: icpcTeamMembers.teamId,
        displayName: icpcTeamMembers.displayName,
      })
      .from(icpcTeamMembers)
      .where(inArray(icpcTeamMembers.teamId, teams.map((t) => t.id)))
      .orderBy(asc(icpcTeamMembers.displayName));
    for (const m of memberRows) {
      const list = membersByTeam.get(m.teamId) ?? [];
      list.push(m.displayName);
      membersByTeam.set(m.teamId, list);
    }
  }

  return { rawBlueprints, teams, membersByTeam, serverNowMs: Date.now() };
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

  const [allowed, canManage, canManageGlobal, canRunBalloons, canManageBalloons] = await Promise.all([
    hasAnyIcpcPermission(
      user,
      ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
      contest.id,
    ),
    hasAnyIcpcPermission(user, ["icpc.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.manage"]),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.manage"], contest.id),
  ]);
  if (!allowed) notFound();

  const [{ rawBlueprints, teams, membersByTeam, serverNowMs }, seatMapTemplates] = await Promise.all([
    loadSeatMapInitialData(contest.id),
    canManage ? listSeatMapTemplates() : Promise.resolve([]),
  ]);

  const initialTeams = teams.map((t) => {
    const names = membersByTeam.get(t.id) ?? [];
    return {
      ...t,
      lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
      memberCount: Math.max(1, names.length),
      memberNames: names,
    };
  });

  const savedBlueprints = parseLabBlueprints(rawBlueprints);
  const initialBlueprints =
    savedBlueprints.length > 0 ? savedBlueprints : buildDefaultBlueprintsFromTeams(initialTeams);

  return (
    <SeatMapClient
      contest={{ slug: contest.slug, title: contest.title }}
      currentUserId={user.id}
      canManage={canManage}
      canManageGlobalTemplates={canManageGlobal}
      canRunBalloons={canRunBalloons}
      canManageBalloons={canManageBalloons}
      initialServerNowMs={serverNowMs}
      initialBlueprints={initialBlueprints}
      initialTeams={initialTeams}
      initialTemplates={seatMapTemplates}
    />
  );
}
