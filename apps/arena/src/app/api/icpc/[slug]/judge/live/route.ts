import { eq, sql } from "drizzle-orm";
import { db, kv } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
import {
  getContestSubmissionHandlers,
  judgeNotesKvKey,
  parseJudgeHandoffNotes,
  updateJudgeSubmissionPresence,
} from "@/lib/icpc-judge-presence";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { getKv } from "@/lib/kv";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const [canJudge, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.judge", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canJudge) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const url = new URL(request.url);
  if (url.searchParams.has("activeSub")) {
    const activeSub = url.searchParams.get("activeSub")?.trim() || null;
    updateJudgeSubmissionPresence(
      contest.id,
      { id: user.id, name: user.name || user.email },
      activeSub,
    );
  }

  const [data, rawNotes] = await Promise.all([
    loadJudgeConsoleData(contest, { canManage, notifyCritical: true }),
    getKv(judgeNotesKvKey(contest.id)),
  ]);
  return Response.json(
    {
      ok: true,
      serverNowMs: Date.now(),
      contest: {
        status: contest.status,
        isFrozen: contest.isFrozen,
        startsAt: contest.startsAt.toISOString(),
        endsAt: contest.endsAt.toISOString(),
      },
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
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** Lightweight presence heartbeat + optional internal judge handoff note update. */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const body = (await request.json().catch(() => ({}))) as {
    activeSub?: string | null;
    handoffNote?: { submissionId?: string; text?: string };
  };

  if ("activeSub" in body) {
    const activeSub = typeof body.activeSub === "string" && body.activeSub.trim() ? body.activeSub.trim() : null;
    updateJudgeSubmissionPresence(
      contest.id,
      { id: user.id, name: user.name || user.email },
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
          authorName: (user.name || user.email).trim().slice(0, 80),
          authorUserId: user.id,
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
  }

  return Response.json(
    {
      ok: true,
      submissionHandlers: getContestSubmissionHandlers(contest.id),
      ...(judgeNotes ? { judgeNotes } : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
