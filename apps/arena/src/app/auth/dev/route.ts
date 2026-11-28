import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { sameOrigin } from "@/lib/origin";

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
  const nextRaw = String(form.get("next") ?? "").trim();
  const safeNext = nextRaw.startsWith("/") && !nextRaw.startsWith("//") && !nextRaw.includes("\\") ? nextRaw : null;
  const result = await admit(email, String(form.get("name") ?? ""));
  if (!result.ok) return Response.redirect(new URL(`/login?e=${result.reason}`, base), 303);
  await startSession(result.user);
  return Response.redirect(new URL(safeNext ?? (result.user.cfHandle ? "/" : "/me"), base), 303);
}
