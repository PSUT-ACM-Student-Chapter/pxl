import { baseUrl } from "@/lib/base-url";
import { googleConfigured, isMobileRequest, startGoogleLogin } from "@/lib/google";
import { getIcpcContestBySlug } from "@/lib/icpc";
import {
  checkJudgeJoinRateLimit,
  clearJudgeSeatSessionCookie,
  getContestJudgeInviteConfig,
  getJudgeJoinClientIp,
  isJudgeJoinRateLimited,
  setJudgeGoogleIntentCookie,
  verifyJudgeInviteLinkCode,
  verifyJudgeInvitePasscode,
  verifyJudgeRoomCode,
} from "@/lib/icpc-judge-invite";
import { isSameOriginPost } from "@/lib/icpc-persist";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /icpc/[slug]/join-judge/google
 * Validates the invite link code OR 6-char room code + optional IDE-style passcode
 * BEFORE starting Google OAuth, sets the HttpOnly OAuth cookies, and returns `{ ok: true, redirectTo }`
 * JSON so the client navigates via `window.location.assign(...)` (respecting CSP `form-action 'self'`).
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  if (!googleConfigured()) {
    return Response.json(
      { ok: false, error: "Google sign-in is not configured on this server yet. Use a Lab PC Temporary Pass instead." },
      { status: 503, headers: NO_STORE },
    );
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest || contest.status === "archived") {
    return Response.json(
      { ok: false, error: "Judge onboarding is closed because this contest has been archived." },
      { status: 400, headers: NO_STORE },
    );
  }

  const ip = getJudgeJoinClientIp(request.headers);
  const failKey = `judge-google-fail:${contest.id}:${ip}`;
  if (
    isJudgeJoinRateLimited(failKey, 15) ||
    !checkJudgeJoinRateLimit(`judge-google-all:${contest.id}:${ip}`, 100)
  ) {
    return Response.json(
      { ok: false, error: "Too many attempts from this device. Please wait a few minutes and try again." },
      { status: 429, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    code?: string;
    roomCode?: string;
    passcode?: string;
  };
  const linkCode = typeof body.code === "string" ? body.code.trim() : "";
  const roomCode = typeof body.roomCode === "string" ? body.roomCode.trim() : "";
  const passcode = typeof body.passcode === "string" ? body.passcode.trim() : "";

  const inviteCfg = await getContestJudgeInviteConfig(contest.id);
  const codeValid =
    verifyJudgeInviteLinkCode(inviteCfg, linkCode) || verifyJudgeRoomCode(inviteCfg, roomCode);
  if (!inviteCfg || !codeValid) {
    checkJudgeJoinRateLimit(failKey, 15);
    return Response.json(
      {
        ok: false,
        error: "This judge invite link or room code is invalid, disabled, or expired. Ask the organizer for the latest code.",
      },
      { status: 403, headers: NO_STORE },
    );
  }

  const passcodeOk = await verifyJudgeInvitePasscode(inviteCfg, passcode);
  if (!passcodeOk) {
    checkJudgeJoinRateLimit(failKey, 15);
    return Response.json(
      { ok: false, error: "Incorrect judge room passcode. Double-check with the organizer and try again." },
      { status: 403, headers: NO_STORE },
    );
  }

  // Clear any leftover Lab PC seat cookie so Google onboarding shows the waiting/pairing screen cleanly.
  await clearJudgeSeatSessionCookie();
  await setJudgeGoogleIntentCookie({
    contestId: contest.id,
    slug: contest.slug,
    code: inviteCfg.code,
  });

  const base = await baseUrl();
  const oauthUrl = await startGoogleLogin(base, `/icpc/${encodeURIComponent(contest.slug)}/join-judge`, {
    mobile: isMobileRequest(request.headers),
    omitHd: true,
  });
  return Response.json({ ok: true, redirectTo: oauthUrl }, { headers: NO_STORE });
}
