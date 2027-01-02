import { after } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, icpcSubmissionArchives, icpcSubmissions, icpcTeams, users } from "@/db";
import { getContestDayMode } from "@/lib/contest-lockdown";
import { getIcpcContestBySlug, getIcpcContestProblemsCached, UUID_RE } from "@/lib/icpc";
import { archiveSubmittedIcpcCode } from "@/lib/icpc-code-archive";
import { getDomjudgeClient, groupSubmissionsByTeam, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { getCachedContestReviewsBySub, getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { softInvalidateJudgeConsoleCache } from "@/lib/icpc-judge";
import { markContestantTeamPending } from "@/lib/icpc-contestant-events";
import { publishIcpcJudgeEvent } from "@/lib/icpc-judge-events";
import { scheduleJudgeSubmissionPreRun } from "@/lib/icpc-judge-sandbox";
import {
  ClientDedupConflictError,
  findNativeSubmissionByDedupKey,
  hasNativeTeamAcceptedProblem,
  isNativeBackedContest,
  submitNativeSolution,
} from "@/lib/icpc-native-judge";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { isManualJudgingMode, resolveEffectiveVerdict, resolveProblemJudgingMode } from "@/lib/icpc-rules";
import { notifyIcpcJudgesNewSubmissionReview } from "@/lib/icpc-staff-notify";
import { getIcpcSubmitDedupGuard, hashSubmissionPayload } from "@/lib/icpc-submit-dedup";
import { LANGUAGE_IDS } from "@/lib/ide";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";
import { trackServer } from "@/lib/posthog-server";

const globalForSubmitCooldown = globalThis as typeof globalThis & {
  __pxlIcpcLastSubmitByTeam?: Map<string, number>;
  __pxlIcpcFirstSubmitTracked?: Set<string>;
};
const lastSubmitByTeam = (globalForSubmitCooldown.__pxlIcpcLastSubmitByTeam ??= new Map<string, number>());
const firstSubmitTracked = (globalForSubmitCooldown.__pxlIcpcFirstSubmitTracked ??= new Set<string>());

function claimFirstSubmitTracking(key: string): boolean {
  if (firstSubmitTracked.has(key)) return false;
  firstSubmitTracked.add(key);
  while (firstSubmitTracked.size > 4000) {
    const oldest = firstSubmitTracked.values().next().value;
    if (oldest === undefined) break;
    firstSubmitTracked.delete(oldest);
  }
  return true;
}

async function emitFirstSubmitIfEligible(opts: {
  contestId: string;
  contestSlug: string;
  teamId: string;
  userId: string;
  language: string;
  upsolving: boolean;
  backend: "native" | "domjudge";
  hadPriorSubmission: boolean;
}): Promise<void> {
  if (opts.hadPriorSubmission) return;
  try {
    const [u] = await db
      .select({ testExpiresAt: users.testExpiresAt })
      .from(users)
      .where(eq(users.id, opts.userId))
      .limit(1);
    if (u?.testExpiresAt) return;
    trackServer(
      opts.userId,
      "contest_first_submit",
      {
        contest_slug: opts.contestSlug,
        language: opts.language,
        upsolving: opts.upsolving,
        backend: opts.backend,
      },
      { isTestAccount: false },
    );
  } catch {
    // Analytics must never break submission flow.
  }
}

const LANG_MAP: Record<string, { domjudgeLang: string; ext: string }> = {
  cpp: { domjudgeLang: "cpp", ext: "cpp" },
  java: { domjudgeLang: "java", ext: "java" },
  python: { domjudgeLang: "python3", ext: "py" },
};

const SubmitSchema = z.object({
  problemId: z.string().regex(UUID_RE),
  language: z.enum(LANGUAGE_IDS),
  code: z.string().min(1).max(128_000),
  filename: z.string().max(120).optional(),
  allowDuplicate: z.boolean().optional(),
  clientDedupKey: z.string().trim().min(4).max(128).optional(),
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
 * 1-click contest submission from PXL IDE (or Arena) -> Native PXL Judge (or DOMjudge CLICS API).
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
  const nativeBacked = isNativeBackedContest(contest.judgeBackend);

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
  if (!nativeBacked && !actor.domjudgeTeamId) {
    return reply({ ok: false, error: "No DOMjudge team is linked to your session. Sync teams in Admin Studio first." }, 409);
  }
  if (nativeBacked && !actor.teamId && !actor.isStaff) {
    return reply({ ok: false, error: "No team is linked to your session." }, 409);
  }

  if (!actor.isStaff && actor.isDisqualified) {
    return reply({ ok: false, error: "Your team has been disqualified from submitting in this contest." }, 403);
  }
  let teamMeta: { isDisqualified: boolean; name: string; lab: string | null; seat: string | null } | null =
    actor.teamId && actor.isDisqualified !== undefined
      ? {
          isDisqualified: actor.isDisqualified,
          name: actor.teamName ?? "Team",
          lab: actor.lab,
          seat: actor.seat,
        }
      : null;
  if (actor.teamId && !teamMeta) {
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

  const cooldownSec = Math.max(0, Math.min(300, contest.submissionCooldownSec ?? 10));

  // Idempotent failover retry check BEFORE cooldown so an immediate network-drop retry succeeds cleanly.
  if (nativeBacked && parsed.data.clientDedupKey && actor.teamId) {
    const existingDedup = await findNativeSubmissionByDedupKey({
      contestId: contest.id,
      teamId: actor.teamId,
      clientDedupKey: parsed.data.clientDedupKey,
    });
    if (existingDedup) {
      if (existingDedup.problemId !== parsed.data.problemId) {
        return reply(
          { ok: false, error: "Deduplication key was already used for a different problem." },
          409,
        );
      }
      const contestProblems = await getIcpcContestProblemsCached(contest.id);
      const existingProblem = contestProblems.find((p) => p.id === existingDedup.problemId);
      return reply({
        ok: true,
        cooldownSec,
        upsolving: upsolvingActive,
        deduplicated: true,
        submission: {
          id: existingDedup.id,
          problemId: existingDedup.problemId,
          problemLetter: existingProblem?.letter ?? "?",
          language: existingDedup.language,
          verdict: existingDedup.verdict,
          maxRunTimeMs: null,
          contestTime: existingDedup.contestTime,
          time: existingDedup.submittedAtIso,
        },
      });
    }
  }

  // Reserve cooldown slot synchronously BEFORE any await to prevent double-submit TOCTOU races.
  const cooldownMs = cooldownSec * 1000;
  const actorKey = `${contest.id}:${actor.teamId ?? actor.userId}`;
  const now = Date.now();
  const prev = lastSubmitByTeam.get(actorKey) ?? 0;
  if (cooldownMs > 0 && now - prev < cooldownMs) {
    const retryAfterSec = Math.ceil((cooldownMs - (now - prev)) / 1000);
    return reply(
      { ok: false, error: `Please wait ${retryAfterSec}s before submitting again.`, retryAfterSec },
      429,
      { "Retry-After": String(retryAfterSec) },
    );
  }
  if (cooldownMs > 0) {
    lastSubmitByTeam.delete(actorKey);
    lastSubmitByTeam.set(actorKey, now);
    while (lastSubmitByTeam.size > 2000) {
      const oldest = lastSubmitByTeam.keys().next().value;
      if (oldest === undefined) break;
      lastSubmitByTeam.delete(oldest);
    }
  }

  const rollbackCooldown = () => {
    if (cooldownMs > 0 && lastSubmitByTeam.get(actorKey) === now) {
      if (prev > 0) lastSubmitByTeam.set(actorKey, prev);
      else lastSubmitByTeam.delete(actorKey);
    }
  };

  // Reserve synchronous duplicate in-flight lock BEFORE any await so concurrent double-clicks
  // with identical code are deduplicated even when submissionCooldownSec === 0.
  const langInfo = LANG_MAP[parsed.data.language];
  const dupGuard = getIcpcSubmitDedupGuard();
  const dupKey = `${actorKey}:${parsed.data.problemId}`;
  const codeHash = hashSubmissionPayload(langInfo.domjudgeLang, parsed.data.code);
  let dupLockToken: symbol | null = null;
  if (!actor.isStaff && !parsed.data.allowDuplicate) {
    const acquired = dupGuard.tryAcquire(dupKey, codeHash);
    if (!acquired.ok) {
      rollbackCooldown();
      return reply(
        {
          ok: false,
          code: "DUPLICATE_SUBMISSION",
          error: `Identical ${parsed.data.language.toUpperCase()} code was already submitted for this problem. Edit your solution before submitting again.`,
        },
        409,
      );
    }
    dupLockToken = acquired.token;
  }

  try {
    const contestProblems = await getIcpcContestProblemsCached(contest.id);
    const problem = contestProblems.find((p) => p.id === parsed.data.problemId) ?? null;
    if (!problem) {
      rollbackCooldown();
      return reply({ ok: false, error: "Problem not found in this contest." }, 404);
    }

    const problemJudgingMode = resolveProblemJudgingMode(contest.judgingMode, problem.judgingMode);
    const safeFilename = normalizeSubmitFilename(parsed.data.filename, langInfo.ext);

    if (nativeBacked) {
      if (contest.blockPostAcSubmissions && !actor.isStaff && !upsolvingActive && actor.teamId) {
        const alreadyAc = await hasNativeTeamAcceptedProblem(contest.id, actor.teamId, problem.id);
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
      }

      const nativeSub = await submitNativeSolution({
        contestId: contest.id,
        contestStartsAtMs: effective.startsAtMs,
        problemId: problem.id,
        problemLetter: problem.letter,
        problemJudgingMode,
        problemRevisionId: problem.activeRevisionId ?? null,
        manifestSha256: problem.manifestSha256 ?? null,
        judgeSpecHash: problem.judgeSpecHash ?? null,
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
        teamId: actor.teamId,
        teamName: teamMeta?.name ?? actor.teamName ?? null,
        userId: actor.userId,
        language: parsed.data.language,
        filename: safeFilename,
        code: parsed.data.code,
        clientDedupKey: parsed.data.clientDedupKey ?? null,
      });

      if (nativeSub.deduplicated) {
        rollbackCooldown();
      } else if (!actor.isStaff) {
        dupGuard.recordAccepted(dupKey, codeHash);
      }

      if (!nativeSub.deduplicated) {
        softInvalidateJudgeConsoleCache(contest.id);
        if (nativeSub.verdict === "PENDING") {
          markContestantTeamPending(contest.id, actor.teamId, true, undefined, nativeSub.id);
        }
        if (!actor.isStaff && actor.userId && actor.teamId) {
          const trackUserId = actor.userId;
          const trackTeamId = actor.teamId;
          const trackSubId = nativeSub.id;
          const trackKey = `${contest.id}:u:${trackUserId}`;
          if (claimFirstSubmitTracking(trackKey)) {
            after(async () => {
              try {
                const dayMode = await getContestDayMode();
                if (dayMode.enabled && dayMode.pausePostHog) return;
                const priorRows = await db
                  .select({ id: icpcSubmissions.id })
                  .from(icpcSubmissions)
                  .where(
                    and(
                      eq(icpcSubmissions.contestId, contest.id),
                      eq(icpcSubmissions.teamId, trackTeamId),
                      eq(icpcSubmissions.userId, trackUserId),
                      ne(icpcSubmissions.id, trackSubId),
                    ),
                  )
                  .limit(1);
                await emitFirstSubmitIfEligible({
                  contestId: contest.id,
                  contestSlug: contest.slug,
                  teamId: trackTeamId,
                  userId: trackUserId,
                  language: parsed.data.language,
                  upsolving: upsolvingActive,
                  backend: "native",
                  hadPriorSubmission: priorRows.length > 0,
                });
              } catch {
                // Analytics must never disrupt submission processing.
              }
            });
          }
        }
        if (isManualJudgingMode(problemJudgingMode)) {
          void notifyIcpcJudgesNewSubmissionReview({
            contestId: contest.id,
            slug: contest.slug,
            contestTitle: contest.title,
            submissionId: nativeSub.id,
            teamName: teamMeta?.name ?? actor.teamName ?? "Team",
            lab: teamMeta?.lab ?? null,
            seat: teamMeta?.seat ?? null,
            problemLetter: problem.letter,
            language: parsed.data.language,
          });
        }

        // In shadow mode, asynchronously mirror to DOMjudge without ever blocking the contestant.
        const dj = contest.judgeBackend === "shadow" ? getDomjudgeClient() : null;
        if (
          dj &&
          contest.domjudgeContestId &&
          actor.domjudgeTeamId &&
          problem.domjudgeProblemId
        ) {
          const djContestId = contest.domjudgeContestId;
          const djProbId = problem.domjudgeProblemId;
          const djTeamId = actor.domjudgeTeamId;
          after(async () => {
            try {
              const mirrored = await dj.submitSolution(djContestId, {
                problemId: djProbId,
                languageId: langInfo.domjudgeLang,
                code: parsed.data.code,
                filename: safeFilename,
                teamId: djTeamId,
              });
              await db
                .update(icpcSubmissions)
                .set({ domjudgeSubmissionId: String(mirrored.id) })
                .where(eq(icpcSubmissions.id, nativeSub.id));
            } catch (shadowErr) {
              console.warn("[icpc] shadow DOMjudge mirror failed (non-blocking):", shadowErr);
            }
          });
        }
      }

      return reply({
        ok: true,
        cooldownSec,
        upsolving: upsolvingActive,
        deduplicated: nativeSub.deduplicated,
        submission: {
          id: nativeSub.id,
          problemId: problem.id,
          problemLetter: problem.letter,
          language: parsed.data.language,
          verdict: nativeSub.verdict,
          maxRunTimeMs: nativeSub.maxRunTimeMs,
          contestTime: nativeSub.contestTime,
          time: nativeSub.submittedAtIso,
        },
      });
    }

    if (!problem.domjudgeProblemId) {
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
        const teamSubs = groupSubmissionsByTeam(allSubs).get(actor.domjudgeTeamId!) ?? [];
        const teamProbSubIds = teamSubs
          .filter((s) => s.problem_id === problem.domjudgeProblemId)
          .map((s) => s.id);
        let alreadyAc = false;
        if (teamProbSubIds.length > 0) {
          if (isManualJudgingMode(problemJudgingMode)) {
            const reviewsBySub = await getCachedContestReviewsBySub(contest.id);
            alreadyAc = teamProbSubIds.some((subId) => reviewsBySub.get(subId) === "AC");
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

    const sub = await dj.submitSolution(contest.domjudgeContestId, {
      problemId: problem.domjudgeProblemId,
      languageId: langInfo.domjudgeLang,
      code: parsed.data.code,
      filename: safeFilename,
      teamId: actor.domjudgeTeamId!,
    });

    if (actor.teamId) {
      const archiveTeamId = actor.teamId;
      const trackUserId = !actor.isStaff && actor.userId ? actor.userId : null;
      const shouldCheckFirst =
        trackUserId !== null && claimFirstSubmitTracking(`${contest.id}:t:${archiveTeamId}`);
      const submittedAtDate = sub.time ? new Date(sub.time) : new Date();
      after(async () => {
        if (shouldCheckFirst && trackUserId) {
          try {
            const priorRows = await db
              .select({ id: icpcSubmissionArchives.id })
              .from(icpcSubmissionArchives)
              .where(
                and(
                  eq(icpcSubmissionArchives.contestId, contest.id),
                  eq(icpcSubmissionArchives.teamId, archiveTeamId),
                ),
              )
              .limit(1);
            await emitFirstSubmitIfEligible({
              contestId: contest.id,
              contestSlug: contest.slug,
              teamId: archiveTeamId,
              userId: trackUserId,
              language: parsed.data.language,
              upsolving: upsolvingActive,
              backend: "domjudge",
              hadPriorSubmission: priorRows.length > 0,
            });
          } catch {
            // Analytics must never skip archiving.
          }
        }
        await archiveSubmittedIcpcCode({
          contestId: contest.id,
          teamId: archiveTeamId,
          problemId: problem.id,
          domjudgeSubmissionId: String(sub.id),
          problemLetter: problem.letter,
          language: parsed.data.language,
          filename: safeFilename,
          code: parsed.data.code,
          contestTime: sub.contest_time ?? null,
          submittedAt: Number.isFinite(submittedAtDate.getTime()) ? submittedAtDate : new Date(),
        }).catch((err) => console.error("[icpc] archiveSubmittedIcpcCode failed:", err));
      });
    }

    if (!actor.isStaff) {
      dupGuard.recordAccepted(dupKey, codeHash);
    }

    // `dj.submitSolution` already soft-expires `submissions` with a 1.5s burst floor without
    // breaking singleflight coalescing or nuking judgements/clarifications/scoreboard caches.
    softInvalidateJudgeConsoleCache(contest.id);
    publishIcpcJudgeEvent({
      type: "submission",
      contestId: contest.id,
      submissionId: String(sub.id),
      problemLetter: problem.letter,
      teamName: actor.teamName ?? `Team ${actor.domjudgeTeamId}`,
    });

    if (problemJudgingMode === "auto_manual") {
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
      const djContestId = contest.domjudgeContestId;
      after(() =>
        scheduleJudgeSubmissionPreRun({
          contestId: contest.id,
          djContestId,
          submissionId: String(sub.id),
          problemId: problem.id,
          statementVersion: problem.statementVersion,
          language: parsed.data.language,
          source: parsed.data.code,
          waitForDomjudge: true,
        }),
      );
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
    if (err instanceof ClientDedupConflictError) {
      return reply({ ok: false, error: err.message }, 409);
    }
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
  } finally {
    if (dupLockToken) {
      dupGuard.release(dupKey, codeHash, dupLockToken);
    }
  }
}
