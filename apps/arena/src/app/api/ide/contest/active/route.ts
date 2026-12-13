import { and, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { verifyTeamSessionToken } from "@/lib/icpc";
import {
  extractBearerToken,
  findActiveContestForIcpcTeam,
  findActiveContestForUser,
  hasActiveGlobalContest,
  verifyIdeToken,
} from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";

// GET /api/ide/contest/active — called by ide.psutacm.com on load and every 30s
// to check whether the verified Arena user OR lab-login ICPC team is currently
// targeted by an active Contest Mode session (never tracks random visitors).

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const token = extractBearerToken(request);
  const code = new URL(request.url).searchParams.get("code");

  // 1. Check standalone lab-login ICPC team token first (zero Arena sign-in required).
  const teamToken = verifyTeamSessionToken(token ?? undefined);
  if (teamToken) {
    const [team] = await db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        loginUsername: icpcTeams.loginUsername,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamToken.teamId), eq(icpcTeams.contestId, teamToken.contestId)))
      .limit(1);
    if (team) {
      const session = await findActiveContestForIcpcTeam(teamToken.contestId, team.id);
      return reply({
        ok: true,
        authenticated: true,
        user: {
          id: team.id,
          handle: team.loginUsername,
          name: team.name,
        },
        activeSession: session
          ? {
              id: session.id,
              title: session.title,
              scope: session.scope,
              joinCode: session.joinCode,
              startsAt: session.startsAt,
              endsAt: session.endsAt,
              strictMode: session.strictMode,
              disableUpload: session.restrictions.disableUpload,
              restrictions: session.restrictions,
            }
          : null,
        globalContestOpen: false,
      });
    }
  }

  // 2. Standard Arena user token.
  const user = await verifyIdeToken(token);

  if (!user) {
    const globalContestOpen = await hasActiveGlobalContest();
    return reply({
      ok: true,
      authenticated: false,
      user: null,
      activeSession: null,
      globalContestOpen,
    });
  }

  const session = await findActiveContestForUser(user.id, code);
  return reply({
    ok: true,
    authenticated: true,
    user: {
      id: user.id,
      handle: user.cfHandle,
      name: user.name,
    },
    activeSession: session
      ? {
          id: session.id,
          title: session.title,
          scope: session.scope,
          joinCode: session.joinCode,
          startsAt: session.startsAt,
          endsAt: session.endsAt,
          strictMode: session.strictMode,
          disableUpload: session.restrictions.disableUpload,
          restrictions: session.restrictions,
        }
      : null,
    globalContestOpen: false,
  });
}
