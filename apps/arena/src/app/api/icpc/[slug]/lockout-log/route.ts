import { currentUser } from "@/lib/auth";
import { getActiveLockedIcpcContest, logIcpcLockoutAttempt } from "@/lib/icpc";
import { getTrustedClientIp } from "@/lib/icpc-judge-invite-core";
import { isSameOriginPost } from "@/lib/icpc-persist";

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const { slug } = await context.params;
  const user = await currentUser();
  const match = await getActiveLockedIcpcContest(user);
  if (!match || match.slug !== slug) {
    return Response.json({ ok: true, logged: false }, { headers: { "Cache-Control": "no-store" } });
  }

  const body = (await request.json().catch(() => ({}))) as { path?: string };
  const rawPath = typeof body.path === "string" ? body.path.trim() : "/";
  const cleanPath = rawPath.startsWith("/") ? rawPath.slice(0, 120) : "/";
  const trustedIp = getTrustedClientIp(request.headers);
  const ip = trustedIp === "unknown" ? null : trustedIp;

  await logIcpcLockoutAttempt(match, {
    kind: "arena_route",
    path: cleanPath,
    userId: user?.id ?? null,
    email: user?.email ?? null,
    name: user?.name ?? null,
    ip,
  });

  return Response.json({ ok: true, logged: true }, { headers: { "Cache-Control": "no-store" } });
}
