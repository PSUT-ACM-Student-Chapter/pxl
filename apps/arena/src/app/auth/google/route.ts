import { baseUrl } from "@/lib/base-url";
import { googleConfigured, isMobileRequest, startGoogleLogin } from "@/lib/google";
import { loginHref, sanitizeNextPath } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const next = sanitizeNextPath(new URL(request.url).searchParams.get("next"));
  if (!googleConfigured()) return Response.redirect(new URL(loginHref(next, "setup"), base), 303);
  return Response.redirect(await startGoogleLogin(base, next, { mobile: isMobileRequest(request.headers) }), 303);
}
