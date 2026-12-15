import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishGoogleLogin } from "@/lib/google";
import { attachRedemptionUser, redeemInviteForEmail } from "@/lib/invites";
import { postLoginDestination } from "@/lib/onboarding-rules";
import { trackServer } from "@/lib/posthog-server";
import { loginHref } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const fail = (e: string, next?: string | null) => Response.redirect(new URL(loginHref(next, e), base), 303);

  const identity = await finishGoogleLogin(base, new URL(request.url).searchParams);
  if (!identity.ok) return fail("google", identity.next);

  let redeemedInviteId: string | null = null;
  let inviteFailReason: string | null = null;
  if (identity.inviteCode) {
    const redemption = await redeemInviteForEmail(identity.inviteCode, identity.email);
    if (redemption.ok) redeemedInviteId = redemption.inviteId;
    else inviteFailReason = redemption.reason;
  }

  const result = await admit(identity.email, identity.name);
  if (!result.ok) {
    if (inviteFailReason) return fail(inviteFailReason, identity.next);
    return fail(result.reason, identity.next);
  }
  if (redeemedInviteId) {
    await attachRedemptionUser(redeemedInviteId, identity.email, result.user.id);
  }
  await startSession(result.user);
  const isTestAccount = Boolean(result.user.testExpiresAt);
  if (result.isNew) {
    trackServer(
      result.user.id,
      "account_created",
      { kind: result.user.kind, from_invite: Boolean(redeemedInviteId) },
      { isTestAccount, $set: { kind: result.user.kind, is_verified: false, has_discord: false } },
    );
  }
  trackServer(
    result.user.id,
    "account_signed_in",
    { provider: "google", is_verified: Boolean(result.user.cfHandle), is_new: result.isNew },
    { isTestAccount },
  );
  const destination = postLoginDestination(result.user, identity.next);
  return Response.redirect(new URL(destination, base), 303);
}
