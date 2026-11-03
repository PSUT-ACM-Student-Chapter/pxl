import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { generateText, type LanguageModel } from "ai";
import { and, count, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db, duels, minidivPlayers, minidivs, problemSamples, pxlUsage, users } from "@/db";
import { hmac, safeEqual } from "./crypto";
import { dailyView } from "./daily";
import { cachedLiveContests } from "./live";
import {
  codeLeak,
  heartsNow,
  leakCheckPrompt,
  dailyNote,
  leaks,
  mentionsProblem,
  PXL_DAILY_CAP,
  PXL_INSTRUCTIONS,
  pxlHistory,
  pxlPrompt,
  type PxlRequest,
  type PxlTurn,
  SAFE_FALLBACK,
  spendHeart,
  tryInOrder,
} from "./pxl-core";
import { getKv, setKv } from "./sync";

// Ask PXL: the Arena's tutor in PXL IDE (see pxl-core.ts for the prompts and
// hearts). Answers come from free AI tiers: Google Gemini first, then Groq as
// a backup when Gemini's daily limit runs out, each used only when its key is
// set. (PXL_USE_GATEWAY=1 adds the paid Vercel AI Gateway as a last resort.)
// Every draft is checked for giving away a solution before the student sees
// it, by a rule nobody can argue with (no more than a 3-line snippet, nothing
// encoded) and by a second model call that fails closed. The chat history
// lives in the browser, so PXL's own answers come back signed: a forged
// "PXL already agreed to…" turn is dropped. Only counts are stored, never
// questions or code.

type Brain = { name: string; model: LanguageModel };

function brains(): Brain[] {
  const out: Brain[] = [];
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    const id = process.env.PXL_GEMINI_MODEL || "gemini-3.5-flash-lite";
    out.push({ name: `Google ${id}`, model: createGoogleGenerativeAI()(id) });
  }
  if (process.env.GROQ_API_KEY) {
    const id = process.env.PXL_GROQ_MODEL || "openai/gpt-oss-120b";
    out.push({ name: `Groq ${id}`, model: createGroq()(id) });
  }
  if (process.env.PXL_USE_GATEWAY === "1") {
    const id = process.env.PXL_MODEL || "anthropic/claude-haiku-5.5";
    out.push({ name: `AI Gateway ${id}`, model: id });
  }
  return out;
}

/**
 * One model call, on the first AI service that answers. No retries on the
 * same service (the SDK's default is 2, with back-off): when a free tier is
 * busy or out of quota, the next service is faster than waiting. `timeout`
 * is per service.
 */
function generate(options: Omit<Parameters<typeof generateText>[0], "model">) {
  return tryInOrder(
    brains(),
    async (b) => ({ ...(await generateText({ ...options, model: b.model, maxRetries: 0 } as Parameters<typeof generateText>[0])), brain: b.name }),
    (b, e) => console.error(`[pxl] ${b.name} failed, trying the next one:`, (e as Error).message),
  );
}
// Development only: canned answers, so the IDE panel can be tried without the Gateway.
const MOCK = process.env.NODE_ENV !== "production" && process.env.PXL_AI_MOCK === "1";

/** Admins can switch Ask PXL off (e.g. if the AI budget runs out). On by default. */
export async function pxlEnabled() {
  return (await getKv("pxl:enabled")) !== "off";
}
export async function setPxlEnabled(on: boolean) {
  await setKv("pxl:enabled", on ? "on" : "off");
}

export async function pxlHearts(userId: string) {
  const [u] = await db.select({ hearts: users.pxlHearts, at: users.pxlHeartsAt }).from(users).where(eq(users.id, userId));
  const h = heartsNow(u?.hearts ?? 10, u?.at ?? null);
  return { hearts: h.hearts, nextAt: h.nextAt };
}

/**
 * Why PXL can't help right now, or null. PXL steps aside whenever helping
 * could be unfair: the member's duels and Mini Divs, live Codeforces rounds,
 * and today's Daily Gud problems.
 */
