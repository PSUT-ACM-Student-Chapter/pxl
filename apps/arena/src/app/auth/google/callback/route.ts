import { admit, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishGoogleLogin } from "@/lib/google";
import { attachRedemptionUser, redeemInviteForEmail } from "@/lib/invites";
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
  const destination = identity.next ?? (result.user.cfHandle ? "/" : "/me");
  return Response.redirect(new URL(destination, base), 303);
}
