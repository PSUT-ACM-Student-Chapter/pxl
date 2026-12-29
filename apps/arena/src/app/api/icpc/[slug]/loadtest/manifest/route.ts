import { and, asc, eq, ilike } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getIcpcContestBySlug, hasIcpcPermission, mintTeamSessionToken } from "@/lib/icpc";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import { mintLoadTestToken } from "@/lib/icpc-loadtest";
import {
  isLoadTestEnvironmentAllowed,
  LOADTEST_TEAM_USERNAME_PREFIX,
} from "@/lib/icpc-loadtest-core";
import {
  buildSignedStatementPdfPath,
  mintStatementPdfToken,
} from "@/lib/icpc-statement-token";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/icpc/[slug]/loadtest/manifest
 * Exports a ready-to-drop `.lab-manifest.json` for standalone `icpc-lab` (zero repo needed!)
 * containing contest problems, signed Bearer session tokens for synthetic guest load-test teams
 * ONLY, a live telemetry bridge `reportUrl` + `runToken`, and (for global icpc.manage) `labControlToken`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (
    !isLoadTestEnvironmentAllowed(process.env, [
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
      request.url,
    ])
  ) {
    return Response.json(
      { ok: false, error: "Staging manifest export is disabled in production." },
      { status: 403, headers: NO_STORE },
    );
  }

  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Unauthorized." },
      { status: 401, headers: NO_STORE },
    );
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: NO_STORE },
    );
  }

  const [canManageContest, canGlobalManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasIcpcPermission(user, "icpc.manage"),
  ]);
  if (!canManageContest) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: NO_STORE },
    );
  }

  const origin = (await baseUrl()).replace(/\/+$/, "");
  if (!isLoadTestEnvironmentAllowed(process.env, [origin])) {
    return Response.json(
      { ok: false, error: "Staging manifest export is disabled for production origins." },
      { status: 403, headers: NO_STORE },
    );
  }

  const [problems, teams] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        timeLimitMs: icpcProblems.timeLimitMs,
        memoryLimitMb: icpcProblems.memoryLimitMb,
        statementPath: icpcProblems.statementPath,
        statementVersion: icpcProblems.statementVersion,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    // Always restrict manifest tokens strictly to synthetic guest loadtest-team* accounts
    // so real contest teams' credentials are never exported into plaintext files.
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        loginUsername: icpcTeams.loginUsername,
      })
      .from(icpcTeams)
      .where(
        and(
          eq(icpcTeams.contestId, contest.id),
          eq(icpcTeams.category, "guest"),
          ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
        ),
      )
      .orderBy(asc(icpcTeams.loginUsername))
      .limit(400),
  ]);

  if (problems.length === 0) {
    return Response.json(
      { ok: false, error: "Add at least one contest problem before exporting a load-test manifest." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (teams.length === 0) {
    return Response.json(
      { ok: false, error: "Provision synthetic load-test teams (Step 1) before exporting a manifest." },
      { status: 400, headers: NO_STORE },
    );
  }

  const runToken = mintLoadTestToken(contest.id, "telemetry");
  const labControlToken = canGlobalManage
    ? mintLoadTestToken(contest.id, "control")
    : undefined;

  let pdfUrl: string | undefined;
  const pdfProblem = problems.find((p) => Boolean(p.statementPath));
  if (pdfProblem) {
    const token = mintStatementPdfToken({
      contestId: contest.id,
      target: pdfProblem.id,
      version: String(pdfProblem.statementVersion ?? 1),
    });
    if (token) {
      pdfUrl = buildSignedStatementPdfPath(contest.slug, pdfProblem.id, token);
    }
  }

  const manifest = {
    contestId: contest.id,
    contestSlug: contest.slug,
    contestTitle: contest.title,
    targetUrl: origin,
    ...(pdfUrl ? { pdfUrl } : {}),
    reportUrl: `${origin}/api/icpc/${encodeURIComponent(contest.slug)}/loadtest/telemetry`,
    runToken,
    ...(labControlToken ? { labControlToken } : {}),
    ...(contest.projectorKey ? { projectorKey: contest.projectorKey } : {}),
    problems: problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      timeLimitMs: p.timeLimitMs,
      memoryLimitMb: p.memoryLimitMb,
      caseCount: 1,
    })),
    teams: teams.map((t) => ({
      teamId: t.id,
      name: t.name,
      bearerToken: mintTeamSessionToken(contest.id, t.id),
    })),
    seededAt: new Date().toISOString(),
  };

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name ?? user.email ?? "Admin",
    action: "role_policy_update",
    targetType: "contest",
    targetId: contest.id,
    summary: `Exported staging load-test manifest (${teams.length} synthetic teams${labControlToken ? ", with remote control token" : ""}).`,
    details: { syntheticTeamCount: teams.length, hasControlToken: Boolean(labControlToken) },
  }).catch(() => {});

  const safeFileSlug = contest.slug.replace(/[^a-zA-Z0-9_-]+/g, "-") || "contest";
  const body = JSON.stringify(manifest, null, 2) + "\n";

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeFileSlug}-lab-manifest.json"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
