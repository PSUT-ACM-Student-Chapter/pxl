import { extractBearerToken, findActiveContestForUser, hasActiveGlobalContest, verifyIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";

// GET /api/ide/contest/active — called by ide.psutacm.com on load and every 30s
// to check whether the verified Arena user is currently targeted by an active
// Contest Mode session (never tracks random un-targeted visitors).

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
