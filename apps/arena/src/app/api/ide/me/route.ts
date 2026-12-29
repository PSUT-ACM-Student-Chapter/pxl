import { currentUser } from "@/lib/auth";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";

// GET /api/ide/me — lets ide.psutacm.com pre-fill the visitor's public Arena
// profile (display name, Codeforces handle, member kind, profile URL) when
// already signed in to PXL Arena. Never returns email, id, or permissions.

const CORS_OPTS = { credentials: true, noStore: true, allowHeaders: "Authorization" } as const;

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS", CORS_OPTS);
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = ideCorsHeaders(origin, "GET, OPTIONS", CORS_OPTS);
  if (!isAllowedIdeOrigin(origin)) return Response.json({ name: null, handle: null, kind: null, profileUrl: null }, { status: 403, headers });
  const bearer = extractBearerToken(request);
  const user = (bearer ? await verifyIdeToken(bearer) : null) ?? (await currentUser());
  if (!user) return Response.json({ name: null, handle: null, kind: null, profileUrl: null }, { status: 200, headers });
  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/+$/, "");
  const handle = user.cfHandle?.trim().slice(0, 32) || null;
  const kind = "kind" in user && typeof user.kind === "string" ? user.kind.trim().slice(0, 24) || null : null;
  return Response.json(
    {
      name: user.name?.trim().slice(0, 32) || null,
      handle,
      kind,
      profileUrl: handle ? `${appOrigin}/u/${encodeURIComponent(handle)}` : null,
    },
    { status: 200, headers },
  );
}
