import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { generateText, type LanguageModel } from "ai";
import { and, count, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db, duels, minidivPlayers, minidivs, pxlUsage, users } from "@/db";
import { dailyView } from "./daily";
import { cachedLiveContests } from "./live";
import {
  heartsNow,
  leakCheckPrompt,
  leaks,
  PXL_DAILY_CAP,
  PXL_INSTRUCTIONS,
  pxlPrompt,
  type PxlRequest,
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
// it. Only counts are stored, never questions or code.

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

/** One model call, on the first AI service that answers. */
function generate(options: Omit<Parameters<typeof generateText>[0], "model">) {
  return tryInOrder(
    brains(),
    (b) => generateText({ ...options, model: b.model } as Parameters<typeof generateText>[0]),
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
export async function pxlLock(userId: string, problemKey: string | null): Promise<string | null> {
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
  if (problemKey) {
    const today = await dailyView();
    if (today.tiers.some((t) => t.problemKey === problemKey) && Date.now() < today.end)
      return "This is one of today's Daily Gud problems. PXL can help with it after the round ends.";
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

type Answer = { ok: true; text: string; hearts: number; nextAt: number | null } | { ok: false; error: string; status: number };

function mockAnswer(r: PxlRequest) {
  if (r.mode === "explain") return `That message points at line ${r.diagnostic?.line}. Read it slowly: what name or type is the compiler complaining about? Is it declared before you use it?`;
  if (r.mode === "hint") return "Your output differs from the expected one. Try the smallest input you can think of by hand. Does your loop run the right number of times?";
  if (r.mode === "selection") return "These lines read the input and loop over it. What happens to `i` on the last pass?";
  return "Good question! What does your program do on the sample input, step by step? Try printing the variables inside the loop.";
}

/** Answer one Ask PXL request for a member: checks, the model, the leak check, then a heart. */
export async function askPxl(userId: string, r: PxlRequest): Promise<Answer> {
  const lock = await pxlLock(userId, r.problem);
  if (lock) return { ok: false, error: lock, status: 423 };
  const [u] = await db.select({ hearts: users.pxlHearts, at: users.pxlHeartsAt }).from(users).where(eq(users.id, userId));
  const next = spendHeart(u.hearts, u.at);
  if (!next) return { ok: false, error: "PXL is out of hearts. One comes back every 3 minutes: think it over meanwhile!", status: 429 };
  if ((await askedToday(userId)) >= PXL_DAILY_CAP) return { ok: false, error: `That's ${PXL_DAILY_CAP} questions today. PXL is resting until tomorrow.`, status: 429 };

  let text: string;
  let tokensIn = 0;
  let tokensOut = 0;
  let blocked = false;
  if (MOCK) {
    text = mockAnswer(r);
  } else {
    try {
      const history = (r.history ?? []).map((t) => ({ role: t.role, content: t.text }));
      const draft = await generate({
        instructions: PXL_INSTRUCTIONS,
        messages: [...history, { role: "user" as const, content: pxlPrompt(r) }],
        maxOutputTokens: 600,
        reasoning: "low",
        timeout: 30_000,
      });
      tokensIn += draft.usage.inputTokens ?? 0;
      tokensOut += draft.usage.outputTokens ?? 0;
      text = draft.text.trim();
      // The second opinion: does this give the solution away?
      const check = await generate({ prompt: leakCheckPrompt(text), maxOutputTokens: 5, reasoning: "none", timeout: 15_000 });
      tokensIn += check.usage.inputTokens ?? 0;
      tokensOut += check.usage.outputTokens ?? 0;
      if (leaks(check.text)) {
        blocked = true;
        const retry = await generate({
          instructions: PXL_INSTRUCTIONS,
          prompt: `${pxlPrompt(r)}\n\n(Your last draft gave too much away. Reply with one short conceptual hint and one guiding question. No code at all.)`,
          maxOutputTokens: 250,
          reasoning: "none",
          timeout: 20_000,
        });
        tokensIn += retry.usage.inputTokens ?? 0;
        tokensOut += retry.usage.outputTokens ?? 0;
        text = /```/.test(retry.text) ? SAFE_FALLBACK : retry.text.trim();
      }
    } catch (e) {
      console.error("[pxl] the model call failed", (e as Error).message);
      return {
        ok: false,
        error: "PXL can't think right now: the free AI services are busy or out of today's quota. Your heart wasn't used. Try again in a bit.",
        status: 503,
      };
    }
  }

  // Spend the heart only once there's an answer (and only if no other request spent it meanwhile).
  const spent = await db
    .update(users)
    .set({ pxlHearts: next.hearts, pxlHeartsAt: next.at })
    .where(and(eq(users.id, userId), eq(users.pxlHearts, u.hearts), u.at ? eq(users.pxlHeartsAt, u.at) : sql`${users.pxlHeartsAt} is null`))
    .returning({ id: users.id });
  if (!spent.length) return { ok: false, error: "Slow down: one question at a time!", status: 429 };
  await db.insert(pxlUsage).values({ userId, mode: r.mode, inputTokens: tokensIn, outputTokens: tokensOut, leakBlocked: blocked });
  const h = heartsNow(next.hearts, next.at);
  return { ok: true, text, hearts: h.hearts, nextAt: h.nextAt };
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
      })
      .from(pxlUsage)
      .where(gte(pxlUsage.at, since));
  const [[today], [last30], modes] = await Promise.all([
    q(day),
    q(month),
    db.select({ mode: pxlUsage.mode, n: count() }).from(pxlUsage).where(and(gte(pxlUsage.at, month), inArray(pxlUsage.mode, ["chat", "explain", "hint", "selection"]))).groupBy(pxlUsage.mode),
  ]);
  return { today, last30, modes, brains: brains().map((b) => b.name), enabled: await pxlEnabled() };
}
