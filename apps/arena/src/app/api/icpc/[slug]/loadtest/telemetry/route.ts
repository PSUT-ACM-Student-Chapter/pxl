import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import {
  clearLoadTestTelemetry,
  extractBearerToken,
  getLoadTestTelemetry,
  readTextWithLimit,
  recordLoadTestTelemetry,
  verifyLoadTestToken,
} from "@/lib/icpc-loadtest";
import {
  isLoadTestEnvironmentAllowed,
  normalizeLoadTestPayload,
} from "@/lib/icpc-loadtest-core";

export const dynamic = "force-dynamic";

const MAX_TELEMETRY_BODY_BYTES = 256 * 1024;
const NO_STORE = { "Cache-Control": "no-store" } as const;

function requestOrigins(request: Request): (string | null)[] {
  return [
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
    request.url,
  ];
}

function blockedOnProdResponse() {
  return Response.json(
    { ok: false, error: "Staging Load-Test telemetry bridge is disabled in production." },
    { status: 403, headers: NO_STORE },
  );
}

async function authorizeStaffContest(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<{ ok: true; contestId: string } | { ok: false; response: Response }> {
  if (!isLoadTestEnvironmentAllowed(process.env, requestOrigins(request))) {
    return { ok: false, response: blockedOnProdResponse() };
  }
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Unauthorized." },
        { status: 401, headers: NO_STORE },
      ),
    };
  }
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Contest not found." },
        { status: 404, headers: NO_STORE },
      ),
    };
  }
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Forbidden." },
        { status: 403, headers: NO_STORE },
      ),
    };
  }
  return { ok: true, contestId: contest.id };
}

/**
 * POST /api/icpc/[slug]/loadtest/telemetry
 * Accepts live or final telemetry snapshots from external `icpc-lab` or `pxl-worker loadtest`
 * authenticated via a short-lived HMAC Bearer `runToken` scoped to this contest.
 * Zero Postgres writes: stores only in a bounded in-memory ring buffer.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isLoadTestEnvironmentAllowed(process.env, requestOrigins(request))) {
    return blockedOnProdResponse();
  }

  // Verify HMAC Bearer token BEFORE touching Postgres so unauthenticated callers
  // cannot enumerate contest slugs or trigger DB reads.
  const bearer = extractBearerToken(request);
  const verified = verifyLoadTestToken(bearer, "telemetry");
  if (!verified) {
    return Response.json(
      { ok: false, error: "Invalid or expired load-test telemetry token." },
      { status: 401, headers: NO_STORE },
    );
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest || verified.contestId !== contest.id) {
    return Response.json(
      { ok: false, error: "Invalid or expired load-test telemetry token." },
      { status: 401, headers: NO_STORE },
    );
  }

  const bodyRes = await readTextWithLimit(request, MAX_TELEMETRY_BODY_BYTES);
  if (!bodyRes.ok) {
    return Response.json(
      { ok: false, error: bodyRes.error },
      { status: bodyRes.status, headers: NO_STORE },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyRes.text);
  } catch {
    return Response.json(
      { ok: false, error: "Telemetry body must be valid JSON." },
      { status: 400, headers: NO_STORE },
    );
  }

  const normalized = normalizeLoadTestPayload(parsed);
  if (!normalized) {
    return Response.json(
      { ok: false, error: "Unrecognized load-test telemetry schema." },
      { status: 400, headers: NO_STORE },
    );
  }

  recordLoadTestTelemetry(contest.id, normalized);
  return Response.json(
    { ok: true, receivedAt: normalized.receivedAt },
    { headers: NO_STORE },
  );
}

/**
 * GET /api/icpc/[slug]/loadtest/telemetry
 * Staff-gated read of the live in-memory telemetry snapshot + recent trend samples.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const auth = await authorizeStaffContest(request, context);
  if (!auth.ok) return auth.response;

  const telemetry = getLoadTestTelemetry(auth.contestId);
  return Response.json({ ok: true, ...telemetry }, { headers: NO_STORE });
}

/**
 * DELETE /api/icpc/[slug]/loadtest/telemetry
 * Clears in-memory load-test telemetry for this contest.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const auth = await authorizeStaffContest(request, context);
  if (!auth.ok) return auth.response;

  clearLoadTestTelemetry(auth.contestId);
  return Response.json({ ok: true }, { headers: NO_STORE });
}
