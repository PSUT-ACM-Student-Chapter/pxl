import { sql } from "drizzle-orm";
import { db } from "@/db";
import { evaluateDeps } from "@/lib/health-deps";
import { runnerStatus } from "@/lib/ide-runner";
import { lastSyncAt } from "@/lib/sync";

export const dynamic = "force-dynamic";

const PISTON_CACHE_MS = 15_000;
let pistonCache: { ok: boolean; checkedAt: number } | null = null;

async function checkPiston(): Promise<boolean> {
  const now = Date.now();
  if (pistonCache && now - pistonCache.checkedAt < PISTON_CACHE_MS) {
    return pistonCache.ok;
  }
  const ok = await runnerStatus()
    .then((info) => info !== null)
    .catch(() => false);
  pistonCache = { ok, checkedAt: now };
  return ok;
}

// Deep dependency check for external uptime monitors. Kept separate from /api/health
// so a Codeforces outage or Piston restart never blocks Coolify rolling deploys.
export async function GET() {
  const pistonConfigured = Boolean(process.env.IDE_RUNNER_URL?.trim());

  const [dbOk, pistonOk, syncedAt] = await Promise.all([
    db
      .execute(sql`select 1`)
      .then(() => true)
      .catch((e) => {
        console.error("[health/deps] db check failed", (e as Error).message);
        return false;
      }),
    pistonConfigured ? checkPiston() : Promise.resolve(false),
    lastSyncAt().catch(() => null),
  ]);

  const report = evaluateDeps({ dbOk, pistonConfigured, pistonOk, lastSyncAt: syncedAt });
  return Response.json(report, { status: report.ok ? 200 : 503 });
}
