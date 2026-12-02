import { baseUrl } from "@/lib/base-url";
import { googleConfigured, isMobileRequest, startGoogleLogin } from "@/lib/google";

export async function GET(request: Request) {
  const base = await baseUrl();
  if (!googleConfigured()) return Response.redirect(new URL("/login?e=setup", base), 303);
  return Response.redirect(await startGoogleLogin(base, { mobile: isMobileRequest(request.headers) }), 303);
}
