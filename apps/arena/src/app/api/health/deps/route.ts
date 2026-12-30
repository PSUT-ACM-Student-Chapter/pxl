import { sql } from "drizzle-orm";
import { db } from "@/db";
import { evaluateDeps } from "@/lib/health-deps";
import { countOnlineIdeWorkers } from "@/lib/icpc-worker-scheduler";
import { runnerStatus } from "@/lib/ide-runner";
import { isNativeIdeWorkerPoolLiveEnabled } from "@/lib/runtime-settings";
import { lastSyncAt } from "@/lib/sync";

export const dynamic = "force-dynamic";

const RUNNER_CACHE_MS = 15_000;
let pistonCache: { ok: boolean; checkedAt: number } | null = null;
let pistonInflight: Promise<boolean> | null = null;
let nativeWorkersCache: { online: number; checkedAt: number } | null = null;
let nativeInflight: Promise<number> | null = null;

async function checkPiston(): Promise<boolean> {
  if (pistonCache && Date.now() - pistonCache.checkedAt < RUNNER_CACHE_MS) {
    return pistonCache.ok;
  }
  if (!pistonInflight) {
    pistonInflight = runnerStatus()
      .then((info) => {
        const ok = info !== null;
        pistonCache = { ok, checkedAt: Date.now() };
        return ok;
      })
      .catch(() => {
        pistonCache = { ok: false, checkedAt: Date.now() };
        return false;
      })
      .finally(() => {
        pistonInflight = null;
      });
  }
  return pistonInflight;
}

async function checkNativeIdeWorkers(): Promise<number> {
  if (nativeWorkersCache && Date.now() - nativeWorkersCache.checkedAt < RUNNER_CACHE_MS) {
    return nativeWorkersCache.online;
  }
  if (!nativeInflight) {
    nativeInflight = countOnlineIdeWorkers(null)
      .then((online) => {
        nativeWorkersCache = { online, checkedAt: Date.now() };
        return online;
      })
      .catch(() => 0)
      .finally(() => {
        nativeInflight = null;
      });
  }
  return nativeInflight;
}

// Deep dependency check for external uptime monitors. Kept separate from /api/health
// so a Codeforces outage or Piston restart never blocks Coolify rolling deploys.
export async function GET() {
  const pistonConfigured = Boolean(process.env.IDE_RUNNER_URL?.trim());
  const nativeIdePoolEnabled = await isNativeIdeWorkerPoolLiveEnabled();

  const [dbOk, pistonOk, nativeWorkersOnline, syncedAt] = await Promise.all([
    db
      .execute(sql`select 1`)
      .then(() => true)
      .catch((e) => {
        console.error("[health/deps] db check failed", (e as Error).message);
        return false;
      }),
    pistonConfigured ? checkPiston() : Promise.resolve(false),
    nativeIdePoolEnabled ? checkNativeIdeWorkers() : Promise.resolve(0),
    lastSyncAt().catch(() => null),
  ]);

  const report = evaluateDeps({
    dbOk,
    pistonConfigured,
    pistonOk,
    nativeIdePoolEnabled,
    nativeWorkersOnline,
    lastSyncAt: syncedAt,
  });
  return Response.json(report, {
    status: report.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
