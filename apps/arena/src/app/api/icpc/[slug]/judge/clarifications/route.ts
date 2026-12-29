import { getIcpcContestBySlug } from "@/lib/icpc";
import type { JudgeClarTab } from "@/lib/icpc-clarifications";
import { queryNativeJudgeClarificationsPage } from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";

const VALID_TABS = new Set<JudgeClarTab>(["open", "answered", "broadcasts", "archived"]);

/**
 * GET /api/icpc/[slug]/judge/clarifications
 * Paginated, newest-first server-side clarification query (50/page) across Open, Answered,
 * Broadcasts, and Archived tabs with problem filter and keyword/team search.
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
      { ok: true, threads: [], nextCursor: null, hasMore: false, clarAutoArchiveMinutes: 0 },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const url = new URL(request.url);
  const rawTab = (url.searchParams.get("tab") ?? "answered").trim().toLowerCase() as JudgeClarTab;
  const tab: JudgeClarTab = VALID_TABS.has(rawTab) ? rawTab : "answered";
  const problemLetter = url.searchParams.get("problem")?.trim() || null;
  const query = url.searchParams.get("q")?.trim().slice(0, 120) || null;
  const cursorIso = url.searchParams.get("cursor")?.trim() || null;
  const rawLimit = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50;

  const page = await queryNativeJudgeClarificationsPage({
    contestId: contest.id,
    tab,
    problemLetter,
    query,
    cursorIso,
    limit,
  });

  return Response.json(
    { ok: true, serverNowMs: Date.now(), ...page },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
