import { and, eq } from "drizzle-orm";
import { db, icpcJudgeRequests, users } from "@/db";
import { currentUser, isTestUser, startSession } from "@/lib/auth";
import {
  clearIcpcTeamSessionCookie,
  findRunningIcpcLockoutForLogin,
  getIcpcContestBySlug,
  hasIcpcPermission,
} from "@/lib/icpc";
import {
  clearJudgeRequestCookie,
  getJudgeRequestCookie,
  projectJudgeRequestStatus,
  setJudgeSeatSessionCookie,
  verifyClientTokenHash,
} from "@/lib/icpc-judge-invite";
import { isSameOriginPost } from "@/lib/icpc-persist";

const NO_STORE = { "Cache-Control": "no-store" };

async function loadBoundRequest(contestId: string) {
  const cookie = await getJudgeRequestCookie();
  if (!cookie || cookie.contestId !== contestId) return null;

  const [row] = await db
    .select()
    .from(icpcJudgeRequests)
    .where(and(eq(icpcJudgeRequests.id, cookie.requestId), eq(icpcJudgeRequests.contestId, contestId)))
    .limit(1);
  if (!row) return null;
  if (!verifyClientTokenHash(cookie.token, row.clientTokenHash)) return null;
  return { row, token: cookie.token };
}

/**
 * GET /api/icpc/[slug]/judge-request/status
 * Poll the approval status of the browser's bound pending judge request.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: NO_STORE });
  }

  const bound = await loadBoundRequest(contest.id);
  if (!bound) {
    return Response.json({ ok: true, hasRequest: false }, { headers: NO_STORE });
  }

  const { row } = bound;
  return Response.json(
    {
      ok: true,
      hasRequest: true,
      status: projectJudgeRequestStatus(row.status, row.expiresAt.getTime()),
      mode: row.mode,
      displayName: row.displayName,
      email: row.email,
      pairingCode: row.pairingCode,
      grantDomjudge: row.grantDomjudge,
      decidedByName: row.decidedByName,
      expiresAt: row.expiresAt.toISOString(),
    },
    { headers: NO_STORE },
  );
}

/**
 * POST /api/icpc/[slug]/judge-request/status
 * Single-use redemption of an approved judge request into a live Judge Console session:
 * - `lab_pass` -> clears any stale team cookie and sets contest-scoped `pxl_icpc_judge_seat`.
 * - `google` -> atomically consumes `client_token_hash` (preventing cookie replay), verifies
 *   active `icpc.judge` access + no active contestant lockout, and sets `arena_session`.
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
  if (!contest || contest.status === "archived") {
    return Response.json({ ok: false, error: "Contest is not available." }, { status: 400, headers: NO_STORE });
  }

  const bound = await loadBoundRequest(contest.id);
  if (!bound) {
    return Response.json(
      { ok: false, error: "No pending judge request found on this browser." },
      { status: 404, headers: NO_STORE },
    );
  }

  const { row, token } = bound;
  if (row.status !== "approved") {
    return Response.json(
      { ok: false, error: `Request is currently ${row.status}.` },
      { status: 409, headers: NO_STORE },
    );
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    await clearJudgeRequestCookie();
    return Response.json({ ok: false, error: "This judge pass has expired." }, { status: 410, headers: NO_STORE });
  }

  if (row.mode === "lab_pass") {
    await clearIcpcTeamSessionCookie();
    await setJudgeSeatSessionCookie({
      contestId: contest.id,
      requestId: row.id,
      token,
      expiresAt: row.expiresAt,
    });
    await clearJudgeRequestCookie();
    return Response.json(
      { ok: true, redirectTo: `/icpc/${encodeURIComponent(contest.slug)}/judge` },
      { headers: NO_STORE },
    );
  }

  // mode === "google"
  if (!row.userId) {
    return Response.json({ ok: false, error: "Approved judge account is missing." }, { status: 500, headers: NO_STORE });
  }
  const [targetUser] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
  if (!targetUser || targetUser.banned || isTestUser(targetUser)) {
    await clearJudgeRequestCookie();
    return Response.json({ ok: false, error: "This account is not eligible to sign in." }, { status: 403, headers: NO_STORE });
  }

  if (!(await hasIcpcPermission(targetUser, "icpc.judge", contest.id))) {
    await clearJudgeRequestCookie();
    return Response.json(
      { ok: false, error: "Judge access for this contest is no longer active on your account." },
      { status: 403, headers: NO_STORE },
    );
  }

  const lockout = await findRunningIcpcLockoutForLogin(targetUser.email);
  if (lockout) {
    await clearJudgeRequestCookie();
    return Response.json(
      { ok: false, error: "Arena sign-in is locked while you are competing in a live ICPC contest." },
      { status: 403, headers: NO_STORE },
    );
  }

  // Atomically consume the request token hash so a retained browser cookie can NEVER be replayed
  // to mint a fresh 30-day session after sign-out or staff removal.
  const consumed = await db
    .update(icpcJudgeRequests)
    .set({ clientTokenHash: "redeemed" })
    .where(
      and(
        eq(icpcJudgeRequests.id, row.id),
        eq(icpcJudgeRequests.contestId, contest.id),
        eq(icpcJudgeRequests.status, "approved"),
        eq(icpcJudgeRequests.clientTokenHash, row.clientTokenHash),
      ),
    )
    .returning({ id: icpcJudgeRequests.id });

  if (consumed.length === 0) {
    await clearJudgeRequestCookie();
    return Response.json(
      { ok: false, error: "This approval link has already been redeemed. Sign in normally to open Judge Console." },
      { status: 409, headers: NO_STORE },
    );
  }

  const activeUser = await currentUser();
  if (!activeUser || activeUser.id !== targetUser.id) {
    await startSession(targetUser);
  }
  await clearJudgeRequestCookie();
  return Response.json(
    { ok: true, redirectTo: `/icpc/${encodeURIComponent(contest.slug)}/judge` },
    { headers: NO_STORE },
  );
}

/**
 * DELETE /api/icpc/[slug]/judge-request/status
 * Cancel the browser's bound pending judge request so an applicant can fix a typo or switch accounts.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (contest) {
    const bound = await loadBoundRequest(contest.id);
    if (bound && bound.row.status === "pending") {
      await db
        .update(icpcJudgeRequests)
        .set({ status: "revoked", revokedAt: new Date() })
        .where(and(eq(icpcJudgeRequests.id, bound.row.id), eq(icpcJudgeRequests.status, "pending")));
    }
  }
  await clearJudgeRequestCookie();
  return Response.json({ ok: true }, { headers: NO_STORE });
}
