import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq, gt } from "drizzle-orm";
import { db, icpcContests } from "@/db";
import { currentUser } from "@/lib/auth";
import { hasAnyIcpcPermission, icpcStorageRoot } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import {
  evaluateIcpcHealth,
  listRealJudgehosts,
  type IcpcHealthReport,
  type NormalizedJudgehost,
  type ProcessResources,
} from "@/lib/icpc-health";
import { getIcpcCacheTelemetry } from "@/lib/icpc-runtime-cache";

export const dynamic = "force-dynamic";

const CHUNK_DIR = path.join(os.tmpdir(), "pxl-icpc-chunks");
const CHUNK_QUOTA_BYTES = 512 * 1024 * 1024;
const CACHE_TTL_MS = 10_000;

let cachedReport: { report: IcpcHealthReport; expiresAt: number } | null = null;
let inFlightProbe: Promise<IcpcHealthReport> | null = null;

async function isDirWritable(dir: string): Promise<boolean> {
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.access(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function inspectDiskSpace(dir: string): Promise<{ freeBytes: number | null; totalBytes: number | null }> {
  try {
    const stats = await fs.statfs(dir);
    const bsize = Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * bsize;
    const totalBytes = Number(stats.blocks) * bsize;
    if (!Number.isFinite(freeBytes) || !Number.isFinite(totalBytes) || totalBytes <= 0) {
      return { freeBytes: null, totalBytes: null };
    }
    return { freeBytes, totalBytes };
  } catch {
    return { freeBytes: null, totalBytes: null };
  }
}

function sampleProcessResources(): ProcessResources {
  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  const loads = os.loadavg();
  const loadAvg1m = Number.isFinite(loads[0]) ? Math.round(loads[0] * 100) / 100 : null;
  return {
    rssMb: toMb(mem.rss),
    heapUsedMb: toMb(mem.heapUsed),
    heapTotalMb: toMb(mem.heapTotal),
    uptimeSec: Math.round(process.uptime()),
    loadAvg1m,
  };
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

async function probeDomjudge(): Promise<{
  configured: boolean;
  reachable: boolean;
  version?: string;
  active: number;
  total: number;
  judgehosts: NormalizedJudgehost[];
}> {
  const dj = getDomjudgeClient();
  if (!dj) {
    return { configured: false, reachable: false, active: 0, total: 0, judgehosts: [] };
  }
  const [pingRes, hostsRes] = await Promise.allSettled([dj.ping(3_000), dj.getJudgehosts(3_000)]);
  if (pingRes.status !== "fulfilled" || !pingRes.value.ok) {
    return { configured: true, reachable: false, active: 0, total: 0, judgehosts: [] };
  }
  const rawHosts = hostsRes.status === "fulfilled" ? hostsRes.value : [];
  const judgehosts = listRealJudgehosts(rawHosts);
  return {
    configured: true,
    reachable: true,
    version: pingRes.value.domjudgeVersion,
    active: judgehosts.filter((h) => h.online).length,
    total: judgehosts.length,
    judgehosts,
  };
}

async function runHealthProbe(): Promise<IcpcHealthReport> {
  const now = Date.now();
  const storageRoot = icpcStorageRoot();
  const cutoff = new Date(now - 15 * 60_000);
  const [dbResult, djResult, storageWritable, disk, staging] = await Promise.all([
    db
      .select({
        id: icpcContests.id,
        domjudgeContestId: icpcContests.domjudgeContestId,
        judgeBackend: icpcContests.judgeBackend,
      })
      .from(icpcContests)
      .where(and(eq(icpcContests.status, "running"), gt(icpcContests.endsAt, cutoff)))
      .then((rows) => ({ ok: true, rows }))
      .catch((e) => {
        console.error("[health/icpc] db check failed:", (e as Error).message);
        return {
          ok: false,
          rows: [] as Array<{ id: string; domjudgeContestId: string | null; judgeBackend: string }>,
        };
      }),
    probeDomjudge(),
    isDirWritable(storageRoot),
    inspectDiskSpace(storageRoot),
    inspectChunkStaging(),
  ]);

  const report = evaluateIcpcHealth({
    dbOk: dbResult.ok,
    domjudgeConfigured: djResult.configured,
    domjudgeReachable: djResult.reachable,
    domjudgeVersion: djResult.version,
    activeJudgehosts: djResult.active,
    totalJudgehosts: djResult.total,
    judgehosts: djResult.judgehosts,
    storageWritable,
    diskFreeBytes: disk.freeBytes,
    diskTotalBytes: disk.totalBytes,
    chunkStagingWritable: staging.writable,
    chunkStagingUsedBytes: staging.usedBytes,
    chunkStagingQuotaBytes: CHUNK_QUOTA_BYTES,
    runningContests: dbResult.rows.length,
    runningDomjudgeContests: dbResult.rows.filter(
      (r) => r.judgeBackend === "domjudge" && Boolean(r.domjudgeContestId),
    ).length,
    resources: sampleProcessResources(),
    caches: getIcpcCacheTelemetry(),
  });

  cachedReport = { report, expiresAt: Date.now() + CACHE_TTL_MS };
  return report;
}

function redactForPublic(report: IcpcHealthReport) {
  return {
    ok: report.ok,
    status: report.status,
    checkedAt: report.checkedAt,
    checks: {
      db: report.checks.db,
      domjudge: {
        ok: report.checks.domjudge.ok,
        status: report.checks.domjudge.status,
      },
      storage: report.checks.storage,
      disk: {
        ok: report.checks.disk.ok,
        status: report.checks.disk.status,
      },
      chunkStaging: {
        ok: report.checks.chunkStaging.ok,
        status: report.checks.chunkStaging.status,
      },
    },
  };
}

/**
 * GET /api/health/icpc
 * Dedicated ICPC subsystem health check for uptime monitors & contest-day readiness.
 * Kept separate from /api/health so DOMjudge maintenance never blocks Coolify rolling deploys.
 * Public callers receive minimal status fields; authenticated ICPC staff/admins receive full
 * judgehost, disk GB, and process resource telemetry and may bypass the 10s cache via ?fresh=1.
 */
export async function GET(request: Request) {
  let isStaff = false;
  if (request.headers.get("cookie")) {
    const user = await currentUser().catch(() => null);
    if (user) {
      isStaff =
        user.isAdmin ||
        (await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"]).catch(() => false));
    }
  }

  const bypass = isStaff && new URL(request.url).searchParams.get("fresh") === "1";
  const now = Date.now();

  let report: IcpcHealthReport;
  if (!bypass && cachedReport && cachedReport.expiresAt > now) {
    report = cachedReport.report;
  } else {
    if (!inFlightProbe) {
      inFlightProbe = runHealthProbe().finally(() => {
        inFlightProbe = null;
      });
    }
    report = await inFlightProbe;
  }

  return Response.json(isStaff ? report : redactForPublic(report), {
    status: report.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
