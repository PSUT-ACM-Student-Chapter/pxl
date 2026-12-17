import { and, eq } from "drizzle-orm";
import { db, icpcJudgeRequests } from "@/db";
import { getIcpcContestBySlug } from "@/lib/icpc";
import {
  clearJudgeRequestCookie,
  clearJudgeSeatCache,
  clearJudgeSeatSessionCookie,
  getJudgeSeatSessionCookie,
  verifyClientTokenHash,
} from "@/lib/icpc-judge-invite";
import { isSameOriginPost } from "@/lib/icpc-persist";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/icpc/[slug]/judge-session/logout
 * Revoke the temporary Lab PC Judge Pass server-side and clear cookies on shared lab computers.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  const { slug } = await context.params;
  const [contest, seatCookie] = await Promise.all([
    getIcpcContestBySlug(slug),
    getJudgeSeatSessionCookie(),
  ]);

  if (contest && seatCookie && seatCookie.contestId === contest.id) {
    const [row] = await db
      .select({
        id: icpcJudgeRequests.id,
        mode: icpcJudgeRequests.mode,
        status: icpcJudgeRequests.status,
        clientTokenHash: icpcJudgeRequests.clientTokenHash,
      })
      .from(icpcJudgeRequests)
      .where(
        and(
          eq(icpcJudgeRequests.id, seatCookie.requestId),
          eq(icpcJudgeRequests.contestId, contest.id),
        ),
      )
      .limit(1);

    if (
      row &&
      row.mode === "lab_pass" &&
      row.status === "approved" &&
      verifyClientTokenHash(seatCookie.token, row.clientTokenHash)
    ) {
      await db
        .update(icpcJudgeRequests)
        .set({ status: "revoked", revokedAt: new Date() })
        .where(and(eq(icpcJudgeRequests.id, row.id), eq(icpcJudgeRequests.status, "approved")));
      clearJudgeSeatCache();
    }
  }

  await clearJudgeSeatSessionCookie();
  await clearJudgeRequestCookie();
  return Response.json({ ok: true }, { headers: NO_STORE });
}
