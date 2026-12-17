import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, icpcProblems, icpcSubmissionReviews, icpcTeams } from "@/db";
import { getIcpcContestBySlug, UUID_RE } from "@/lib/icpc";
import { getDomjudgeClient, groupSubmissionsByTeam, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { resolveEffectiveVerdict } from "@/lib/icpc-rules";
import { notifyIcpcJudgesNewSubmissionReview } from "@/lib/icpc-staff-notify";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

const globalForSubmitCooldown = globalThis as typeof globalThis & {
  __pxlIcpcLastSubmitByTeam?: Map<string, number>;
};
const lastSubmitByTeam = (globalForSubmitCooldown.__pxlIcpcLastSubmitByTeam ??= new Map<string, number>());

const LANG_MAP: Record<string, { domjudgeLang: string; ext: string }> = {
  cpp: { domjudgeLang: "cpp", ext: "cpp" },
  java: { domjudgeLang: "java", ext: "java" },
  python: { domjudgeLang: "python3", ext: "py" },
};

const SubmitSchema = z.object({
  problemId: z.string().regex(UUID_RE),
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().min(1).max(128_000),
  filename: z.string().max(120).optional(),
});

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "POST, OPTIONS");
}

function normalizeSubmitFilename(raw: string | undefined, ext: string): string {
  const base = (raw ?? "")
    .trim()
    .replace(/^.+[/\\]/, "")
    .replace(/^\.+/, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/\.[^.]+$/, "");
  const cleanBase = base || (ext === "java" ? "Main" : "solution");
  return `${cleanBase}.${ext}`;
}

