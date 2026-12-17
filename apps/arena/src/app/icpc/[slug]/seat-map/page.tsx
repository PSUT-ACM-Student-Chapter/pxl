import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { db, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
} from "@/lib/icpc";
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
  const [user, teamSession, contest] = await Promise.all([
    currentUser(),
    getCurrentIcpcTeamSession(),
    getIcpcContestBySlug(slug),
  ]);
  if (!contest) notFound();

  let activeTeam: { id: string; name: string; lab: string | null; seat: string | null } | null = null;
  let hasTeamCookie = false;

  if (teamSession && teamSession.contestId === contest.id) {
    const [team] = await db
      .select({ id: icpcTeams.id, name: icpcTeams.name, lab: icpcTeams.lab, seat: icpcTeams.seat })
      .from(icpcTeams)
      .where(eq(icpcTeams.id, teamSession.teamId))
      .limit(1);
    if (team) {
      activeTeam = team;
      hasTeamCookie = true;
    }
  } else if (user) {
    activeTeam = await findOrLinkIcpcTeamForUser(contest.id, user);
  }

  const [staffAllowed, canManage, canManageGlobal, canRunBalloons, canManageBalloons] = user
    ? await Promise.all([
        hasAnyIcpcPermission(
          user,
          ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
          contest.id,
        ),
        hasAnyIcpcPermission(user, ["icpc.manage"], contest.id),
        hasAnyIcpcPermission(user, ["icpc.manage"]),
        hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
        hasAnyIcpcPermission(user, ["icpc.balloons.manage"], contest.id),
      ])
    : [false, false, false, false, false];

  // Respect contestant view when an admin signs in via lab team cookie (/c/[shortCode])
  const effectiveStaff = staffAllowed && !hasTeamCookie;
  const isParticipantView = !effectiveStaff && Boolean(activeTeam);
  if (!effectiveStaff && !isParticipantView) {
    if (contest.status === "draft") notFound();
    if (!user && !hasTeamCookie) {
      redirect(`/login?next=${encodeURIComponent(`/icpc/${contest.slug}/seat-map`)}`);
    }
    redirect(`/c/${encodeURIComponent(contest.shortCode)}`);
  }

  const [{ rawBlueprints, teams, membersByTeam, serverNowMs }, seatMapTemplates] = await Promise.all([
    loadSeatMapInitialData(contest.id),
    effectiveStaff && canManage ? listSeatMapTemplates() : Promise.resolve([]),
  ]);

  const initialTeams = isParticipantView
    ? teams
        .filter((t) => t.id === activeTeam?.id || Boolean(t.lab && t.seat))
        .map((t, idx) => {
          if (t.id === activeTeam?.id) {
            const names = membersByTeam.get(t.id) ?? [];
            return {
              ...t,
              lastSeenAt: null,
              memberCount: Math.max(1, names.length),
              memberNames: names,
            };
          }
          return {
            id: `occupied-${idx}`,
            name: "Occupied",
            lab: t.lab,
            seat: t.seat,
            category: "",
            lastSeenAt: null,
            memberCount: 1,
            memberNames: [],
          };
        })
    : teams.map((t) => {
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
      currentUserId={user?.id ?? null}
      canManage={effectiveStaff && canManage}
      canManageGlobalTemplates={effectiveStaff && canManageGlobal}
      canRunBalloons={effectiveStaff && canRunBalloons}
      canManageBalloons={effectiveStaff && canManageBalloons}
      isParticipantView={isParticipantView}
      participantTeam={activeTeam}
      initialServerNowMs={serverNowMs}
      initialBlueprints={initialBlueprints}
      initialTeams={initialTeams}
      initialTemplates={seatMapTemplates}
    />
  );
}
