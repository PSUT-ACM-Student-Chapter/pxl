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
  return Response.redirect(new URL(result.user.cfHandle ? "/" : "/me", base), 303);
}
