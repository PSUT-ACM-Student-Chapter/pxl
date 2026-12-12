import { getIcpcContestBySlug } from "@/lib/icpc";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { loadIcpcSubmissionDetail } from "@/lib/icpc-submissions";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/submissions/[submissionId]
 * Returns Policy-Engine-authorized submission details for judges, admins, or the submitting team.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; submissionId: string }> },
) {
  const { slug, submissionId } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, OPTIONS");
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);

  const result = await loadIcpcSubmissionDetail(contest, actor, submissionId);
  if (!result.ok) {
    return reply({ ok: false, error: result.error }, result.status);
  }
  return reply({ ok: true, data: result.data });
}
