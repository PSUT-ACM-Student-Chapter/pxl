import { baseUrl } from "@/lib/base-url";
import { googleConfigured, isMobileRequest, startGoogleLogin } from "@/lib/google";
import { sanitizeInviteCode } from "@/lib/invite-rules";
import { loginHref, sanitizeNextPath } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const sp = new URL(request.url).searchParams;
  const next = sanitizeNextPath(sp.get("next"));
  const inviteCode = sanitizeInviteCode(sp.get("invite"));
  if (!googleConfigured()) return Response.redirect(new URL(loginHref(next, "setup"), base), 303);
  return Response.redirect(
    await startGoogleLogin(base, next, { mobile: isMobileRequest(request.headers), inviteCode }),
    303,
  );
}
