import { cookies } from "next/headers";
import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishGoogleLogin } from "@/lib/google";

export async function GET(request: Request) {
  const base = await baseUrl();
  const fail = (e: string) => Response.redirect(new URL(`/login?e=${e}`, base), 303);

  const identity = await finishGoogleLogin(base, new URL(request.url).searchParams);
  if (!identity) return fail("google");
  const result = await admit(identity.email, identity.name);
  if (!result.ok) return fail(result.reason);
  await startSession(result.user);

  const jar = await cookies();
  const next = jar.get("arena_next")?.value?.trim() ?? "";
  jar.delete("arena_next");
  const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : null;
  return Response.redirect(new URL(safeNext ?? (result.user.cfHandle ? "/" : "/me"), base), 303);
}
