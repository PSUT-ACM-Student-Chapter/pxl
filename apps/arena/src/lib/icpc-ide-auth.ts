import "server-only";
import { and, eq } from "drizzle-orm";
import { db, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser, type User } from "./auth";
import { getCurrentIcpcTeamSession, hasAnyIcpcPermission, verifyTeamSessionToken } from "./icpc";
import { getActiveIcpcJudgeSeat } from "./icpc-judge-invite";
import { getGlobalTtlCache, getIcpcConfigGen } from "./icpc-runtime-cache";
import { extractBearerToken, verifyIdeToken } from "./ide-contest";

export type IcpcApiActor = {
  teamId: string | null;
  teamName: string | null;
  domjudgeTeamId: string | null;
  lab: string | null;
  seat: string | null;
  isDisqualified?: boolean;
  isStaff: boolean;
  userId: string | null;
  isLabJudgeSeat?: boolean;
  judgeSeatId?: string | null;
  authSource?: "bearer" | "cookie";
};

type CachedTeamRow = {
  id: string;
  name: string;
  domjudgeTeamId: string | null;
  lab: string | null;
  seat: string | null;
  isDisqualified: boolean;
};

type CachedUserContext = {
  isStaff: boolean;
  teamId: string | null;
  teamName: string | null;
  domjudgeTeamId: string | null;
  lab: string | null;
  seat: string | null;
  isDisqualified: boolean;
};

const ACTOR_CACHE_TTL_MS = 15_000;
const teamActorCache = getGlobalTtlCache<CachedTeamRow | null>("icpc:actor-team", 2_000);
const userActorCache = getGlobalTtlCache<CachedUserContext | null>("icpc:actor-user", 2_000);

type PolicyUserSlice = Pick<
  User,
  "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"
>;

async function loadTeamActor(
  contestId: string,
  teamId: string,
  authSource: "bearer" | "cookie",
): Promise<IcpcApiActor | null> {
  const key = `${contestId}:${teamId}:c${getIcpcConfigGen()}`;
  const team = await teamActorCache.getOrLoad(key, ACTOR_CACHE_TTL_MS, async () => {
    const [row] = await db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contestId)))
      .limit(1);
    return row ?? null;
  });
  if (!team) return null;
  return {
    teamId: team.id,
    teamName: team.name,
    domjudgeTeamId: team.domjudgeTeamId,
    lab: team.lab,
    seat: team.seat,
    isDisqualified: team.isDisqualified,
    isStaff: false,
    userId: null,
    authSource,
  };
}

async function resolveUserActor(
  user: PolicyUserSlice,
  contestId: string,
  authSource: "bearer" | "cookie",
): Promise<IcpcApiActor | null> {
  const key = `${contestId}:${user.id}:c${getIcpcConfigGen()}`;
  const resolved = await userActorCache.getOrLoad(key, ACTOR_CACHE_TTL_MS, async () => {
    const [isStaff, memberships] = await Promise.all([
      hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contestId),
      db
        .select({
          teamId: icpcTeams.id,
          teamName: icpcTeams.name,
          domjudgeTeamId: icpcTeams.domjudgeTeamId,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
          isDisqualified: icpcTeams.isDisqualified,
        })
        .from(icpcTeamMembers)
        .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
        .where(and(eq(icpcTeams.contestId, contestId), eq(icpcTeamMembers.userId, user.id)))
        .limit(1),
    ]);

    const m = memberships[0];
    if (!isStaff && !m) return null;

    return {
      isStaff,
      teamId: m?.teamId ?? null,
      teamName: m?.teamName ?? null,
      domjudgeTeamId: m?.domjudgeTeamId ?? null,
      lab: m?.lab ?? null,
      seat: m?.seat ?? null,
      isDisqualified: m?.isDisqualified ?? false,
    };
  });

  if (!resolved) return null;
  return {
    ...resolved,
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
      return resolveUserActor(ideUser, contestId, "bearer");
    }
    return null;
  }

  // Same-origin cookie fallback (no Authorization header sent)
  const teamCookie = await getCurrentIcpcTeamSession();
  if (teamCookie && teamCookie.contestId === contestId) {
    return loadTeamActor(contestId, teamCookie.teamId, "cookie");
  }

  const user = await currentUser();
  const resolved = user ? await resolveUserActor(user, contestId, "cookie") : null;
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
      judgeSeatId: labJudgeSeat.id,
      authSource: "cookie",
    };
  }

  return resolved;
}
