import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { mintIdeToken } from "@/lib/ide-contest";

// GET /api/ide/launch — seamless, verified Arena -> PXL IDE handoff.
// Mints a short-lived HMAC-signed identity token for the currently signed-in
// Arena user and redirects to ide.psutacm.com/#arena-auth=<token> (the #hash
// is never sent in HTTP requests or Referer headers).

const IDE_URL = (process.env.NEXT_PUBLIC_IDE_URL?.trim() || "https://ide.psutacm.com").replace(/\/+$/, "");

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) ?? "";
  const user = await currentUser();

  if (!user) {
    const base = await baseUrl();
    const next = `/api/ide/launch${code ? `?code=${encodeURIComponent(code)}` : ""}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, base));
  }

  const token = mintIdeToken(user);
  const hashParts = [`arena-auth=${encodeURIComponent(token)}`];
  if (code) hashParts.push(`contest=${encodeURIComponent(code)}`);
  return NextResponse.redirect(`${IDE_URL}/#${hashParts.join("&")}`);
}
