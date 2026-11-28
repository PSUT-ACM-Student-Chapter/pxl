import { cookies } from "next/headers";
import { baseUrl } from "@/lib/base-url";
import { googleConfigured, startGoogleLogin } from "@/lib/google";

export async function GET(request: Request) {
  const base = await baseUrl();
  if (!googleConfigured()) return Response.redirect(new URL("/login?e=setup", base), 303);
  const next = new URL(request.url).searchParams.get("next")?.trim() ?? "";
  if (next.startsWith("/") && !next.startsWith("//") && !next.includes("\\")) {
    (await cookies()).set("arena_next", next, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 600,
      path: "/",
    });
  }
  return Response.redirect(await startGoogleLogin(base), 303);
}