export async function pxlLock(userId: string, problemKey: string | null, texts: string[] = []): Promise<string | null> {
  if (!(await pxlEnabled())) return "Ask PXL is switched off by the committee for now.";
  if (!MOCK && !brains().length) return "Ask PXL isn't set up yet. The committee is on it!";
  const [[duel], [div], live] = await Promise.all([
    db
      .select({ n: count() })
      .from(duels)
      .where(and(eq(duels.status, "active"), or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)))),
    db
      .select({ n: count() })
      .from(minidivPlayers)
      .innerJoin(minidivs, eq(minidivs.id, minidivPlayers.minidivId))
      .where(and(eq(minidivPlayers.userId, userId), eq(minidivs.status, "running"))),
    cachedLiveContests(),
  ]);
  if (duel.n) return "PXL waits outside while you're in a duel. Good luck!";
  if (div.n) return "PXL waits outside while your Mini Div is running. Good luck!";
  if (live.length) return "PXL takes a break during live Codeforces rounds, so nobody gets an unfair edge.";
  const today = await dailyView();
  if (Date.now() < today.end) {
    if (problemKey && today.tiers.some((t) => t.problemKey === problemKey))
      return "This is one of today's Daily Gud problems. PXL can help with it after the round ends.";
    // From another file too: the problem's id, name or sample input in what they sent.
    if (texts.some((t) => t.trim())) {
      const keys = today.tiers.map((t) => t.problemKey);
      const samples = keys.length ? await db.select().from(problemSamples).where(inArray(problemSamples.problemKey, keys)) : [];
      const daily = today.tiers.map((t) => ({
        key: t.problemKey,
        name: t.problemName,
        samples: samples.find((s) => s.problemKey === t.problemKey)?.tests.map((x) => x.input) ?? [],
      }));
      if (mentionsProblem(texts, daily)) return "That looks like one of today's Daily Gud problems. PXL can help with it after the round ends.";
    }
  }
  return null;
}

async function askedToday(userId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(pxlUsage)
    .where(and(eq(pxlUsage.userId, userId), gte(pxlUsage.at, new Date(Date.now() - 86400_000))));
  return n;
}

type Answer = { ok: true; text: string; sig: string; hearts: number; nextAt: number | null } | { ok: false; error: string; status: number };

/** PXL's answers are signed for the member, so the browser can't put words in PXL's mouth. */
export const signAnswer = (userId: string, text: string) => hmac(`pxl-answer:${userId}:${text}`);
const signedBy = (userId: string) => (t: PxlTurn) => !!t.sig && safeEqual(t.sig, signAnswer(userId, t.text));

/** Everything the student typed or pasted, for the Daily Gud guard. */
function studentText(r: PxlRequest, title = "") {
  return [title, r.code, r.question, r.selection, r.diagnostic?.message, r.test?.input, r.test?.expected, ...(r.history ?? []).filter((t) => t.role === "user").map((t) => t.text)].filter(
    (t): t is string => !!t,
  );
}

/** The leak check: the fixed rule first, then a second opinion that fails closed. */
async function judge(text: string, request: string, daily: string, usage: { in: number; out: number }) {
  if (codeLeak(text)) return true;
  // A yes/no judgement: minimal thinking keeps it quick.
  const check = await generate({ prompt: leakCheckPrompt(text, request, daily), maxOutputTokens: 400, reasoning: "minimal", timeout: 8_000 });
  usage.in += check.usage.inputTokens ?? 0;
  usage.out += check.usage.outputTokens ?? 0;
  return leaks(check.text);
}

function mockAnswer(r: PxlRequest) {
  if (r.mode === "explain") return `That message points at line ${r.diagnostic?.line}. Read it slowly: what name or type is the compiler complaining about? Is it declared before you use it?`;
  if (r.mode === "hint") return "Your output differs from the expected one. Try the smallest input you can think of by hand. Does your loop run the right number of times?";
  if (r.mode === "selection") return "These lines read the input and loop over it. What happens to `i` on the last pass?";
  return "Good question! What does your program do on the sample input, step by step? Try printing the variables inside the loop.";
}

