import { baseUrl } from "@/lib/base-url";
import { googleConfigured, startGoogleLogin } from "@/lib/google";

export async function GET() {
  const base = await baseUrl();
  if (!googleConfigured()) return Response.redirect(new URL("/login?e=setup", base), 303);
  return Response.redirect(await startGoogleLogin(base), 303);
}
