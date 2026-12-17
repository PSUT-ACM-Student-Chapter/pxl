import { admit, endSession, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { findRunningIcpcLockoutForLogin, logIcpcLockoutAttempt } from "@/lib/icpc";
import { sanitizeInviteCode } from "@/lib/invite-rules";
import { attachRedemptionUser, redeemInviteForEmail } from "@/lib/invites";
import { postLoginDestination } from "@/lib/onboarding-rules";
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
  const name = String(form.get("name") ?? "");
  const next = sanitizeNextPath(String(form.get("next") ?? ""));
  const inviteCode = sanitizeInviteCode(String(form.get("invite") ?? ""));

  // Block Arena login BEFORE redeeming invites or creating/mutating user rows.
  const preLockout = await findRunningIcpcLockoutForLogin(email);
  if (preLockout) {
    await endSession();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    await logIcpcLockoutAttempt(preLockout.match, {
      kind: "arena_login",
      path: next ? `/auth/dev -> ${next}` : "/auth/dev",
      userId: preLockout.existingUser?.id ?? null,
      email,
      name: preLockout.existingUser?.name || name || null,
      ip,
    });
    const lockedUrl = new URL("/login", base);
    lockedUrl.searchParams.set("e", "icpc_locked");
    lockedUrl.searchParams.set("contest", preLockout.match.slug);
    lockedUrl.searchParams.set("code", preLockout.match.shortCode);
    return Response.redirect(lockedUrl, 303);
  }

  let redeemedInviteId: string | null = null;
  let inviteFailReason: string | null = null;
  if (inviteCode) {
    const redemption = await redeemInviteForEmail(inviteCode, email);
    if (redemption.ok) redeemedInviteId = redemption.inviteId;
    else inviteFailReason = redemption.reason;
  }

  const result = await admit(email, name);
  if (!result.ok) {
    return Response.redirect(new URL(loginHref(next, inviteFailReason ?? result.reason), base), 303);
  }
  if (redeemedInviteId) {
    await attachRedemptionUser(redeemedInviteId, email, result.user.id);
  }

  await startSession(result.user);
  const destination = postLoginDestination(result.user, next);
  return Response.redirect(new URL(destination, base), 303);
}
