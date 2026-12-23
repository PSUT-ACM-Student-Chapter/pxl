import { getIcpcContestBySlug } from "@/lib/icpc";
import { loadPublicAcceptedSubmissions } from "@/lib/icpc-code-archive";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/public-solutions
 * Lists Accepted (AC) solutions from non-disqualified teams after the contest ends
 * (when organizers enable public Accepted solutions, or for contest staff).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const [effective, actor] = await Promise.all([
    getEffectiveContestState(contest),
    resolveIcpcApiActor(request, contest.id),
  ]);

  const isStaff = Boolean(actor?.isStaff);
  if (!isStaff && !effective.publicAcceptedAvailable) {
    return reply(
      { ok: false, error: "Public Accepted solutions are not enabled for this contest." },
      403,
    );
  }

  const solutions = await loadPublicAcceptedSubmissions(contest);
  return reply({ ok: true, solutions });
}
