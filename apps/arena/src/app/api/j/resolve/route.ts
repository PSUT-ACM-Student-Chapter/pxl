import { isSameOriginPost } from "@/lib/icpc-persist";
import {
  checkJudgeJoinRateLimit,
  findActiveContestByJudgeRoomCode,
  formatRoomCode,
  getJudgeJoinClientIp,
  isJudgeJoinRateLimited,
} from "@/lib/icpc-judge-invite";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/j/resolve
 * Resolve a 6-character Judge Room Code (e.g. `7K4-M9P`) from `/j` into its
 * contest join path without exposing contest slugs to unauthorized callers.
 */
export async function POST(request: Request) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
  }

  const ip = getJudgeJoinClientIp(request.headers);
  const failKey = `j-resolve-fail:${ip}`;
  if (isJudgeJoinRateLimited(failKey, 15) || !checkJudgeJoinRateLimit(`j-resolve-all:${ip}`, 100)) {
    return Response.json(
      { ok: false, error: "Too many attempts. Please wait a few minutes and try again." },
      { status: 429, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => ({}))) as { roomCode?: string };
  const raw = typeof body.roomCode === "string" ? body.roomCode.trim() : "";
  if (!raw) {
    return Response.json({ ok: false, error: "Enter the 6-character Judge Room Code." }, { status: 400, headers: NO_STORE });
  }

  const match = await findActiveContestByJudgeRoomCode(raw);
  if (!match) {
    checkJudgeJoinRateLimit(failKey, 15);
    return Response.json(
      { ok: false, error: "Room code not found or expired. Double-check the whiteboard or ask the organizer." },
      { status: 404, headers: NO_STORE },
    );
  }

  const formatted = formatRoomCode(match.config.roomCode);
  return Response.json(
    {
      ok: true,
      slug: match.contest.slug,
      title: match.contest.title,
      shortCode: match.contest.shortCode,
      roomCode: formatted,
      redirectTo: `/c/${encodeURIComponent(match.contest.shortCode)}/judge?room=${encodeURIComponent(formatted)}`,
    },
    { headers: NO_STORE },
  );
}
