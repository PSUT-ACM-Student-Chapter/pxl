import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { findRunningIcpcParticipantForEmail, logIcpcLockoutAttempt } from "@/lib/icpc";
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
  const next = sanitizeNextPath(String(form.get("next") ?? ""));
  const inviteCode = sanitizeInviteCode(String(form.get("invite") ?? ""));

  let redeemedInviteId: string | null = null;
  let inviteFailReason: string | null = null;
  if (inviteCode) {
    const redemption = await redeemInviteForEmail(inviteCode, email);
    if (redemption.ok) redeemedInviteId = redemption.inviteId;
    else inviteFailReason = redemption.reason;
  }

  const result = await admit(email, String(form.get("name") ?? ""));
  if (!result.ok) {
    return Response.redirect(new URL(loginHref(next, inviteFailReason ?? result.reason), base), 303);
  }
  if (redeemedInviteId) {
    await attachRedemptionUser(redeemedInviteId, email, result.user.id);
  }

  const lockedContest = await findRunningIcpcParticipantForEmail(result.user, result.user.email);
  if (lockedContest) {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    await logIcpcLockoutAttempt(lockedContest, {
      kind: "arena_login",
      path: next ? `/auth/dev -> ${next}` : "/auth/dev",
      userId: result.user.id,
      email: result.user.email,
      name: result.user.name,
      ip,
    });
    const lockedUrl = new URL("/login", base);
    lockedUrl.searchParams.set("e", "icpc_locked");
    lockedUrl.searchParams.set("contest", lockedContest.slug);
    lockedUrl.searchParams.set("code", lockedContest.shortCode);
    return Response.redirect(lockedUrl, 303);
  }

  await startSession(result.user);
  const destination = postLoginDestination(result.user, next);
  return Response.redirect(new URL(destination, base), 303);
}
