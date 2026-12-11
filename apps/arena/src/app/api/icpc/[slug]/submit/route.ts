import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, icpcProblems } from "@/db";
import { getIcpcContestBySlug, UUID_RE } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

const SUBMIT_COOLDOWN_MS = 10_000;
const lastSubmitByTeam = new Map<string, number>();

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
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });

  if (!extractBearerToken(request) && !isSameOriginPost(request)) {
    return reply({ ok: false, error: "Cross-origin submission rejected." }, 403);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Sign in to submit." }, 401);

  if (!actor.isStaff && contest.status !== "running") {
    return reply({ ok: false, error: "Submissions are only accepted while the contest is running." }, 403);
  }
  if (!actor.domjudgeTeamId) {
    return reply({ ok: false, error: "No DOMjudge team is linked to your session. Sync teams in Admin Studio first." }, 409);
  }

  const parsed = SubmitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({ ok: false, error: "Invalid submission payload (check problem, language, and code size)." }, 400);
  }

  // Reserve cooldown slot synchronously BEFORE any await to prevent double-submit TOCTOU races.
  const cooldownKey = `${contest.id}:${actor.teamId ?? actor.userId}`;
  const now = Date.now();
  const prev = lastSubmitByTeam.get(cooldownKey) ?? 0;
  if (now - prev < SUBMIT_COOLDOWN_MS) {
    const waitSec = Math.ceil((SUBMIT_COOLDOWN_MS - (now - prev)) / 1000);
    return reply({ ok: false, error: `Please wait ${waitSec}s before submitting again.` }, 429);
  }
  lastSubmitByTeam.delete(cooldownKey);
  lastSubmitByTeam.set(cooldownKey, now);
  if (lastSubmitByTeam.size > 2000) {
    for (const [k, t] of lastSubmitByTeam) {
      if (now - t > SUBMIT_COOLDOWN_MS * 2) lastSubmitByTeam.delete(k);
    }
    while (lastSubmitByTeam.size > 2000) {
      const oldest = lastSubmitByTeam.keys().next().value;
      if (oldest === undefined) break;
      lastSubmitByTeam.delete(oldest);
    }
  }

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, parsed.data.problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem || !problem.domjudgeProblemId) {
    lastSubmitByTeam.delete(cooldownKey);
    return reply({ ok: false, error: "Problem is not linked to DOMjudge yet." }, 404);
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    lastSubmitByTeam.delete(cooldownKey);
    return reply({ ok: false, error: "Judge backend is not connected." }, 503);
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

    return reply({
      ok: true,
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
    lastSubmitByTeam.delete(cooldownKey);
    console.error("[icpc] submitSolution failed:", err);
    return reply({ ok: false, error: "Judge rejected the submission. Please try again." }, 502);
  }
}
