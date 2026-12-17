import { and, eq } from "drizzle-orm";
import { db, icpcJudgeRequests } from "@/db";
import { currentUser, isTestUser } from "@/lib/auth";
import { getCurrentIcpcTeamSession, getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import {
  checkJudgeJoinRateLimit,
  createPendingJudgeRequest,
  getContestJudgeInviteConfig,
  getJudgeJoinClientIp,
  getJudgeRequestCookie,
  isCompetingContestantInContest,
  isJudgeJoinRateLimited,
  resolveGoogleJudgeAdmissibility,
  setJudgeRequestCookie,
  verifyClientTokenHash,
  verifyJudgeInviteLinkCode,
  verifyJudgeInvitePasscode,
  verifyJudgeRoomCode,
} from "@/lib/icpc-judge-invite";
import { isSameOriginPost } from "@/lib/icpc-persist";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/icpc/[slug]/judge-request
 * Submit an approval-gated judge request for either:
 * - `mode: "lab_pass"` (no-Google temporary Lab PC pass)
 * - `mode: "google"` (for a user already signed into Arena)
 *
 * Requires valid link code OR 6-char room code AND optional invite passcode BEFORE
 * creating any pending request in the approval queue.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE });
  }
  if (contest.status === "archived") {
    return Response.json(
      { ok: false, error: "Judge onboarding is closed because this contest is archived." },
      { status: 400, headers: NO_STORE },
    );
  }

  const ip = getJudgeJoinClientIp(request.headers);
  const failKey = `judge-req-fail:${contest.id}:${ip}`;
  if (
    isJudgeJoinRateLimited(failKey, 15) ||
    !checkJudgeJoinRateLimit(`judge-req-all:${contest.id}:${ip}`, 100)
  ) {
    return Response.json(
      { ok: false, error: "Too many attempts from this device. Please wait a few minutes and try again." },
      { status: 429, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    mode?: string;
    code?: string;
    roomCode?: string;
    passcode?: string;
    displayName?: string;
  };

  const mode = body.mode === "lab_pass" ? "lab_pass" : body.mode === "google" ? "google" : null;
  if (!mode) {
    return Response.json({ ok: false, error: "Invalid onboarding mode." }, { status: 400, headers: NO_STORE });
  }

  const inviteCfg = await getContestJudgeInviteConfig(contest.id);
  const codeOk =
    verifyJudgeInviteLinkCode(inviteCfg, body.code) || verifyJudgeRoomCode(inviteCfg, body.roomCode);
  if (!inviteCfg || !codeOk) {
    checkJudgeJoinRateLimit(failKey, 15);
    return Response.json(
      { ok: false, error: "Invalid or expired judge invite / room code. Ask the organizer for the latest code." },
      { status: 403, headers: NO_STORE },
    );
  }

  const passcodeOk = await verifyJudgeInvitePasscode(inviteCfg, body.passcode);
  if (!passcodeOk) {
    checkJudgeJoinRateLimit(failKey, 15);
    return Response.json(
      { ok: false, error: "Incorrect judge room passcode. Check with the organizer and try again." },
      { status: 403, headers: NO_STORE },
    );
  }

  if (mode === "lab_pass") {
    if (!inviteCfg.allowLabPass) {
      return Response.json(
        { ok: false, error: "Temporary Lab PC passes are disabled for this contest. Please sign in with Google." },
        { status: 403, headers: NO_STORE },
      );
    }

    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    if (displayName.length < 2 || displayName.length > 60) {
      return Response.json(
        { ok: false, error: "Enter your full name (2–60 characters) so organizers can verify you." },
        { status: 400, headers: NO_STORE },
      );
    }

    // Block browsers currently signed in as a competing team or competing Arena account for this contest.
    const [teamSession, maybeUser, prevCookie] = await Promise.all([
      getCurrentIcpcTeamSession(),
      currentUser(),
      getJudgeRequestCookie(),
    ]);
    const alreadyStaff = maybeUser ? await hasIcpcPermission(maybeUser, "icpc.judge", contest.id) : false;
    if (teamSession && teamSession.contestId === contest.id && !alreadyStaff) {
      return Response.json(
        { ok: false, error: "This browser is signed in as a competing team for this contest. Log out of the team desk first." },
        { status: 403, headers: NO_STORE },
      );
    }
    if (maybeUser) {
      if (maybeUser.banned || isTestUser(maybeUser)) {
        return Response.json({ ok: false, error: "This account is not eligible for contest judging." }, { status: 403, headers: NO_STORE });
      }
      if (
        !alreadyStaff &&
        (await isCompetingContestantInContest(contest.id, {
          email: maybeUser.email,
          userId: maybeUser.id,
          studentId: maybeUser.studentId,
        }))
      ) {
        return Response.json(
          { ok: false, error: "Competing contestants cannot request a Lab PC Judge Pass for this contest." },
          { status: 403, headers: NO_STORE },
        );
      }
    }

    // Revoke any superseded pending lab_pass row referenced by this browser's existing request cookie.
    if (prevCookie && prevCookie.contestId === contest.id) {
      const [prevRow] = await db
        .select({ id: icpcJudgeRequests.id, status: icpcJudgeRequests.status, mode: icpcJudgeRequests.mode, clientTokenHash: icpcJudgeRequests.clientTokenHash })
        .from(icpcJudgeRequests)
        .where(and(eq(icpcJudgeRequests.id, prevCookie.requestId), eq(icpcJudgeRequests.contestId, contest.id)))
        .limit(1);
      if (
        prevRow &&
        prevRow.mode === "lab_pass" &&
        prevRow.status === "pending" &&
        verifyClientTokenHash(prevCookie.token, prevRow.clientTokenHash)
      ) {
        await db
          .update(icpcJudgeRequests)
          .set({ status: "revoked", revokedAt: new Date() })
          .where(and(eq(icpcJudgeRequests.id, prevRow.id), eq(icpcJudgeRequests.status, "pending")));
      }
    }

    const { request: judgeReq, clientToken } = await createPendingJudgeRequest({
      contest: { id: contest.id, slug: contest.slug, title: contest.title, endsAt: contest.endsAt },
      mode: "lab_pass",
      displayName,
      email: null,
      userId: null,
      isExternalGuest: false,
      grantDomjudge: false,
      allowJudgeApprovals: inviteCfg.allowJudgeApprovals,
    });

    await setJudgeRequestCookie({
      contestId: contest.id,
      requestId: judgeReq.id,
      token: clientToken,
    });

    return Response.json(
      {
        ok: true,
        alreadyJudge: false,
        request: judgeReq,
      },
      { headers: NO_STORE },
    );
  }

  // mode === "google" (already signed in to Arena)
  const user = await currentUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Sign in with Google first to submit a Google-verified judge request." },
      { status: 401, headers: NO_STORE },
    );
  }
  if (user.banned || isTestUser(user)) {
    return Response.json(
      { ok: false, error: "This Arena account cannot be assigned as a contest judge." },
      { status: 403, headers: NO_STORE },
    );
  }

  if (await hasIcpcPermission(user, "icpc.judge", contest.id)) {
    return Response.json(
      {
        ok: true,
        alreadyJudge: true,
        redirectTo: `/icpc/${encodeURIComponent(contest.slug)}/judge`,
      },
      { headers: NO_STORE },
    );
  }

  if (
    await isCompetingContestantInContest(contest.id, {
      email: user.email,
      userId: user.id,
      studentId: user.studentId,
    })
  ) {
    return Response.json(
      { ok: false, error: "Your account is registered on a competing team in this contest." },
      { status: 403, headers: NO_STORE },
    );
  }

  const email = user.email.trim().toLowerCase();
  const admissibility = await resolveGoogleJudgeAdmissibility({
    email,
    isAdminUser: user.isAdmin,
    allowExternalGuests: inviteCfg.allowExternalGuests,
  });
  if (!admissibility.allowed) {
    return Response.json(
      {
        ok: false,
        error:
          "External (non-@std.psut.edu.jo) accounts are disabled on this invite link. Ask the contest admin to enable External Alumni/Faculty Guests or use a Lab PC Temporary Pass.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const { request: judgeReq, clientToken } = await createPendingJudgeRequest({
    contest: { id: contest.id, slug: contest.slug, title: contest.title, endsAt: contest.endsAt },
    mode: "google",
    displayName: user.name || email,
    email,
    userId: user.id,
    isExternalGuest: admissibility.isExternalGuest,
    grantDomjudge: inviteCfg.grantDomjudge,
    allowJudgeApprovals: inviteCfg.allowJudgeApprovals,
  });

  await setJudgeRequestCookie({
    contestId: contest.id,
    requestId: judgeReq.id,
    token: clientToken,
  });

  return Response.json(
    {
      ok: true,
      alreadyJudge: false,
      request: judgeReq,
    },
    { headers: NO_STORE },
  );
}
