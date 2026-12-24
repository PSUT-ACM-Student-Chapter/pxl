import type { ContestPollResult } from "@pxl/ide-protocol/contest";
import { verifyTeamSessionToken } from "@/lib/icpc";
import {
  extractBearerToken,
  findActiveContestForIcpcTeam,
  findActiveContestForUser,
  getCachedIcpcTeamIdentity,
  hasActiveGlobalContest,
  verifyIdeToken,
} from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { evaluateIdePolicyForLabTeam, evaluateIdePolicyForUser } from "@/lib/ide-policy";

// GET /api/ide/contest/active — called by ide.psutacm.com on load and every 30s
// to check whether the verified Arena user OR lab-login ICPC team is currently
// targeted by an active Contest Mode session (never tracks random visitors),
// and to return the caller's live evaluated `ide.*` feature policy & capabilities.

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = { ...ideCorsHeaders(origin, "GET, OPTIONS"), "Cache-Control": "no-store" };
  const reply = (data: ContestPollResult | { ok: false; error: string }, status = 200) =>
    Response.json(data, { status, headers });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const token = extractBearerToken(request);
  const code = new URL(request.url).searchParams.get("code");

  // 1. Check standalone lab-login ICPC team token first (zero Arena sign-in required).
  const teamToken = verifyTeamSessionToken(token ?? undefined);
  if (teamToken) {
    const [team, idePolicy] = await Promise.all([
      getCachedIcpcTeamIdentity(teamToken.contestId, teamToken.teamId),
      evaluateIdePolicyForLabTeam(),
    ]);
    const contestAllowed = idePolicy.feature("ide.contest_mode").visible;
    if (team) {
      const session = contestAllowed ? await findActiveContestForIcpcTeam(teamToken.contestId, team.id) : null;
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
        idePolicy: { features: idePolicy.features, caps: idePolicy.caps },
      } satisfies ContestPollResult);
    }
  }

  // 2. Standard Arena user token.
  const user = await verifyIdeToken(token);
  const idePolicy = await evaluateIdePolicyForUser(user);
  const contestAllowed = idePolicy.feature("ide.contest_mode").visible;

  if (!user) {
    const globalContestOpen = contestAllowed ? await hasActiveGlobalContest() : false;
    return reply({
      ok: true,
      authenticated: false,
      user: null,
      activeSession: null,
      globalContestOpen,
      idePolicy: { features: idePolicy.features, caps: idePolicy.caps },
    } satisfies ContestPollResult);
  }

  const session = contestAllowed ? await findActiveContestForUser(user.id, code) : null;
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
    idePolicy: { features: idePolicy.features, caps: idePolicy.caps },
  } satisfies ContestPollResult);
}
