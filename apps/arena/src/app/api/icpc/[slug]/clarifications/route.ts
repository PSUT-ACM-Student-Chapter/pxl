import type { IcpcClarificationsResponse } from "@pxl/ide-protocol/icpc";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, icpcProblems, icpcTeams } from "@/db";
import { getIcpcContestBySlug, getIcpcContestProblemsCached, getIcpcRolePolicy, UUID_RE } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { jsonWithEtag } from "@/lib/icpc-etag";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { invalidateJudgeConsoleCache } from "@/lib/icpc-judge";
import { publishIcpcJudgeEvent } from "@/lib/icpc-judge-events";
import {
  createNativeClarification,
  isNativeBackedContest,
  listNativeClarifications,
} from "@/lib/icpc-native-judge";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import { notifyIcpcJudgesNewClarification } from "@/lib/icpc-staff-notify";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

const CLAR_COOLDOWN_MS = 15_000;
const globalForClarCooldown = globalThis as typeof globalThis & {
  __pxlIcpcLastClarByTeam?: Map<string, number>;
};
const lastClarByTeam = (globalForClarCooldown.__pxlIcpcLastClarByTeam ??= new Map<string, number>());

const ClarSchema = z.object({
  text: z.string().trim().min(2).max(2000),
  problemId: z.string().regex(UUID_RE).nullable().optional(),
});

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, POST, OPTIONS");
}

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

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);

  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  if (!actor.isStaff && !contestStarted) {
    return jsonWithEtag(request, { ok: true, clarifications: [] } satisfies IcpcClarificationsResponse, { cors });
  }
  if (!actor.isStaff) {
    const rolePolicy = await getIcpcRolePolicy(contest.id);
    if (!rolePolicy.contestantAccess.allowClarifications) {
      return jsonWithEtag(request, { ok: true, clarifications: [] } satisfies IcpcClarificationsResponse, { cors });
    }
  }

  if (isNativeBackedContest(contest.judgeBackend)) {
    try {
      const problems = await getIcpcContestProblemsCached(contest.id);
      const problemLetterById = new Map(problems.map((p) => [p.id, p.letter]));
      const clarifications = await listNativeClarifications({
        contestId: contest.id,
        isStaff: actor.isStaff,
        teamId: actor.teamId,
        problemLetterById,
      });
      return jsonWithEtag(
        request,
        { ok: true, degraded: false, clarifications } satisfies IcpcClarificationsResponse,
        { cors },
      );
    } catch {
      return reply({ ok: true, degraded: true, clarifications: [] } satisfies IcpcClarificationsResponse);
    }
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return jsonWithEtag(request, { ok: true, clarifications: [] } satisfies IcpcClarificationsResponse, { cors });
  }

  try {
    const [allClars, problems] = await Promise.all([
      dj.listClarificationsCached(contest.domjudgeContestId, 4_000),
      getIcpcContestProblemsCached(contest.id),
    ]);
    const letterByDjProb = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p.letter]));

    const visible = actor.isStaff
      ? allClars
      : allClars.filter(
          (c) =>
            (c.from_team_id === null && c.to_team_id === null) || // global judge broadcast
            (actor.domjudgeTeamId && (c.from_team_id === actor.domjudgeTeamId || c.to_team_id === actor.domjudgeTeamId)),
        );

    return jsonWithEtag(
      request,
      {
        ok: true,
        degraded: false,
        clarifications: visible.map((c) => ({
          id: c.id,
          fromJudge: c.from_team_id === null,
          isBroadcast: c.from_team_id === null && c.to_team_id === null,
          problemLetter: c.problem_id ? (letterByDjProb.get(c.problem_id) ?? null) : null,
          text: c.text,
          time: c.time,
          contestTime: c.contest_time,
          replyToId: c.reply_to_id,
        })),
      } satisfies IcpcClarificationsResponse,
      { cors },
    );
  } catch {
    return reply({ ok: true, degraded: true, clarifications: [] } satisfies IcpcClarificationsResponse);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, POST, OPTIONS");
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });

  if (!extractBearerToken(request) && !isSameOriginPost(request)) {
    return reply({ ok: false, error: "Cross-origin clarification rejected." }, 403);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const actor = await resolveIcpcApiActor(request, contest.id);
  if (!actor) return reply({ ok: false, error: "Unauthorized." }, 401);

  const [effective, rolePolicy] = await Promise.all([
    getEffectiveContestState(contest),
    getIcpcRolePolicy(contest.id),
  ]);
  const nativeBacked = isNativeBackedContest(contest.judgeBackend);
  if (!actor.isStaff && !rolePolicy.contestantAccess.allowClarifications) {
    return reply({ ok: false, error: "Clarifications are disabled for contestants in this contest." }, 403);
  }
  if (!actor.isStaff && !effective.isRunningWindow) {
    return reply({ ok: false, error: "Clarifications are only open while the contest is running." }, 403);
  }
  if (!nativeBacked && !actor.isStaff && !actor.domjudgeTeamId) {
    return reply({ ok: false, error: "Your team is not synced with DOMjudge yet. Ask a judge/admin." }, 409);
  }
  if (nativeBacked && !actor.isStaff && !actor.teamId) {
    return reply({ ok: false, error: "No team is linked to your session." }, 409);
  }
  if (!actor.isStaff && actor.teamId) {
    if (actor.isDisqualified) {
      return reply({ ok: false, error: "Your team has been disqualified from this contest." }, 403);
    }
    if (actor.isDisqualified === undefined) {
      const [teamRow] = await db
        .select({ isDisqualified: icpcTeams.isDisqualified })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.id, actor.teamId), eq(icpcTeams.contestId, contest.id)))
        .limit(1);
      if (teamRow?.isDisqualified) {
        return reply({ ok: false, error: "Your team has been disqualified from this contest." }, 403);
      }
    }
  }

  const parsed = ClarSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: "Clarification text must be 2–2000 characters." }, 400);

  const cooldownKey = `${contest.id}:${actor.teamId ?? actor.userId}`;
  const now = Date.now();
  const prev = lastClarByTeam.get(cooldownKey) ?? 0;
  if (!actor.isStaff && now - prev < CLAR_COOLDOWN_MS) {
    const waitSec = Math.ceil((CLAR_COOLDOWN_MS - (now - prev)) / 1000);
    return reply({ ok: false, error: `Please wait ${waitSec}s before asking another clarification.` }, 429);
  }
  // Set synchronously before any await to prevent concurrent burst races.
  if (!actor.isStaff) {
    lastClarByTeam.delete(cooldownKey);
    lastClarByTeam.set(cooldownKey, now);
    if (lastClarByTeam.size > 2000) {
      for (const [k, t] of lastClarByTeam) {
        if (now - t > CLAR_COOLDOWN_MS * 2) lastClarByTeam.delete(k);
      }
      while (lastClarByTeam.size > 2000) {
        const oldest = lastClarByTeam.keys().next().value;
        if (oldest === undefined) break;
        lastClarByTeam.delete(oldest);
      }
    }
  }

  const rollbackCooldown = () => {
    if (!actor.isStaff && lastClarByTeam.get(cooldownKey) === now) {
      if (prev > 0) lastClarByTeam.set(cooldownKey, prev);
      else lastClarByTeam.delete(cooldownKey);
    }
  };

  let djProbId: string | null = null;
  let probLetter: string | null = null;
  let validatedProblemId: string | null = null;
  if (parsed.data.problemId) {
    const [prob] = await db
      .select({
        id: icpcProblems.id,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        letter: icpcProblems.letter,
      })
      .from(icpcProblems)
      .where(and(eq(icpcProblems.id, parsed.data.problemId), eq(icpcProblems.contestId, contest.id)))
      .limit(1);
    validatedProblemId = prob?.id ?? null;
    djProbId = prob?.domjudgeProblemId ?? null;
    probLetter = prob?.letter ?? null;
  }

  if (nativeBacked) {
    try {
      const created = await createNativeClarification({
        contestId: contest.id,
        contestStartsAtMs: effective.startsAtMs,
        problemId: validatedProblemId,
        fromTeamId: actor.isStaff ? null : actor.teamId,
        body: parsed.data.text,
        isBroadcast: actor.isStaff,
        authorRole: actor.isStaff ? "judge" : "team",
        authorUserId: actor.userId,
      });
      invalidateJudgeConsoleCache(contest.id);
      publishIcpcJudgeEvent({
        type: "clarification",
        contestId: contest.id,
        problemLetter: probLetter,
        teamName: actor.teamName ?? null,
      });
      if (!actor.isStaff) {
        void notifyIcpcJudgesNewClarification({
          contestId: contest.id,
          slug: contest.slug,
          contestTitle: contest.title,
          clarificationId: created.id,
          teamName: actor.teamName ?? "Team",
          lab: actor.lab,
          seat: actor.seat,
          problemLetter: probLetter,
          text: parsed.data.text,
        });
      }
      return reply({ ok: true, id: created.id });
    } catch (err) {
      rollbackCooldown();
      console.error("[icpc] native clarification failed:", err);
      return reply({ ok: false, error: "Could not save clarification. Please try again." }, 500);
    }
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    rollbackCooldown();
    return reply({ ok: false, error: "Judge backend is not connected." }, 503);
  }

  try {
    // Always attribute non-staff clarifications to `from_team_id` so they never become judge broadcasts.
    const created = await dj.createClarification(contest.domjudgeContestId, {
      text: parsed.data.text,
      problem_id: djProbId,
      from_team_id: actor.isStaff ? null : actor.domjudgeTeamId,
    });
    // `dj.createClarification` already soft-expires `clarifications` without wiping submissions/scoreboard caches.
    invalidateJudgeConsoleCache(contest.id);
    publishIcpcJudgeEvent({
      type: "clarification",
      contestId: contest.id,
      problemLetter: probLetter,
      teamName: actor.teamName ?? (actor.domjudgeTeamId ? `Team ${actor.domjudgeTeamId}` : null),
    });
    if (!actor.isStaff) {
      void notifyIcpcJudgesNewClarification({
        contestId: contest.id,
        slug: contest.slug,
        contestTitle: contest.title,
        clarificationId: created.id,
        teamName: actor.teamName ?? `Team ${actor.domjudgeTeamId}`,
        lab: actor.lab,
        seat: actor.seat,
        problemLetter: probLetter,
        text: parsed.data.text,
      });
    }
    return reply({ ok: true, id: created.id });
  } catch (err) {
    rollbackCooldown();
    console.error("[icpc] createClarification failed:", err);
    return reply({ ok: false, error: "Could not send clarification. Please try again." }, 502);
  }
}
