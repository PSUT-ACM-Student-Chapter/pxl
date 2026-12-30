import { createHash } from "node:crypto";
import { after } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, icpcStaff, kv, users } from "@/db";
import { getIcpcContestBySlug, getIcpcRolePolicy } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import { matchesIfNoneMatch } from "@/lib/icpc-judge-cache";
import { publishIcpcJudgeEvent } from "@/lib/icpc-judge-events";
import { preWarmPendingManualSubmissions } from "@/lib/icpc-judge-sandbox";
import {
  getContestJudgeInviteConfig,
  listContestJudgeRequests,
  listPendingJudgeRequests,
  toJudgeInviteAdminView,
} from "@/lib/icpc-judge-invite";
import { maskEmailForDelegator, type IcpcJudgeInviteAdminView, type JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import {
  getContestSubmissionHandlers,
  judgeNotesKvKey,
  parseJudgeHandoffNotes,
  updateJudgeSubmissionPresence,
} from "@/lib/icpc-judge-presence";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { getGlobalTtlCache, getIcpcCacheGen } from "@/lib/icpc-runtime-cache";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";
import { getKv } from "@/lib/kv";

const LIVE_AUX_TTL_MS = 3_000;

type JudgeRequestsBundle = {
  pending: JudgeRequestItem[];
  activeLabPasses: JudgeRequestItem[];
  activeDomjudgeGrants: JudgeRequestItem[];
};

type JudgeDelegateSnapshot = {
  invite: IcpcJudgeInviteAdminView | null;
  judgesCanDelegatePolicy: boolean;
  judgeStaff: Array<{ userId: string; name: string; email: string }>;
};

const judgeNotesCache = getGlobalTtlCache<string | null>("icpc:judge-live-notes", 64);
const judgeReqCache = getGlobalTtlCache<JudgeRequestsBundle>("icpc:judge-live-reqs", 64);
const judgeDelegateCache = getGlobalTtlCache<JudgeDelegateSnapshot>("icpc:judge-live-delegate", 64);

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }

  const actor = await resolveIcpcJudgeActor(contest.id, { mode: "live" });
  if (!actor) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const url = new URL(request.url);
  if (url.searchParams.has("activeSub")) {
    const activeSub = url.searchParams.get("activeSub")?.trim() || null;
    updateJudgeSubmissionPresence(
      contest.id,
      { id: actor.actorId, name: actor.displayName },
      activeSub,
    );
  }

  const cacheGen = getIcpcCacheGen();

  const [data, rawNotes, judgeReqData, delegateSnap] = await Promise.all([
    loadJudgeConsoleData(contest, { canManage: actor.canManage, notifyCritical: true }),
    judgeNotesCache.getOrLoad(`${contest.id}:notes`, LIVE_AUX_TTL_MS, () =>
      getKv(judgeNotesKvKey(contest.id)),
    ),
    actor.canDelegateJudges
      ? judgeReqCache.getOrLoad(`${contest.id}:full:g${cacheGen}`, LIVE_AUX_TTL_MS, () =>
          listContestJudgeRequests(contest.id),
        )
      : actor.canApproveJudges
        ? judgeReqCache.getOrLoad(`${contest.id}:pending:g${cacheGen}`, LIVE_AUX_TTL_MS, () =>
            listPendingJudgeRequests(contest.id).then((pending) => ({
              pending,
              activeLabPasses: [],
              activeDomjudgeGrants: [],
            })),
          )
        : Promise.resolve({ pending: [], activeLabPasses: [], activeDomjudgeGrants: [] }),
    actor.canDelegateJudges
      ? judgeDelegateCache.getOrLoad(`${contest.id}:del:g${cacheGen}`, LIVE_AUX_TTL_MS, async () => {
          const [inviteCfg, rolePolicy, staffRows] = await Promise.all([
            getContestJudgeInviteConfig(contest.id),
            getIcpcRolePolicy(contest.id),
            db
              .select({
                userId: icpcStaff.userId,
                name: users.name,
                email: users.email,
              })
              .from(icpcStaff)
              .innerJoin(users, eq(icpcStaff.userId, users.id))
              .where(and(eq(icpcStaff.contestId, contest.id), eq(icpcStaff.role, "judge")))
              .orderBy(asc(users.name)),
          ]);
          return {
            invite: toJudgeInviteAdminView(inviteCfg),
            judgesCanDelegatePolicy: rolePolicy.roleCapabilities.judge.includes("icpc.judge.delegate"),
            judgeStaff: staffRows,
          };
        })
      : Promise.resolve(null),
  ]);

  const judgeStaffForViewer = delegateSnap
    ? actor.canManage
      ? delegateSnap.judgeStaff
      : delegateSnap.judgeStaff.map((m) => ({ ...m, email: maskEmailForDelegator(m.email) }))
    : undefined;

  const stablePayload = {
    ok: true,
    contest: {
      status: contest.status,
      isFrozen: contest.isFrozen,
      startsAt: contest.startsAt.toISOString(),
      endsAt: contest.endsAt.toISOString(),
    },
    isNativeBackend: data.isNativeBackend,
    clarAutoArchiveMinutes: data.clarAutoArchiveMinutes,
    clarificationCounts: data.clarificationCounts,
    hasMoreClarifications: data.hasMoreClarifications,
    totalSubmissionsCount: data.totalSubmissionsCount,
    problems: data.problems,
    threads: data.threads,
    submissions: data.submissions,
    submissionHandlers: getContestSubmissionHandlers(contest.id),
    judgeNotes: parseJudgeHandoffNotes(rawNotes),
    problemHealth: data.problemHealth,
    domjudgeHealth: data.domjudgeHealth,
    unclaimedBalloonsCount: data.unclaimedBalloonsCount,
    domjudgeError: data.domjudgeError,
    clarificationsOk: data.clarificationsOk,
    submissionsOk: data.submissionsOk,
    canApproveJudges: actor.canApproveJudges,
    canDelegateJudges: actor.canDelegateJudges,
    pendingJudgeRequests: judgeReqData.pending,
    activeLabPasses: actor.canDelegateJudges ? judgeReqData.activeLabPasses : undefined,
    judgeInvite: delegateSnap ? delegateSnap.invite : undefined,
    judgesCanDelegatePolicy: delegateSnap ? delegateSnap.judgesCanDelegatePolicy : undefined,
    judgeStaff: judgeStaffForViewer,
  };

  const nowMs = Date.now();
  const stableJson = JSON.stringify(stablePayload);
  const etag = `W/"${createHash("sha256").update(stableJson).digest("hex").slice(0, 24)}"`;
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-store",
    ETag: etag,
    "X-Server-Now": String(nowMs),
    Vary: "Cookie",
  };

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  const djContestId = isNativeBackedContest(contest.judgeBackend)
    ? null
    : effectiveDomjudgeContestId(contest);
  if (djContestId && data.submissions.length > 0) {
    after(() =>
      preWarmPendingManualSubmissions({
        contestId: contest.id,
        djContestId,
        submissions: data.submissions,
      }),
    );
  }

  return new Response(`{"serverNowMs":${nowMs},${stableJson.slice(1)}`, {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

/** Lightweight presence heartbeat + optional internal judge handoff note update. */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }

  const actor = await resolveIcpcJudgeActor(contest.id);
  if (!actor) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const body = (await request.json().catch(() => ({}))) as {
    activeSub?: string | null;
    handoffNote?: { submissionId?: string; text?: string };
  };

  if ("activeSub" in body) {
    const activeSub = typeof body.activeSub === "string" && body.activeSub.trim() ? body.activeSub.trim() : null;
    updateJudgeSubmissionPresence(
      contest.id,
      { id: actor.actorId, name: actor.displayName },
      activeSub,
    );
  }

  let judgeNotes: ReturnType<typeof parseJudgeHandoffNotes> | undefined;
  if (body.handoffNote && typeof body.handoffNote.submissionId === "string" && body.handoffNote.submissionId.trim()) {
    const subId = body.handoffNote.submissionId.trim().slice(0, 64);
    const text = typeof body.handoffNote.text === "string" ? body.handoffNote.text.trim().slice(0, 300) : "";
    const key = judgeNotesKvKey(contest.id);
    judgeNotes = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
      const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, key)).limit(1);
      const current = parseJudgeHandoffNotes(row?.value ?? null);
      if (!text) {
        delete current[subId];
      } else {
        current[subId] = {
          text,
          authorName: actor.displayName.trim().slice(0, 80),
          authorUserId: actor.actorId,
          updatedAtIso: new Date().toISOString(),
        };
      }
      const entries = Object.entries(current);
      const nextNotes =
        entries.length > 250
          ? Object.fromEntries(entries.sort((a, b) => b[1].updatedAtIso.localeCompare(a[1].updatedAtIso)).slice(0, 250))
          : current;
      const now = new Date();
      await tx
        .insert(kv)
        .values({ key, value: JSON.stringify(nextNotes), updatedAt: now })
        .onConflictDoUpdate({
          target: kv.key,
          set: { value: JSON.stringify(nextNotes), updatedAt: now },
        });
      return nextNotes;
    });
    judgeNotesCache.delete(`${contest.id}:notes`);
    publishIcpcJudgeEvent({
      type: "submission",
      contestId: contest.id,
      submissionId: subId,
    });
  }

  return Response.json(
    {
      ok: true,
      submissionHandlers: getContestSubmissionHandlers(contest.id),
      ...(judgeNotes ? { judgeNotes } : {}),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
