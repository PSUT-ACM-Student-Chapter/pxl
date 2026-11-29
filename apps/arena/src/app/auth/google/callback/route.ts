import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishGoogleLogin } from "@/lib/google";
import { loginHref } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const fail = (e: string, next?: string | null) => Response.redirect(new URL(loginHref(next, e), base), 303);

  const identity = await finishGoogleLogin(base, new URL(request.url).searchParams);
  if (!identity.ok) return fail("google", identity.next);
  const result = await admit(identity.email, identity.name);
  if (!result.ok) return fail(result.reason, identity.next);
  await startSession(result.user);
  const destination = identity.next ?? (result.user.cfHandle ? "/" : "/me");
  return Response.redirect(new URL(destination, base), 303);
}
