import { currentUser } from "@/lib/auth";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";

// GET /api/ide/me — lets ide.psutacm.com pre-fill the visitor's public Arena
// profile (display name, Codeforces handle, member kind, profile URL) when
// already signed in to PXL Arena. Never returns email, id, or permissions.

const ORIGINS = (process.env.PUBLIC_IDE_ORIGINS ?? "https://ide.psutacm.com")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const allowed = (origin: string | null) =>
  Boolean(origin) && (ORIGINS.includes(origin!) || (process.env.NODE_ENV !== "production" && /^http:\/\/localhost:\d+$/.test(origin!)));

function cors(origin: string | null): Record<string, string> {
  return allowed(origin)
    ? {
        "Access-Control-Allow-Origin": origin!,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization",
        "Access-Control-Max-Age": "86400",
        "Cache-Control": "no-store",
        Vary: "Origin",
      }
    : { "Cache-Control": "no-store", Vary: "Origin" };
}

export function OPTIONS(request: Request) {
  const origin = request.headers.get("origin");
  return new Response(null, { status: allowed(origin) ? 204 : 403, headers: cors(origin) });
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  const headers = cors(origin);
  if (!allowed(origin)) return Response.json({ name: null, handle: null, kind: null, profileUrl: null }, { status: 403, headers });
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
