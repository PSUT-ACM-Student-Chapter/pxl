import { and, count, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { codeRuns, db } from "@/db";
import { currentUser } from "@/lib/auth";
import { LIMITS } from "@/lib/ide";
import { localRunner, runCode, runLocally } from "@/lib/ide-runner";
import { sameOrigin } from "@/lib/origin";

// POST /api/ide/run — run PXL IDE code: { language, code, inputs: [{ input, expected? }] }.
// Signed-in members only, from Arena pages only, within the per-member run limits.

export const maxDuration = 60;

const body = z.object({
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().min(1).max(LIMITS.codeChars),
  inputs: z
    .array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars).optional() }))
    .min(1)
    .max(LIMITS.tests),
});

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  const me = await currentUser();
  if (!me?.cfHandle) return Response.json({ ok: false, error: "Sign in and link your Codeforces handle to run code." }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "That code or input is too big, or something's missing." }, { status: 400 });

  const since = (ms: number) => db.select({ n: count() }).from(codeRuns).where(and(eq(codeRuns.userId, me.id), gte(codeRuns.at, new Date(Date.now() - ms))));
  const [[hour], [day]] = await Promise.all([since(3600_000), since(86400_000)]);
  if (hour.n >= LIMITS.runsPerHour || day.n >= LIMITS.runsPerDay) {
    return Response.json({ ok: false, error: `You've hit the run limit (${LIMITS.runsPerHour} an hour, ${LIMITS.runsPerDay} a day). Take a breath and think it through!` }, { status: 429 });
  }

  const { language, code, inputs } = parsed.data;
  const started = Date.now();
  const result = localRunner ? await runLocally(language, code, inputs) : await runCode(language, code, inputs);
  const ok = result.ok && result.runs.every((r) => r.verdict === "ok" || r.verdict === "accepted");
  await db.insert(codeRuns).values({ userId: me.id, language, tests: inputs.length, ok, ms: Date.now() - started });
  return Response.json(result);
}
