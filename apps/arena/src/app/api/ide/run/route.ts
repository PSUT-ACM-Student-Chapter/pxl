import { and, count, eq, gte, sql } from "drizzle-orm";
import { codeRuns, db } from "@/db";
import { currentUser } from "@/lib/auth";
import { LIMITS } from "@/lib/ide";
import { runBody, timedRun } from "@/lib/ide-runner";
import { sameOrigin } from "@/lib/origin";

// POST /api/ide/run — run PXL IDE code: { language, code, inputs: [{ input, expected? }] }.
// Signed-in members only, from Arena pages only, within the per-member run limits.

export const maxDuration = 60;

const body = runBody(LIMITS.tests);

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  const me = await currentUser();
  if (!me?.cfHandle) return Response.json({ ok: false, error: "Sign in and link your Codeforces handle to run code." }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "That code or input is too big, or something's missing." }, { status: 400 });

  const now = Date.now();
  const hourAgoIso = new Date(now - 3600_000).toISOString();
  const [{ hour, day }] = await db
    .select({
      hour: sql<number>`count(*) filter (where ${codeRuns.at} >= ${hourAgoIso}::timestamptz)`.mapWith(Number),
      day: count(),
    })
    .from(codeRuns)
    .where(and(eq(codeRuns.userId, me.id), gte(codeRuns.at, new Date(now - 86400_000))));
  if (hour >= LIMITS.runsPerHour || day >= LIMITS.runsPerDay) {
    return Response.json({ ok: false, error: `You've hit the run limit (${LIMITS.runsPerHour} an hour, ${LIMITS.runsPerDay} a day). Take a breath and think it through!` }, { status: 429 });
  }

  const { language, code, inputs } = parsed.data;
  // Record before running so parallel requests count toward the limit immediately.
  const [run] = await db.insert(codeRuns).values({ userId: me.id, language, tests: inputs.length, ok: false, ms: 0 }).returning({ id: codeRuns.id });
  const { result, ok, ms } = await timedRun(language, code, inputs);
  await db.update(codeRuns).set({ ok, ms }).where(eq(codeRuns.id, run.id));
  return Response.json(result);
}
