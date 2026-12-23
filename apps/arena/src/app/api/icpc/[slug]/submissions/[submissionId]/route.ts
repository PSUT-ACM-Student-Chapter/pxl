import { getIcpcContestBySlug } from "@/lib/icpc";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { getTrustedClientIp } from "@/lib/icpc-judge-invite-core";
import { loadIcpcSubmissionDetail } from "@/lib/icpc-submissions";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";
import { createWorkspaceRateLimiter } from "@/lib/ide-workspace";

const checkPublicSubLimit = createWorkspaceRateLimiter(4_000);

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/submissions/[submissionId]
 * Returns Policy-Engine-authorized submission details for judges, admins, the submitting team,
 * or public viewers of Accepted solutions after contest end.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; submissionId: string }> },
) {
  const { slug, submissionId } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, OPTIONS");
  const reply = (data: unknown, status = 200, extra?: Record<string, string>) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store", ...extra } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) {
    const ip = getTrustedClientIp(request.headers);
    const rl = checkPublicSubLimit(`pub-sub:${contest.id}:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return reply(
        { ok: false, error: "Too many requests. Please wait a moment and try again." },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) },
      );
    }
  }

  const result = await loadIcpcSubmissionDetail(contest, actor, submissionId);
  if (!result.ok) {
    return reply({ ok: false, error: result.error }, result.status);
  }
  return reply({ ok: true, data: result.data });
}
