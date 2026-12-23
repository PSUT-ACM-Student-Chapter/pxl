import { getIcpcContestBySlug } from "@/lib/icpc";
import { upsertIcpcTeamFiles } from "@/lib/icpc-code-archive";
import { isContestEndedOrArchived, sanitizeTeamFilesBatch } from "@/lib/icpc-code-policy";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { createWorkspaceRateLimiter } from "@/lib/ide-workspace";

// PUT /api/icpc/[slug]/team-files
// Syncs a team's latest IDE workspace files during an active ICPC contest (or upsolving)
// so every modified file (including unsubmitted drafts) is preserved for post-contest access.

const ALLOWED_METHODS = "PUT, OPTIONS";
const MAX_BODY_BYTES = 1_500_000;
const checkRateLimit = createWorkspaceRateLimiter(2_000);

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, ALLOWED_METHODS);
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const origin = request.headers.get("origin");
  const cors = ideCorsHeaders(origin, ALLOWED_METHODS);
  const reply = (data: unknown, status = 200, extra?: Record<string, string>) =>
    Response.json(data, {
      status,
      headers: { ...cors, "Cache-Control": "no-store", ...extra },
    });

  const hasBearer = Boolean(extractBearerToken(request));
  if (hasBearer) {
    if (origin && !isAllowedIdeOrigin(origin)) {
      return reply({ ok: false, error: "Forbidden." }, 403);
    }
  } else if (!isSameOriginPost(request)) {
    return reply({ ok: false, error: "Forbidden." }, 403);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!actor.teamId) {
    return reply({ ok: true, saved: 0, skipped: "no_team" });
  }

  const effective = await getEffectiveContestState(contest);
  if (!effective.isRunningWindow && !effective.upsolvingActive) {
    const ended = isContestEndedOrArchived(effective.status);
    return reply({ ok: true, saved: 0, active: false, ended });
  }

  const rl = checkRateLimit(`icpc-files:${contest.id}:${actor.teamId}`, 20, 60_000);
  if (!rl.allowed) {
    return reply(
      { ok: false, error: "Syncing too frequently." },
      429,
      { "Retry-After": String(rl.retryAfterSeconds) },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return reply({ ok: false, error: "Payload too large." }, 413);
  }

  const rawText = await request.text().catch(() => null);
  if (rawText === null) return reply({ ok: false, error: "Invalid request body." }, 400);
  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return reply({ ok: false, error: "Payload too large." }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return reply({ ok: false, error: "Invalid JSON." }, 400);
  }

  const rawFiles =
    body && typeof body === "object" && "files" in body
      ? (body as { files?: unknown }).files
      : null;
  const sanitized = sanitizeTeamFilesBatch(rawFiles);
  if (!sanitized.ok) {
    return reply({ ok: false, error: sanitized.error }, 400);
  }
  if (sanitized.files.length === 0) {
    return reply({ ok: true, saved: 0, skippedCap: 0 });
  }

  const res = await upsertIcpcTeamFiles(contest.id, actor.teamId, sanitized.files);
  return reply({ ok: true, saved: res.saved, skippedCap: res.skippedCap });
}
