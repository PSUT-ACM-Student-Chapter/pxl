import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { admit, endSession, isTestUser, startSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishGoogleLogin } from "@/lib/google";
import {
  findRunningIcpcLockoutForLogin,
  getIcpcContestBySlug,
  hasIcpcPermission,
  logIcpcLockoutAttempt,
} from "@/lib/icpc";
import {
  consumeJudgeGoogleIntentCookie,
  createPendingJudgeRequest,
  getContestJudgeInviteConfig,
  isCompetingContestantInContest,
  resolveGoogleJudgeAdmissibility,
  setJudgeRequestCookie,
  verifyJudgeInviteLinkCode,
} from "@/lib/icpc-judge-invite";
import { attachRedemptionUser, redeemInviteForEmail } from "@/lib/invites";
import { postLoginDestination } from "@/lib/onboarding-rules";
import { trackServer } from "@/lib/posthog-server";
import { loginHref } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const fail = (e: string, next?: string | null) => Response.redirect(new URL(loginHref(next, e), base), 303);

  const identity = await finishGoogleLogin(base, new URL(request.url).searchParams);
  const judgeIntent = await consumeJudgeGoogleIntentCookie();
  if (!identity.ok) {
    if (judgeIntent) {
      return Response.redirect(
        new URL(`/icpc/${encodeURIComponent(judgeIntent.slug)}/join-judge?error=google`, base),
        303,
      );
    }
    return fail("google", identity.next);
  }

  // Block Arena login BEFORE redeeming invites or creating/mutating user rows.
  const preLockout = await findRunningIcpcLockoutForLogin(identity.email);
  if (preLockout) {
    await endSession();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    await logIcpcLockoutAttempt(preLockout.match, {
      kind: "arena_login",
      path: identity.next ? `/auth/google/callback -> ${identity.next}` : "/auth/google/callback",
      userId: preLockout.existingUser?.id ?? null,
      email: identity.email,
      name: preLockout.existingUser?.name || identity.name,
      ip,
    });
    const lockedUrl = new URL("/login", base);
    lockedUrl.searchParams.set("e", "icpc_locked");
    lockedUrl.searchParams.set("contest", preLockout.match.slug);
    lockedUrl.searchParams.set("code", preLockout.match.shortCode);
    return Response.redirect(lockedUrl, 303);
  }

  // Approval-gated ICPC Judge Onboarding: verify Google identity and queue a
  // pending judge request WITHOUT creating an Arena account or allowlist row
  // for external guests until an organizer explicitly approves them.
  if (judgeIntent) {
    const contest = await getIcpcContestBySlug(judgeIntent.slug);
    const joinBase = `/icpc/${encodeURIComponent(judgeIntent.slug)}/join-judge`;
    if (!contest || contest.id !== judgeIntent.contestId || contest.status === "archived") {
      return Response.redirect(new URL(`${joinBase}?error=closed`, base), 303);
    }

    const inviteCfg = await getContestJudgeInviteConfig(contest.id);
    if (!verifyJudgeInviteLinkCode(inviteCfg, judgeIntent.code)) {
      return Response.redirect(new URL(`${joinBase}?error=invalid`, base), 303);
    }

    const email = identity.email.trim().toLowerCase();
    const [existingUser] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existingUser && (existingUser.banned || isTestUser(existingUser))) {
      return Response.redirect(new URL(`${joinBase}?error=account`, base), 303);
    }

    // If this person already has Judge access for this contest, sign them in and jump straight in.
    if (existingUser && (await hasIcpcPermission(existingUser, "icpc.judge", contest.id))) {
      const admitted = await admit(email, identity.name);
      if (admitted.ok) {
        await startSession(admitted.user);
        return Response.redirect(new URL(`/icpc/${encodeURIComponent(contest.slug)}/judge`, base), 303);
      }
    }

    // Block competing contestants in this contest from requesting judge access.
    const competing = await isCompetingContestantInContest(contest.id, {
      email,
      userId: existingUser?.id ?? null,
      studentId: existingUser?.studentId ?? null,
    });
    if (competing) {
      return Response.redirect(new URL(`${joinBase}?error=contestant`, base), 303);
    }

    const admissibility = await resolveGoogleJudgeAdmissibility({
      email,
      isAdminUser: Boolean(existingUser?.isAdmin),
      allowExternalGuests: Boolean(inviteCfg!.allowExternalGuests),
    });

    if (!admissibility.allowed) {
      return Response.redirect(new URL(`${joinBase}?error=domain`, base), 303);
    }

    const { request: judgeReq, clientToken } = await createPendingJudgeRequest({
      contest: { id: contest.id, slug: contest.slug, title: contest.title, endsAt: contest.endsAt },
      mode: "google",
      displayName: existingUser?.name || identity.name || email,
      email,
      userId: existingUser?.id ?? null,
      isExternalGuest: admissibility.isExternalGuest,
      grantDomjudge: Boolean(inviteCfg!.grantDomjudge),
      allowJudgeApprovals: Boolean(inviteCfg!.allowJudgeApprovals),
    });

    await setJudgeRequestCookie({
      contestId: contest.id,
      requestId: judgeReq.id,
      token: clientToken,
    });

    // Only keep/start an Arena session before approval if the user is ALREADY admissible right now.
    if (existingUser && admissibility.isCurrentlyAdmissible) {
      await startSession(existingUser);
    }

    return Response.redirect(new URL(`${joinBase}?waiting=1`, base), 303);
  }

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
