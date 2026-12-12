import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { isDevSite } from "@/lib/env";
import { mintIdeToken } from "@/lib/ide-contest";
import { isAllowedIdeOrigin } from "@/lib/ide-cors";

// GET /api/ide/launch — seamless, verified Arena -> PXL IDE handoff.
// Mints a short-lived HMAC-signed identity token for the currently signed-in
// Arena user and redirects to ide.psutacm.com/#arena-auth=<token> (the #hash
// is never sent in HTTP requests or Referer headers).

const IDE_URL = (process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com").replace(/\/+$/, "");
const DEV_ARENA_HOST = "dev-arena.psutacm.com";
const NO_STORE = { "Cache-Control": "no-store" };

function isDevArenaOrigin(origin: string): boolean {
  try {
    return new URL(origin).hostname === DEV_ARENA_HOST;
  } catch {
    return false;
  }
}

function resolveIdeOrigin(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return isAllowedIdeOrigin(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) ?? "";
  const returnOrigin = resolveIdeOrigin(url.searchParams.get("return_to"));
  const user = await currentUser();
  const origin = await baseUrl();

  if (!user) {
    const nextParams = new URLSearchParams();
    if (code) nextParams.set("code", code);
    if (returnOrigin) nextParams.set("return_to", returnOrigin);
    const qs = nextParams.toString();
    const next = `/api/ide/launch${qs ? `?${qs}` : ""}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, origin), { headers: NO_STORE });
  }

  const token = mintIdeToken(user);
  const hashParts = [`arena-auth=${encodeURIComponent(token)}`];
  if (code) hashParts.push(`contest=${encodeURIComponent(code)}`);
  hashParts.push(isDevSite() || isDevArenaOrigin(origin) ? "arena=dev" : "arena=default");
  const targetOrigin = returnOrigin ?? IDE_URL;
  return NextResponse.redirect(`${targetOrigin}/#${hashParts.join("&")}`, { headers: NO_STORE });
}
