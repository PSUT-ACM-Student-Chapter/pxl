import { getIcpcContestBySlug } from "@/lib/icpc";
import { queryNativeJudgeSubmissionsPage } from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";

/**
 * GET /api/icpc/[slug]/judge/submissions
 * Filtered, newest-first paginated search across all contest submissions (50/page)
 * so judges can inspect any submission in 10,000+-submission 5-hour contests.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (!isNativeBackedContest(contest.judgeBackend)) {
    return Response.json(
      { ok: true, submissions: [], nextCursor: null, hasMore: false },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const url = new URL(request.url);
  const problemLetter = url.searchParams.get("problem")?.trim() || null;
  const verdict = url.searchParams.get("verdict")?.trim() || null;
  const query = url.searchParams.get("q")?.trim().slice(0, 120) || null;
  const cursorIso = url.searchParams.get("cursor")?.trim() || null;
  const rawLimit = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50;

  const page = await queryNativeJudgeSubmissionsPage({
    contestId: contest.id,
    contestJudgingMode: contest.judgingMode,
    problemLetter,
    verdict,
    query,
    cursorIso,
    limit,
  });

  return Response.json(
    { ok: true, serverNowMs: Date.now(), ...page },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