/**
 * POST /api/icpc/[slug]/submit
 * 1-click contest submission from PXL IDE (or Arena) -> DOMjudge CLICS API.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "POST, OPTIONS");
  const reply = (data: unknown, status = 200, extraHeaders?: Record<string, string>) =>
    Response.json(data, { status, headers: { ...cors, ...extraHeaders } });

  if (!extractBearerToken(request) && !isSameOriginPost(request)) {
    return reply({ ok: false, error: "Cross-origin submission rejected." }, 403);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Sign in to submit." }, 401);

  const effective = await getEffectiveContestState(contest);
  const { isRunningWindow, upsolvingActive } = effective;

  if (!actor.isStaff && !isRunningWindow && !upsolvingActive) {
    return reply({ ok: false, error: "Submissions are only accepted while the contest is running." }, 403);
  }
  // Enforce Strict IDE policy server-side for non-staff contestants during the live contest window.
  if (!actor.isStaff && isRunningWindow && contest.idePolicy === "strict_ide" && actor.authSource !== "bearer") {
    return reply(
      { ok: false, error: "Strict IDE mode is enabled — please submit directly from PXL IDE." },
      403,
    );
  }
  if (!actor.domjudgeTeamId) {
    return reply({ ok: false, error: "No DOMjudge team is linked to your session. Sync teams in Admin Studio first." }, 409);
  }
  let teamMeta: { isDisqualified: boolean; name: string; lab: string | null; seat: string | null } | null = null;
  if (actor.teamId) {
    const [teamRow] = await db
      .select({
        isDisqualified: icpcTeams.isDisqualified,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, actor.teamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    teamMeta = teamRow ?? null;
    if (!actor.isStaff && teamRow?.isDisqualified) {
      return reply({ ok: false, error: "Your team has been disqualified from submitting in this contest." }, 403);
    }
  }

  const parsed = SubmitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({ ok: false, error: "Invalid submission payload (check problem, language, and code size)." }, 400);
  }

  // Reserve cooldown slot synchronously BEFORE any await to prevent double-submit TOCTOU races.
  const cooldownSec = Math.max(0, Math.min(300, contest.submissionCooldownSec ?? 10));
  const cooldownMs = cooldownSec * 1000;
  const cooldownKey = `${contest.id}:${actor.teamId ?? actor.userId}`;
  const now = Date.now();
  const prev = lastSubmitByTeam.get(cooldownKey) ?? 0;
  if (cooldownMs > 0 && now - prev < cooldownMs) {
    const retryAfterSec = Math.ceil((cooldownMs - (now - prev)) / 1000);
    return reply(
      { ok: false, error: `Please wait ${retryAfterSec}s before submitting again.`, retryAfterSec },
      429,
      { "Retry-After": String(retryAfterSec) },
    );
  }
  if (cooldownMs > 0) {
    lastSubmitByTeam.delete(cooldownKey);
    lastSubmitByTeam.set(cooldownKey, now);
    while (lastSubmitByTeam.size > 2000) {
      const oldest = lastSubmitByTeam.keys().next().value;
      if (oldest === undefined) break;
      lastSubmitByTeam.delete(oldest);
    }
  }

  const rollbackCooldown = () => {
    if (cooldownMs > 0 && lastSubmitByTeam.get(cooldownKey) === now) {
      if (prev > 0) lastSubmitByTeam.set(cooldownKey, prev);
      else lastSubmitByTeam.delete(cooldownKey);
    }
  };

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, parsed.data.problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem || !problem.domjudgeProblemId) {
    rollbackCooldown();
    return reply({ ok: false, error: "Problem is not linked to DOMjudge yet." }, 404);
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    rollbackCooldown();
    return reply({ ok: false, error: "Judge backend is not connected." }, 503);
  }

  if (contest.blockPostAcSubmissions && !actor.isStaff && !upsolvingActive) {
    try {
      const allSubs = await dj.listSubmissionsCached(contest.domjudgeContestId, 3_000);
      const teamSubs = groupSubmissionsByTeam(allSubs).get(actor.domjudgeTeamId) ?? [];
      const teamProbSubIds = teamSubs
        .filter((s) => s.problem_id === problem.domjudgeProblemId)
        .map((s) => s.id);
      let alreadyAc = false;
      if (teamProbSubIds.length > 0) {
        if (contest.judgingMode === "auto_manual") {
          const acRows = await db
            .select({ id: icpcSubmissionReviews.id })
            .from(icpcSubmissionReviews)
            .where(
              and(
                eq(icpcSubmissionReviews.contestId, contest.id),
                eq(icpcSubmissionReviews.verdict, "AC"),
                inArray(icpcSubmissionReviews.domjudgeSubmissionId, teamProbSubIds),
              ),
            )
            .limit(1);
          alreadyAc = acRows.length > 0;
        } else {
          const allJudgements = await dj.listJudgementsCached(contest.domjudgeContestId, 3_000);
          const latestJudgementBySub = latestJudgementsBySubmission(allJudgements);
          alreadyAc = teamProbSubIds.some(
            (subId) => resolveEffectiveVerdict("auto", latestJudgementBySub.get(subId)?.verdict, null) === "AC",
          );
        }
      }
      if (alreadyAc) {
        rollbackCooldown();
        return reply(
          {
            ok: false,
            error: `Problem ${problem.letter} is already Accepted — re-submissions after Accepted are disabled for this contest.`,
          },
          409,
        );
      }
    } catch {
      // If DOMjudge list momentarily fails, don't block submission with a false positive.
    }
  }

  const langInfo = LANG_MAP[parsed.data.language];
  const safeFilename = normalizeSubmitFilename(parsed.data.filename, langInfo.ext);

  try {
    const sub = await dj.submitSolution(contest.domjudgeContestId, {
      problemId: problem.domjudgeProblemId,
      languageId: langInfo.domjudgeLang,
      code: parsed.data.code,
      filename: safeFilename,
      teamId: actor.domjudgeTeamId,
    });

    // `dj.submitSolution` already soft-expires only `submissions` without breaking singleflight
    // coalescing or nuking judgements/clarifications/scoreboard caches under burst load.

    if (contest.judgingMode === "auto_manual") {
      void notifyIcpcJudgesNewSubmissionReview({
        contestId: contest.id,
        slug: contest.slug,
        contestTitle: contest.title,
        submissionId: String(sub.id),
        teamName: teamMeta?.name ?? actor.teamName ?? "Team",
        lab: teamMeta?.lab ?? null,
        seat: teamMeta?.seat ?? null,
        problemLetter: problem.letter,
        language: langInfo.domjudgeLang,
      });
    }

    return reply({
      ok: true,
      cooldownSec,
      upsolving: upsolvingActive,
      submission: {
        id: sub.id,
        problemId: problem.id,
        problemLetter: problem.letter,
        language: langInfo.domjudgeLang,
        verdict: "PENDING",
        maxRunTimeMs: null,
        contestTime: sub.contest_time,
        time: sub.time,
      },
    });
  } catch (err) {
    rollbackCooldown();
    console.error("[icpc] submitSolution failed:", err);
    return reply(
      {
        ok: false,
        error: upsolvingActive
          ? "Judge backend rejected the upsolving submission. Ask an organizer to ensure DOMjudge's practice window is open or use the Codeforces upsolving link."
          : "Judge rejected the submission. Please try again.",
      },
      502,
    );
  }
}
