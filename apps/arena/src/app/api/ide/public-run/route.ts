import { lt } from "drizzle-orm";
import { z } from "zod";
import { db, publicRuns } from "@/db";
import { hmac } from "@/lib/crypto";
import { LIMITS } from "@/lib/ide";
import { localRunner, runCode, runLocally } from "@/lib/ide-runner";
import { dayKey } from "@/lib/scoring";

// POST /api/ide/public-run — the public online IDE (ide.psutacm.com, its own
// repo pxl-ide) runs code here, on the Arena's runner, without a login:
// { language, code, inputs: [{ input, expected? }] }. Only allowed origins can
// call it (CORS). There are no run limits (only the sandbox's own size and time
// limits): each run is recorded anonymously so admins can watch the usage in
// /admin → IDE. No IP address is stored.

export const maxDuration = 60;

/** Sites allowed to call this (comma-separated PUBLIC_IDE_ORIGINS, or ide.psutacm.com). */
const ORIGINS = (process.env.PUBLIC_IDE_ORIGINS ?? "https://ide.psutacm.com")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const allowed = (origin: string | null) =>
  Boolean(origin) && (ORIGINS.includes(origin!) || (process.env.NODE_ENV !== "production" && /^http:\/\/localhost:\d+$/.test(origin!)));

function cors(origin: string | null): Record<string, string> {
  return allowed(origin)
    ? { "Access-Control-Allow-Origin": origin!, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : { Vary: "Origin" };
}

const body = z.object({
  language: z.enum(["cpp", "java", "python"]),
  code: z.string().min(1).max(LIMITS.codeChars),
  inputs: z
    .array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars).optional() }))
    .min(1)
    .max(LIMITS.tests),
});

export function OPTIONS(request: Request) {
  const origin = request.headers.get("origin");
  return new Response(null, { status: allowed(origin) ? 204 : 403, headers: cors(origin) });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const headers = cors(origin);
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (!allowed(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: "That code or input is too big, or something's missing." }, 400);

  // The visitor: their network address mixed with the day and the app secret, one way.
  const ip = (request.headers.get("x-forwarded-for")?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "unknown").trim();
  const today = dayKey(new Date());
  const visitor = hmac(`public-ide:${today}:${ip}`);

  const { language, code, inputs } = parsed.data;
  const started = Date.now();
  const result = localRunner ? await runLocally(language, code, inputs) : await runCode(language, code, inputs);
  const ok = result.ok && result.runs.every((r) => r.verdict === "ok" || r.verdict === "accepted");
  await db.insert(publicRuns).values({ visitor, language, ok, ms: Date.now() - started });
  // The admin usage counts look back 30 days; drop older rows now and then.
  if (Math.random() < 0.02) await db.delete(publicRuns).where(lt(publicRuns.at, new Date(Date.now() - 31 * 86400_000))).catch(() => {});
  return reply(result);
}
