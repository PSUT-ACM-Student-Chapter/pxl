import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq, gt } from "drizzle-orm";
import { db, icpcContests } from "@/db";
import { icpcStorageRoot } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { evaluateIcpcHealth, type IcpcHealthReport } from "@/lib/icpc-health";

export const dynamic = "force-dynamic";

const CHUNK_DIR = path.join(os.tmpdir(), "pxl-icpc-chunks");
const CHUNK_QUOTA_BYTES = 512 * 1024 * 1024;
const CACHE_TTL_MS = 10_000;

let cachedReport: { report: IcpcHealthReport; expiresAt: number } | null = null;

async function isDirWritable(dir: string): Promise<boolean> {
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.access(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function inspectChunkStaging(): Promise<{ writable: boolean; usedBytes: number }> {
  const writable = await isDirWritable(CHUNK_DIR);
  if (!writable) return { writable: false, usedBytes: 0 };
  try {
    const entries = await fs.readdir(CHUNK_DIR);
    let usedBytes = 0;
    await Promise.all(
      entries.map(async (name) => {
        const st = await fs.stat(path.join(CHUNK_DIR, name)).catch(() => null);
        if (st?.isFile()) usedBytes += st.size;
      }),
    );
    return { writable: true, usedBytes };
  } catch {
    return { writable: true, usedBytes: 0 };
  }
}

async function probeDomjudge() {
  const dj = getDomjudgeClient();
  if (!dj) {
    return { configured: false, reachable: false, version: undefined as string | undefined, active: 0, total: 0 };
  }
  const [pingRes, hostsRes] = await Promise.allSettled([dj.ping(3_000), dj.getJudgehosts(3_000)]);
  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) {
    return { configured: true, reachable: false, version: undefined as string | undefined, active: 0, total: 0 };
  }
  const hosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const visible = hosts.filter((h) => !h.hidden);
  const nowSec = Date.now() / 1000;
  const active = visible.filter(
    (h) => Boolean(h.enabled ?? h.active) && h.polltime != null && nowSec - h.polltime < 120,
  ).length;
  return {
    configured: true,
    reachable: true,
    version: pingRes.value.domjudgeVersion,
    active,
    total: visible.length,
  };
}

/**
 * GET /api/health/icpc
 * Dedicated ICPC subsystem health check for uptime monitors & contest-day readiness.
 * Kept separate from /api/health so DOMjudge maintenance never blocks Coolify rolling deploys.
 */
export async function GET(request: Request) {
  const bypass = new URL(request.url).searchParams.get("fresh") === "1";
  const now = Date.now();
  if (!bypass && cachedReport && cachedReport.expiresAt > now) {
    return Response.json(cachedReport.report, {
      status: cachedReport.report.ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const cutoff = new Date(now - 15 * 60_000);
  const [dbResult, djResult, storageWritable, staging] = await Promise.all([
    db
      .select({ id: icpcContests.id, domjudgeContestId: icpcContests.domjudgeContestId })
      .from(icpcContests)
      .where(and(eq(icpcContests.status, "running"), gt(icpcContests.endsAt, cutoff)))
      .then((rows) => ({ ok: true, rows }))
      .catch((e) => {
        console.error("[health/icpc] db check failed:", (e as Error).message);
        return { ok: false, rows: [] as Array<{ id: string; domjudgeContestId: string | null }> };
      }),
    probeDomjudge(),
    isDirWritable(icpcStorageRoot()),
    inspectChunkStaging(),
  ]);

  const report = evaluateIcpcHealth({
    dbOk: dbResult.ok,
    domjudgeConfigured: djResult.configured,
    domjudgeReachable: djResult.reachable,
    domjudgeVersion: djResult.version,
    activeJudgehosts: djResult.active,
    totalJudgehosts: djResult.total,
    storageWritable,
    chunkStagingWritable: staging.writable,
    chunkStagingUsedBytes: staging.usedBytes,
    chunkStagingQuotaBytes: CHUNK_QUOTA_BYTES,
    runningContests: dbResult.rows.length,
    runningDomjudgeContests: dbResult.rows.filter((r) => Boolean(r.domjudgeContestId)).length,
  });

  cachedReport = { report, expiresAt: Date.now() + CACHE_TTL_MS };
  return Response.json(report, {
    status: report.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
