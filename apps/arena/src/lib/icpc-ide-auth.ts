import "server-only";
import { and, eq } from "drizzle-orm";
import { db, icpcTeamMembers, icpcTeams, users } from "@/db";
import { currentUser } from "./auth";
import { getCurrentIcpcTeamSession, hasAnyIcpcPermission, verifyTeamSessionToken } from "./icpc";
import { getActiveIcpcJudgeSeat } from "./icpc-judge-invite";
import { extractBearerToken, verifyIdeToken } from "./ide-contest";

export type IcpcApiActor = {
  teamId: string | null;
  teamName: string | null;
  domjudgeTeamId: string | null;
  lab: string | null;
  seat: string | null;
  isStaff: boolean;
  userId: string | null;
  isLabJudgeSeat?: boolean;
  authSource?: "bearer" | "cookie";
};

async function loadTeamActor(
  contestId: string,
  teamId: string,
  authSource: "bearer" | "cookie",
): Promise<IcpcApiActor | null> {
  const [team] = await db
    .select({
      id: icpcTeams.id,
      name: icpcTeams.name,
      domjudgeTeamId: icpcTeams.domjudgeTeamId,
      lab: icpcTeams.lab,
      seat: icpcTeams.seat,
    })
    .from(icpcTeams)
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contestId)))
    .limit(1);
  if (!team) return null;
  return {
    teamId: team.id,
    teamName: team.name,
    domjudgeTeamId: team.domjudgeTeamId,
    lab: team.lab,
    seat: team.seat,
    isStaff: false,
    userId: null,
    authSource,
  };
}

async function resolveUserActor(
  userId: string,
  contestId: string,
  authSource: "bearer" | "cookie",
): Promise<IcpcApiActor | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;

  const [isStaff, memberships] = await Promise.all([
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contestId),
    db
      .select({
        teamId: icpcTeams.id,
        teamName: icpcTeams.name,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contestId), eq(icpcTeamMembers.userId, user.id)))
      .limit(1),
  ]);

  const m = memberships[0];
  if (!isStaff && !m) return null;

  return {
    teamId: m?.teamId ?? null,
    teamName: m?.teamName ?? null,
    domjudgeTeamId: m?.domjudgeTeamId ?? null,
    lab: m?.lab ?? null,
    seat: m?.seat ?? null,
    isStaff,
    userId: user.id,
    authSource,
  };
}

/**
 * Resolve the calling contestant team or staff member for an ICPC API request.
 * Strict precedence: when `Authorization: Bearer` is supplied, authenticate
 * exclusively from that Bearer token (never falling back to cookies).
 */
export async function resolveIcpcApiActor(request: Request, contestId: string): Promise<IcpcApiActor | null> {
  const bearer = extractBearerToken(request);

  if (bearer) {
    const teamToken = verifyTeamSessionToken(bearer);
    if (teamToken && teamToken.contestId === contestId) {
      return loadTeamActor(contestId, teamToken.teamId, "bearer");
    }
    const ideUser = await verifyIdeToken(bearer);
    if (ideUser?.id) {
      return resolveUserActor(ideUser.id, contestId, "bearer");
    }
    return null;
  }

  // Same-origin cookie fallback (no Authorization header sent)
  const teamCookie = await getCurrentIcpcTeamSession();
  if (teamCookie && teamCookie.contestId === contestId) {
    return loadTeamActor(contestId, teamCookie.teamId, "cookie");
  }

  const user = await currentUser();
  const resolved = user ? await resolveUserActor(user.id, contestId, "cookie") : null;
  if (resolved?.isStaff) return resolved;

  const labJudgeSeat = await getActiveIcpcJudgeSeat(contestId);
  if (labJudgeSeat) {
    return {
      teamId: null,
      teamName: null,
      domjudgeTeamId: null,
      lab: null,
      seat: null,
      isStaff: true,
      userId: null,
      isLabJudgeSeat: true,
      authSource: "cookie",
    };
  }

  return resolved;
}
