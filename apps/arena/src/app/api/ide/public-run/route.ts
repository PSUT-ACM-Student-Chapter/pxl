import { count, eq, gte, lt, sql } from "drizzle-orm";
import { after } from "next/server";
import { db, publicRuns } from "@/db";
import { hmac } from "@/lib/crypto";
import { LIMITS } from "@/lib/ide";
import { runBody, timedRun } from "@/lib/ide-runner";
import { dayKey } from "@/lib/scoring";

// POST /api/ide/public-run — the public online IDE (ide.psutacm.com, its own
// repo pxl-ide) runs code here, on the Arena's runner, without a login:
// { language, code, inputs: [{ input, expected? }] }. Only allowed origins can
// call it (CORS), but scripts can fake an Origin, so each network also gets
// LIMITS.publicRunsPerHour runs an hour (plus a global hourly cap). Each run is
// recorded anonymously (a daily hash of the network address, never the address)
// so admins can watch the usage in /admin → IDE.

export const maxDuration = 60;
const GLOBAL_PUBLIC_RUNS_PER_HOUR = 1200;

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

const body = runBody(LIMITS.tests);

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
  // Prefer headers set by Cloudflare/Traefik (x-forwarded-for is appended to on the right).
  const ip = (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",").at(-1) ??
    "unknown"
  ).trim();
  const today = dayKey(new Date());
  const visitor = hmac(`public-ide:${today}:${ip}`);

  const [{ mine, total }] = await db
    .select({
      mine: sql<number>`count(*) filter (where ${publicRuns.visitor} = ${visitor})`.mapWith(Number),
      total: count(),
    })
    .from(publicRuns)
    .where(gte(publicRuns.at, new Date(Date.now() - 3600_000)));
  if (mine >= LIMITS.publicRunsPerHour) return reply({ ok: false, error: "Too many runs from this network in the last hour. Try again in a bit." }, 429);
  if (total >= GLOBAL_PUBLIC_RUNS_PER_HOUR) return reply({ ok: false, error: "The public runner is at capacity right now. Try again in a bit." }, 429);

  const { language, code, inputs } = parsed.data;
  // Recorded before it runs, so a burst of parallel requests counts toward the limit straight away.
  const [run] = await db.insert(publicRuns).values({ visitor, language, ok: false, ms: 0 }).returning({ id: publicRuns.id });
  const { result, ok, ms } = await timedRun(language, code, inputs);
  // Defer telemetry update + occasional 30-day pruning so the IDE gets its output immediately.
  const finish = async () => {
    await db.update(publicRuns).set({ ok, ms }).where(eq(publicRuns.id, run.id)).catch(() => {});
    if (Math.random() < 0.02) await db.delete(publicRuns).where(lt(publicRuns.at, new Date(Date.now() - 31 * 86400_000))).catch(() => {});
  };
  try {
    after(finish);
  } catch {
    void finish();
  }
  return reply(result);
}