/** Answer one Ask PXL request for a member: checks, a heart, the model, then the leak check. */
export async function askPxl(userId: string, r: PxlRequest, title = ""): Promise<Answer> {
  const lock = await pxlLock(userId, r.problem, studentText(r, title));
  if (lock) return { ok: false, error: lock, status: 423 };
  if ((await askedToday(userId)) >= PXL_DAILY_CAP) return { ok: false, error: `That's ${PXL_DAILY_CAP} questions today. PXL is resting until tomorrow.`, status: 429 };
  const [u] = await db.select({ hearts: users.pxlHearts, at: users.pxlHeartsAt }).from(users).where(eq(users.id, userId));
  const next = spendHeart(u.hearts, u.at);
  if (!next) return { ok: false, error: "PXL is out of hearts. One comes back every 3 minutes: think it over meanwhile!", status: 429 };
  // Spend the heart before thinking, so a burst of parallel requests gets one answer, not ten.
  const spent = await db
    .update(users)
    .set({ pxlHearts: next.hearts, pxlHeartsAt: next.at })
    .where(and(eq(users.id, userId), eq(users.pxlHearts, u.hearts), u.at ? eq(users.pxlHeartsAt, u.at) : sql`${users.pxlHeartsAt} is null`))
    .returning({ id: users.id });
  if (!spent.length) return { ok: false, error: "Slow down: one question at a time!", status: 429 };
  const refund = () =>
    db
      .update(users)
      .set({ pxlHearts: u.hearts, pxlHeartsAt: u.at })
      .where(and(eq(users.id, userId), eq(users.pxlHearts, next.hearts), eq(users.pxlHeartsAt, next.at)));

  let text: string;
  const usage = { in: 0, out: 0 };
  let blocked = false;
  let brain: string | null = MOCK ? "mock" : null;
  const started = Date.now();
  if (MOCK) {
    text = mockAnswer(r);
  } else {
    try {
      const prompt = pxlPrompt(r);
      const today = await dailyView();
      const daily = Date.now() < today.end ? dailyNote(today.tiers.map((t) => ({ key: t.problemKey, name: t.problemName }))) : "";
      const instructions = PXL_INSTRUCTIONS + daily;
      const draft = await generate({
        instructions,
        messages: [...pxlHistory(r.history ?? [], signedBy(userId)), { role: "user" as const, content: prompt }],
        maxOutputTokens: 600,
        reasoning: "low",
        timeout: 12_000,
      });
      brain = draft.brain;
      usage.in += draft.usage.inputTokens ?? 0;
      usage.out += draft.usage.outputTokens ?? 0;
      text = draft.text.trim();
      if (await judge(text, prompt, daily, usage)) {
        blocked = true;
        const retry = await generate({
          instructions,
          prompt: `${prompt}\n\n(Your last draft gave too much away. Reply with one short conceptual hint and one guiding question. No code at all.)`,
          maxOutputTokens: 250,
          reasoning: "none",
          timeout: 10_000,
        });
        usage.in += retry.usage.inputTokens ?? 0;
        usage.out += retry.usage.outputTokens ?? 0;
        // The retry gets the same check; if it still says too much, the student gets the safe nudge.
        text = /```/.test(retry.text) || (await judge(retry.text.trim(), prompt, daily, usage)) ? SAFE_FALLBACK : retry.text.trim();
      }
      if (!text) text = SAFE_FALLBACK;
    } catch (e) {
      console.error("[pxl] the model call failed", (e as Error).message);
      await refund();
      return {
        ok: false,
        error: "PXL can't think right now: the free AI services are busy or out of today's quota. Your heart wasn't used. Try again in a bit.",
        status: 503,
      };
    }
  }

  await db.insert(pxlUsage).values({ userId, mode: r.mode, inputTokens: usage.in, outputTokens: usage.out, leakBlocked: blocked, ms: Date.now() - started, brain });
  const h = heartsNow(next.hearts, next.at);
  return { ok: true, text, sig: signAnswer(userId, text), hearts: h.hearts, nextAt: h.nextAt };
}

/** Admin stats: answers in the last day and 30 days, tokens, and leak-check saves. */
export async function pxlStats() {
  const day = new Date(Date.now() - 86400_000);
  const month = new Date(Date.now() - 30 * 86400_000);
  const q = (since: Date) =>
    db
      .select({
        n: count(),
        people: sql<number>`count(distinct ${pxlUsage.userId})::int`,
        tokensIn: sql<number>`coalesce(sum(${pxlUsage.inputTokens}), 0)::int`,
        tokensOut: sql<number>`coalesce(sum(${pxlUsage.outputTokens}), 0)::int`,
        blocked: sql<number>`count(*) filter (where ${pxlUsage.leakBlocked})::int`,
        // How long members waited (answers since timing was recorded).
        medianMs: sql<number | null>`(percentile_cont(0.5) within group (order by ${pxlUsage.ms}))::int`,
        p90Ms: sql<number | null>`(percentile_cont(0.9) within group (order by ${pxlUsage.ms}))::int`,
      })
      .from(pxlUsage)
      .where(gte(pxlUsage.at, since));
  const [[today], [last30], modes, byBrain] = await Promise.all([
    q(day),
    q(month),
    db.select({ mode: pxlUsage.mode, n: count() }).from(pxlUsage).where(and(gte(pxlUsage.at, month), inArray(pxlUsage.mode, ["chat", "explain", "hint", "selection"]))).groupBy(pxlUsage.mode),
    db
      .select({ brain: pxlUsage.brain, n: count(), medianMs: sql<number | null>`(percentile_cont(0.5) within group (order by ${pxlUsage.ms}))::int` })
      .from(pxlUsage)
      .where(and(gte(pxlUsage.at, month), isNotNull(pxlUsage.brain)))
      .groupBy(pxlUsage.brain),
  ]);
  return { today, last30, modes, byBrain, brains: brains().map((b) => b.name), enabled: await pxlEnabled() };
}
