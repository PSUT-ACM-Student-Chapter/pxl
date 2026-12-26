import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, icpcPrintJobs, icpcTeams, users } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, getIcpcRolePolicy, hasAnyIcpcPermission, UUID_RE } from "@/lib/icpc";
import { invalidateBalloonQueueCache } from "@/lib/icpc-balloons";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { isSameOriginPost } from "@/lib/icpc-persist";
import {
  checkPrintRateLimit,
  estimatePrintPages,
  PRINT_COOLDOWN_SEC,
  validatePrintRequest,
} from "@/lib/icpc-print-rules";
import { resolveIcpcContestStatus } from "@/lib/icpc-rules";
import { notifyIcpcStaffNewPrintJob } from "@/lib/icpc-staff-notify";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export const dynamic = "force-dynamic";

const MAX_PRINT_BODY_BYTES = 96 * 1024; // 96 KB envelope ceiling for 64 KB code + JSON overhead

async function readCappedJsonBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const clHeader = request.headers.get("content-length");
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, status: 413, error: "Print payload too large." };
    }
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: "Empty request body." };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: "Print payload too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Could not read request body." };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(merged)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: "Invalid JSON payload." };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON payload." };
  }
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, POST, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/print-jobs
 * - Cookie-authenticated staff (when no Bearer token is sent): returns metadata-only lab-filtered
 *   print queue (never transfers bulk `code` during polling). Pass `?jobId=<uuid>` to fetch a
 *   single job's `code` on demand for printing.
 * - Bearer-authenticated or team-cookie contestant: returns only their own team's print metadata.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, POST, OPTIONS");
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const hasBearer = Boolean(extractBearerToken(request));
  const user = hasBearer ? null : await currentUser();
  const isStaff =
    !hasBearer &&
    (await hasAnyIcpcPermission(
      user,
      ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
      contest.id,
    ));

  if (isStaff) {
    const url = new URL(request.url);
    const singleJobId = url.searchParams.get("jobId")?.trim() || null;

    // On-demand single-job source fetch for printing/re-printing.
    // Volunteer runners can only read source code for active `printing` jobs they claimed;
    // managers, judges, and balloon managers can re-print any job in the contest.
    if (singleJobId) {
      if (!UUID_RE.test(singleJobId)) {
        return reply({ ok: false, error: "Invalid job ID." }, 400);
      }
      const canOverride = await hasAnyIcpcPermission(
        user,
        ["icpc.manage", "icpc.judge", "icpc.balloons.manage"],
        contest.id,
      );
      const [job] = await db
        .select({
          id: icpcPrintJobs.id,
          code: icpcPrintJobs.code,
          filename: icpcPrintJobs.filename,
          language: icpcPrintJobs.language,
          lineCount: icpcPrintJobs.lineCount,
          status: icpcPrintJobs.status,
          claimedBy: icpcPrintJobs.claimedBy,
        })
        .from(icpcPrintJobs)
        .where(and(eq(icpcPrintJobs.id, singleJobId), eq(icpcPrintJobs.contestId, contest.id)))
        .limit(1);
      if (!job) return reply({ ok: false, error: "Print job not found." }, 404);
      if (!canOverride && (job.status !== "printing" || job.claimedBy !== user?.id)) {
        return reply(
          { ok: false, error: "Claim this print job first, or ask a coordinator to re-print it." },
          403,
        );
      }
      return reply({
        ok: true,
        job: {
          id: job.id,
          code: job.code,
          filename: job.filename,
          language: job.language,
          lineCount: job.lineCount,
        },
      });
    }

    const labFilter = url.searchParams.get("lab")?.trim() || null;

    const labCondition =
      labFilter === "__unassigned__"
        ? isNull(icpcTeams.lab)
        : labFilter
          ? eq(icpcTeams.lab, labFilter)
          : undefined;

    const [rows, labRows] = await Promise.all([
      db
        .select({
          id: icpcPrintJobs.id,
          teamId: icpcPrintJobs.teamId,
          teamName: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
          filename: icpcPrintJobs.filename,
          language: icpcPrintJobs.language,
          lineCount: icpcPrintJobs.lineCount,
          status: icpcPrintJobs.status,
          claimedBy: icpcPrintJobs.claimedBy,
          claimedAt: icpcPrintJobs.claimedAt,
          deliveredBy: icpcPrintJobs.deliveredBy,
          deliveredAt: icpcPrintJobs.deliveredAt,
          createdAt: icpcPrintJobs.createdAt,
        })
        .from(icpcPrintJobs)
        .innerJoin(icpcTeams, eq(icpcTeams.id, icpcPrintJobs.teamId))
        .where(
          labCondition
            ? and(eq(icpcPrintJobs.contestId, contest.id), labCondition)
            : eq(icpcPrintJobs.contestId, contest.id),
        )
        .orderBy(asc(icpcPrintJobs.createdAt))
        .limit(200),
      db
        .selectDistinct({ lab: icpcTeams.lab })
        .from(icpcPrintJobs)
        .innerJoin(icpcTeams, eq(icpcTeams.id, icpcPrintJobs.teamId))
        .where(eq(icpcPrintJobs.contestId, contest.id)),
    ]);

    const staffIds = new Set<string>();
    for (const r of rows) {
      if (r.claimedBy) staffIds.add(r.claimedBy);
      if (r.deliveredBy) staffIds.add(r.deliveredBy);
    }
    const staffNameById = new Map<string, string>();
    if (staffIds.size > 0) {
      const staffUsers = await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, [...staffIds]));
      for (const u of staffUsers) {
        staffNameById.set(u.id, u.name || u.email);
      }
    }

    const labs = labRows
      .map((r) => r.lab)
      .filter((l): l is string => Boolean(l))
      .sort();

    return reply({
      ok: true,
      labs,
      jobs: rows.map((r) => ({
        id: r.id,
        teamId: r.teamId,
        teamName: r.teamName,
        lab: r.lab,
        seat: r.seat,
        filename: r.filename,
        language: r.language,
        lineCount: r.lineCount,
        pages: estimatePrintPages(r.lineCount),
        status: r.status,
        claimedBy: r.claimedBy,
        claimedByName: r.claimedBy ? (staffNameById.get(r.claimedBy) ?? "Runner") : null,
        claimedAt: r.claimedAt ? r.claimedAt.toISOString() : null,
        deliveredBy: r.deliveredBy,
        deliveredByName: r.deliveredBy ? (staffNameById.get(r.deliveredBy) ?? "Runner") : null,
        deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  }

  // Contestant team view: own print requests only (no other teams' code)
  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor || !actor.teamId) {
    return reply({ ok: false, error: "Unauthorized." }, 401);
  }

  const teamJobs = await db
    .select({
      id: icpcPrintJobs.id,
      filename: icpcPrintJobs.filename,
      language: icpcPrintJobs.language,
      lineCount: icpcPrintJobs.lineCount,
      status: icpcPrintJobs.status,
      createdAt: icpcPrintJobs.createdAt,
    })
    .from(icpcPrintJobs)
    .where(and(eq(icpcPrintJobs.contestId, contest.id), eq(icpcPrintJobs.teamId, actor.teamId)))
    .orderBy(desc(icpcPrintJobs.createdAt))
    .limit(20);

  return reply({
    ok: true,
    jobs: teamJobs.map((j) => ({
      ...j,
      pages: estimatePrintPages(j.lineCount),
      createdAt: j.createdAt.toISOString(),
    })),
  });
}

/**
 * POST /api/icpc/[slug]/print-jobs
 * Contestant team submits source code from PXL IDE to the lab runner print queue.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, POST, OPTIONS");
  const reply = (data: unknown, status = 200, extraHeaders?: HeadersInit) =>
    Response.json(data, {
      status,
      headers: { ...cors, "Cache-Control": "no-store", ...extraHeaders },
    });

  if (!extractBearerToken(request) && !isSameOriginPost(request)) {
    return reply({ ok: false, error: "Cross-origin request rejected." }, 403);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!actor.teamId) {
    return reply({ ok: false, error: "Sign in as a contest team to request code printing." }, 400);
  }

  const rolePolicy = await getIcpcRolePolicy(contest.id);
  if (!actor.isStaff && !rolePolicy.contestantAccess.allowPrintQueue) {
    return reply({ ok: false, error: "Code printing is disabled for contestants in this contest." }, 403);
  }

  const effStatus = resolveIcpcContestStatus(contest.status, contest.startsAt, contest.endsAt);
  if (effStatus !== "running" && !actor.isStaff) {
    return reply(
      { ok: false, error: "Code printing is only available while the contest is running." },
      403,
    );
  }

  if (!actor.isStaff) {
    const [teamRow] = await db
      .select({ isDisqualified: icpcTeams.isDisqualified })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, actor.teamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    if (teamRow?.isDisqualified) {
      return reply({ ok: false, error: "Disqualified teams cannot submit print requests." }, 403);
    }
  }

  const parsedBody = await readCappedJsonBody(request, MAX_PRINT_BODY_BYTES);
  if (!parsedBody.ok) {
    return reply({ ok: false, error: parsedBody.error }, parsedBody.status);
  }

  const validated = validatePrintRequest(parsedBody.data);
  if (!validated.ok) {
    return reply({ ok: false, error: validated.error }, 400);
  }

  const teamId = actor.teamId;
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`icpc_print:${contest.id}:${teamId}`}))`,
    );

    const existing = await tx
      .select({ createdAt: icpcPrintJobs.createdAt })
      .from(icpcPrintJobs)
      .where(
        and(
          eq(icpcPrintJobs.contestId, contest.id),
          eq(icpcPrintJobs.teamId, teamId),
          ne(icpcPrintJobs.status, "cancelled"),
        ),
      )
      .orderBy(desc(icpcPrintJobs.createdAt));

    const lastMs = existing[0] ? existing[0].createdAt.getTime() : null;
    const rate = checkPrintRateLimit(lastMs, existing.length, Date.now());
    if (!rate.ok) {
      return { ok: false as const, error: rate.error, retryAfterSec: rate.retryAfterSec };
    }

    const [created] = await tx
      .insert(icpcPrintJobs)
      .values({
        contestId: contest.id,
        teamId,
        filename: validated.filename,
        language: validated.language,
        code: validated.code,
        lineCount: validated.lineCount,
        status: "queued",
      })
      .returning({
        id: icpcPrintJobs.id,
        filename: icpcPrintJobs.filename,
        language: icpcPrintJobs.language,
        lineCount: icpcPrintJobs.lineCount,
        status: icpcPrintJobs.status,
        createdAt: icpcPrintJobs.createdAt,
      });

    return { ok: true as const, created };
  });

  if (!result.ok) {
    return reply(
      { ok: false, error: result.error, retryAfterSec: result.retryAfterSec },
      429,
      result.retryAfterSec ? { "Retry-After": String(result.retryAfterSec) } : undefined,
    );
  }

  invalidateBalloonQueueCache(contest.id, { eventType: "print" });

  const teamMeta = await db
    .select({ name: icpcTeams.name, lab: icpcTeams.lab, seat: icpcTeams.seat })
    .from(icpcTeams)
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
    .limit(1)
    .then((r) => r[0] ?? null)
    .catch(() => null);

  void notifyIcpcStaffNewPrintJob({
    contestId: contest.id,
    slug: contest.slug,
    contestTitle: contest.title,
    printJobId: result.created.id,
    teamName: teamMeta?.name ?? actor.teamName ?? "Team",
    lab: teamMeta?.lab ?? null,
    seat: teamMeta?.seat ?? null,
    filename: result.created.filename,
    pages: validated.pages,
  });

  return reply(
    {
      ok: true,
      cooldownSec: PRINT_COOLDOWN_SEC,
      job: {
        ...result.created,
        pages: validated.pages,
        createdAt: result.created.createdAt.toISOString(),
      },
    },
    201,
  );
}
