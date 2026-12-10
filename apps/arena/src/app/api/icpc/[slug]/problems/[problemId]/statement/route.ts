import { and, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  readProblemStatementPdf,
  UUID_RE,
} from "@/lib/icpc";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";

function corsWithCreds(origin: string | null): Record<string, string> {
  const base = ideCorsHeaders(origin, "GET, OPTIONS");
  if (origin && isAllowedIdeOrigin(origin)) {
    return { ...base, "Access-Control-Allow-Credentials": "true" };
  }
  return base;
}

export function OPTIONS(request: Request) {
  const res = ideOptionsResponse(request, "GET, OPTIONS");
  const origin = request.headers.get("origin");
  if (origin && isAllowedIdeOrigin(origin)) {
    res.headers.set("Access-Control-Allow-Credentials", "true");
  }
  return res;
}

/**
 * GET /api/icpc/[slug]/problems/[problemId]/statement
 * Serves the cached PDF statement with immutable versioned ETag so minute-0 opens
 * never hit DOMjudge. Gated by contest start time and participant/staff authorization.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; problemId: string }> },
) {
  const { slug, problemId } = await context.params;
  const cors = corsWithCreds(request.headers.get("origin"));

  if (!UUID_RE.test(problemId)) {
    return new Response("Problem not found", { status: 404, headers: cors });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return new Response("Contest not found", { status: 404, headers: cors });

  const contestStarted = contest.status === "running" || contest.status === "ended" || contest.status === "archived";
  const teamSession = await getCurrentIcpcTeamSession();
  const hasValidTeamCookie = Boolean(teamSession && teamSession.contestId === contest.id);

  // Fast path for authenticated contest teams during an open contest (zero extra permission queries).
  let authorized = contestStarted && hasValidTeamCookie;

  if (!authorized) {
    const user = await currentUser();
    const isStaff = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id);
    if (isStaff) {
      authorized = true;
    } else if (!contestStarted) {
      return new Response("Statements unlock when the contest begins.", { status: 403, headers: cors });
    } else if (contest.status === "ended" || contest.status === "archived") {
      authorized = Boolean(user);
    } else if (user) {
      // During a running contest, require actual team membership for Arena-account users.
      const [member] = await db
        .select({ id: icpcTeamMembers.id })
        .from(icpcTeamMembers)
        .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
        .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeamMembers.userId, user.id)))
        .limit(1);
      authorized = Boolean(member);
    }
  }

  if (!authorized) {
    return new Response("Sign in with a registered team to view problem statements.", { status: 401, headers: cors });
  }

  const [problem] = await db
    .select({ id: icpcProblems.id, letter: icpcProblems.letter, statementVersion: icpcProblems.statementVersion })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return new Response("Problem not found", { status: 404, headers: cors });

  const etag = `"icpc-${problem.id}-v${problem.statementVersion}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { ...cors, ETag: etag } });
  }

  const pdfBytes = await readProblemStatementPdf(contest.id, problem.id);
  if (!pdfBytes) {
    return new Response("No PDF statement uploaded for this problem yet.", { status: 404, headers: cors });
  }

  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="Problem-${problem.letter}.pdf"`,
      ETag: etag,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
