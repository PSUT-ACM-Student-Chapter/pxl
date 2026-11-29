import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { sameOrigin } from "@/lib/origin";
import { loginHref, sanitizeNextPath } from "@/lib/safe-next";

// Local development only: sign in as any email without Google.
// Refuses to run in production or unless DEV_LOGIN=1.
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.DEV_LOGIN !== "1") {
    return new Response("Not found", { status: 404 });
  }
  if (!sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const base = await baseUrl();
  const form = await request.formData();
  const email = String(form.get("email") ?? "");
  const next = sanitizeNextPath(String(form.get("next") ?? ""));
  const result = await admit(email, String(form.get("name") ?? ""));
  if (!result.ok) return Response.redirect(new URL(loginHref(next, result.reason), base), 303);
  await startSession(result.user);
  const destination = next ?? (result.user.cfHandle ? "/" : "/me");
  return Response.redirect(new URL(destination, base), 303);
}
