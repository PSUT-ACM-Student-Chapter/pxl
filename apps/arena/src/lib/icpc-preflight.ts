import "server-only";
import { readFile } from "node:fs/promises";
import { and, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import {
  clusterNodes,
  db,
  getDatabasePoolMax,
  icpcContests,
  icpcJudgements,
  icpcProblemRevisions,
  icpcProblemSolutions,
  icpcTeams,
  judgeWorkers,
} from "@/db";
import { getContestPrewarmStatus, triggerContestPrewarm } from "./cas-gc";
import {
  getIcpcContestProblemsCached,
  readProblemStatement,
  readProblemStatementPdf,
  statProblemStatementPdfBytes,
} from "./icpc";

type IcpcContestRow = typeof icpcContests.$inferSelect;
import {
  computeCachedContestScoreboard,
  getEffectiveContestState,
} from "./icpc-control-plane";
import { getOrBuildContestProblemsetPdf } from "./icpc-problemset-booklet";
import { getIcpcScalingSettings } from "./icpc-scaling-settings";
import {
  detectScalingPreset,
  recommendedIdeGlobalRunsPerHour,
} from "./icpc-scaling-settings-core";
import {
  buildContestReadinessSnapshot,
  detectDbEngine,
  evaluateDbReadiness,
  evaluateNetworkReadiness,
  evaluateVpsReadiness,
  evaluateWorkerReadiness,
  type ContestReadinessSnapshot,
  type ReadinessCheckItem,
} from "./icpc-readiness-rules";

export type PreflightSeverity = "ok" | "warn" | "fail";

export type PreflightCheckItem = {
  id: string;
  label: string;
  status: PreflightSeverity;
  value: string;
  detail: string;
};

export type ContestPreflightReport = {
  checkedAtIso: string;
  campusPublicIp: string | null;
  campusLanUrl: string | null;
  ulimitNofile: number | null;
  somaxconn: number | null;
  heapUsedMb: number;
  heapTotalMb: number;
  rssMb: number;
  dbPoolMax: number;
  singleNodeMode: boolean;
  pdfTotalBytes: number;
  pdfCount: number;
  problemCount: number;
  casReadyCount: number;
  casMissingLetters: string[];
  customCheckerCount: number;
  modelSolutionCount: number;
  pools: {
    reference: { workers: number; slots: number };
    official: { workers: number; slots: number };
    ide: { workers: number; slots: number };
    emergency: { workers: number; slots: number };
  };
  checks: PreflightCheckItem[];
  readiness: ContestReadinessSnapshot;
};

export type ContestPrewarmReport = {
  warmedAtIso: string;
  durationMs: number;
  problemCount: number;
  pdfsWarmed: number;
  pdfTotalBytes: number;
  jsonWarmed: number;
  bookletBytes: number;
  scoreboardWarmed: boolean;
  casReadyCount: number;
  casMissingLetters: string[];
  customCheckerCount: number;
  modelSolutionCount: number;
  onlineWorkers: number;
  warmWorkers: number;
  analyzeOk: boolean;
};

const IP_CHAR_RE = /^[0-9a-fA-F:.]{3,64}$/;

function extractPublicIp(headers: Headers): string | null {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp && IP_CHAR_RE.test(cfIp)) return cfIp;
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && IP_CHAR_RE.test(realIp)) return realIp;
  // Use the rightmost proxy-appended entry in X-Forwarded-For to prevent client-spoofed left entries.
  const xffParts = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const xff = xffParts?.at(-1);
  if (xff && IP_CHAR_RE.test(xff)) return xff;
  return null;
}

async function readLinuxUlimitNofile(): Promise<number | null> {
  try {
    const raw = await readFile("/proc/self/limits", "utf8");
    for (const line of raw.split("\n")) {
      if (line.startsWith("Max open files")) {
        const parts = line.replace("Max open files", "").trim().split(/\s+/);
        if (parts[0] === "unlimited") return Number.MAX_SAFE_INTEGER;
        const parsed = Number.parseInt(parts[0] ?? "", 10);
        return Number.isFinite(parsed) ? parsed : null;
      }
    }
  } catch {
    // Non-Linux or restricted /proc
  }
  return null;
}

async function readLinuxSomaxconn(): Promise<number | null> {
  try {
    const raw = await readFile("/proc/sys/net/core/somaxconn", "utf8");
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function inspectContestCasAndCheckers(
  contestId: string,
  problems: ReadonlyArray<{ id: string; letter: string }>,
): Promise<{
  casReadyCount: number;
  casMissingLetters: string[];
  customCheckerCount: number;
  modelSolutionCount: number;
}> {
  const [revRows, solCountRows] = await Promise.all([
    db
      .select({
        problemId: icpcProblemRevisions.problemId,
        manifestSha256: icpcProblemRevisions.manifestSha256,
        testcaseCount: icpcProblemRevisions.testcaseCount,
        manifestJson: icpcProblemRevisions.manifestJson,
      })
      .from(icpcProblemRevisions)
      .where(
        and(
          eq(icpcProblemRevisions.contestId, contestId),
          eq(icpcProblemRevisions.status, "published"),
        ),
      )
      .orderBy(desc(icpcProblemRevisions.revision)),
    problems.length > 0
      ? db
          .select({ cnt: sql<number>`count(*)::int` })
          .from(icpcProblemSolutions)
          .where(
            sql`${icpcProblemSolutions.problemId} IN (${sql.join(
              problems.map((p) => sql`${p.id}::uuid`),
              sql`, `,
            )})`,
          )
      : Promise.resolve([{ cnt: 0 }]),
  ]);

  const latestRevByProblem = new Map<
    string,
    { manifestSha256: string; testcaseCount: number; hasCustomChecker: boolean }
  >();
  for (const r of revRows) {
    if (latestRevByProblem.has(r.problemId)) continue;
    const m = r.manifestJson as Record<string, unknown> | null;
    const checker = m && typeof m.checker === "object" && m.checker !== null
      ? (m.checker as Record<string, unknown>)
      : null;
    const hasCustomChecker = Boolean(
      checker &&
        (checker.kind === "custom" ||
          (Array.isArray(checker.files) && checker.files.length > 0)),
    );
    latestRevByProblem.set(r.problemId, {
      manifestSha256: r.manifestSha256,
      testcaseCount: r.testcaseCount,
      hasCustomChecker,
    });
  }

  let casReadyCount = 0;
  let customCheckerCount = 0;
  const casMissingLetters: string[] = [];
  for (const p of problems) {
    const rev = latestRevByProblem.get(p.id);
    if (rev && rev.manifestSha256 && rev.testcaseCount > 0) {
      casReadyCount += 1;
      if (rev.hasCustomChecker) customCheckerCount += 1;
    } else {
      casMissingLetters.push(p.letter);
    }
  }

  return {
    casReadyCount,
    casMissingLetters,
    customCheckerCount,
    modelSolutionCount: solCountRows[0]?.cnt ?? 0,
  };
}

/**
 * Runs a comprehensive server-side pre-flight diagnostic for a 200–300 team contest (#730).
 */
export async function runContestPreflightCheck(
  contest: Pick<IcpcContestRow, "id" | "slug" | "title" | "startsAt">,
  requestHeaders: Headers,
): Promise<ContestPreflightReport> {
  const problems = await getIcpcContestProblemsCached(contest.id);
  const activeCutoff = new Date(Date.now() - 45_000);

  const [
    ulimitNofile,
    somaxconn,
    casInfo,
    onlineWorkerRows,
    pdfSizes,
    dbVerRows,
    peerRows,
    recentVerdictRows,
    loadtestTeamRows,
  ] = await Promise.all([
    readLinuxUlimitNofile(),
    readLinuxSomaxconn(),
    inspectContestCasAndCheckers(contest.id, problems),
    db
      .select({
        id: judgeWorkers.id,
        name: judgeWorkers.name,
        pool: judgeWorkers.pool,
        slots: judgeWorkers.slots,
        isolationMode: judgeWorkers.isolationMode,
        lastSeenAt: judgeWorkers.lastSeenAt,
        scopedContestId: clusterNodes.scopedContestId,
      })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(judgeWorkers.status, "online"),
          gt(judgeWorkers.lastSeenAt, activeCutoff),
          eq(clusterNodes.role, "worker"),
          eq(clusterNodes.status, "active"),
          or(isNull(clusterNodes.scopedContestId), eq(clusterNodes.scopedContestId, contest.id)),
        ),
      ),
    Promise.all(
      problems.map((p) => (p.statementPath ? statProblemStatementPdfBytes(contest.id, p.id) : 0)),
    ),
    db
      .execute(sql`SELECT version() AS ver`)
      .catch(() => [] as Array<{ ver?: string }>),
    db
      .select({
        nodeId: clusterNodes.nodeId,
        name: clusterNodes.name,
        status: clusterNodes.status,
        lastSeenAt: clusterNodes.lastSeenAt,
      })
      .from(clusterNodes)
      .where(
        and(
          eq(clusterNodes.role, "lan_contest"),
          ne(clusterNodes.status, "revoked"),
          or(isNull(clusterNodes.scopedContestId), eq(clusterNodes.scopedContestId, contest.id)),
        ),
      )
      .catch(() => []),
    db
      .select({ verdict: icpcJudgements.verdict })
      .from(icpcJudgements)
      .where(eq(icpcJudgements.contestId, contest.id))
      .orderBy(desc(icpcJudgements.createdAt))
      .limit(50)
      .catch(() => []),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(icpcTeams)
      .where(
        and(
          eq(icpcTeams.contestId, contest.id),
          sql`lower(${icpcTeams.name}) LIKE 'loadtest-team%'`,
        ),
      )
      .catch(() => [{ cnt: 0 }]),
  ]);

  const pools = {
    reference: { workers: 0, slots: 0 },
    official: { workers: 0, slots: 0 },
    ide: { workers: 0, slots: 0 },
    emergency: { workers: 0, slots: 0 },
  };
  for (const w of onlineWorkerRows) {
    const bucket = pools[w.pool];
    if (bucket) {
      bucket.workers += 1;
      bucket.slots += Math.max(1, w.slots);
    }
  }

  let pdfTotalBytes = 0;
  let pdfCount = 0;
  for (const sz of pdfSizes) {
    if (sz > 0) {
      pdfCount += 1;
      pdfTotalBytes += sz;
    }
  }

  const mem = process.memoryUsage();
  const heapUsedMb = Math.round(mem.heapUsed / (1024 * 1024));
  const heapTotalMb = Math.round(mem.heapTotal / (1024 * 1024));
  const rssMb = Math.round(mem.rss / (1024 * 1024));
  const dbPoolMax = getDatabasePoolMax();
  const singleNodeMode = process.env.PXL_SINGLE_NODE === "1" || process.env.PXL_SINGLE_NODE === "true";
  const campusPublicIp = extractPublicIp(requestHeaders);
  const campusLanUrl = process.env.NEXT_PUBLIC_CAMPUS_LAN_URL?.trim() || null;

  const checks: PreflightCheckItem[] = [];

  // 1. File descriptor limit
  checks.push({
    id: "ulimit",
    label: "Open File Limit (ulimit -n)",
    status: ulimitNofile === null ? "warn" : ulimitNofile >= 16384 ? "ok" : "warn",
    value:
      ulimitNofile === null
        ? "Unavailable"
        : ulimitNofile === Number.MAX_SAFE_INTEGER
          ? "unlimited"
          : ulimitNofile.toLocaleString(),
    detail:
      ulimitNofile !== null && ulimitNofile < 16384
        ? "Recommended >= 16,384 for 300+ SSE streams & sockets."
        : "Headroom verified for 300+ concurrent SSE streams.",
  });

  // 2. TCP listen backlog
  checks.push({
    id: "somaxconn",
    label: "TCP Backlog (somaxconn)",
    status: somaxconn === null ? "warn" : somaxconn >= 4096 ? "ok" : "warn",
    value: somaxconn === null ? "Unavailable" : somaxconn.toLocaleString(),
    detail:
      somaxconn !== null && somaxconn < 4096
        ? "Recommended >= 4,096 (`sysctl -w net.core.somaxconn=4096`) for kickoff bursts."
        : "Ready for simultaneous kickoff TCP connections.",
  });

  // 3. DB pool & Node heap
  checks.push({
    id: "db-pool",
    label: "Postgres Pool & Heap",
    status: dbPoolMax >= 30 ? "ok" : "warn",
    value: `Pool ${dbPoolMax} · Heap ${heapUsedMb}/${heapTotalMb} MB · RSS ${rssMb} MB`,
    detail:
      dbPoolMax < 30
        ? "Set DATABASE_POOL_MAX=40 & NODE_OPTIONS=--max-old-space-size=2048 in Coolify for 300 teams."
        : singleNodeMode
          ? "Pool sized for 300 teams; PXL_SINGLE_NODE=1 active (0 IDE waiter DB polls)."
          : "Pool sized for 300 teams; consider PXL_SINGLE_NODE=1 on a single-VPS setup.",
  });

  // 4. Combined PDF size
  const pdfMb = pdfTotalBytes / (1024 * 1024);
  checks.push({
    id: "pdfs",
    label: "Combined Statement PDFs",
    status: pdfCount === 0 ? "warn" : pdfMb > 30 ? "fail" : pdfMb > 20 ? "warn" : "ok",
    value: `${pdfCount}/${problems.length} PDFs · ${formatMb(pdfTotalBytes)}`,
    detail:
      pdfMb > 30
        ? "Exceeds 30 MB — compress PDFs with Ghostscript (-dPDFSETTINGS=/ebook) before kickoff."
        : pdfMb > 20
          ? "Above 20 MB — compressing images will speed up kickoff downloads."
          : "Fits cleanly inside Arena's 96 MB statement cache & CDN edge.",
  });

  // 5. CAS manifests & custom checkers
  checks.push({
    id: "cas",
    label: "CAS Testcase Packages",
    status:
      problems.length === 0
        ? "warn"
        : casInfo.casMissingLetters.length === 0
          ? "ok"
          : "fail",
    value: `${casInfo.casReadyCount}/${problems.length} ready${casInfo.customCheckerCount > 0 ? ` · ${casInfo.customCheckerCount} custom checker${casInfo.customCheckerCount === 1 ? "" : "s"}` : ""}`,
    detail:
      casInfo.casMissingLetters.length > 0
        ? `Missing published CAS manifest/testcases: ${casInfo.casMissingLetters.join(", ")}.`
        : `All problem testcases verified in CAS (${casInfo.modelSolutionCount} model solution${casInfo.modelSolutionCount === 1 ? "" : "s"} attached).`,
  });

  // 6. Worker Fleet Pools
  const judgeSlots = pools.reference.slots + pools.official.slots;
  checks.push({
    id: "workers",
    label: "Online Worker Fleet",
    status:
      judgeSlots === 0
        ? "fail"
        : pools.reference.slots === 0 || judgeSlots < 16
          ? "warn"
          : "ok",
    value: `ref:${pools.reference.slots} · off:${pools.official.slots} · ide:${pools.ide.slots} · emg:${pools.emergency.slots} slots`,
    detail:
      judgeSlots === 0
        ? "No online official/reference judging workers! Connect workers before kickoff."
        : pools.reference.slots === 0
          ? "No dedicated reference worker online for CPU-calibrated TLE tie-breaking."
          : pools.ide.slots === 0
            ? "No dedicated ide-pool worker online (official workers will absorb custom runs)."
            : "Judging & IDE pools separated and ready.",
  });

  // 7. IDE Global Hourly Run Cap vs. Roster Size
  const [scaling, teamCountRows] = await Promise.all([
    getIcpcScalingSettings(),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
  ]);
  const enrolledTeams = Number(teamCountRows[0]?.cnt ?? 0);
  const recommendedRunsPerHour = recommendedIdeGlobalRunsPerHour(enrolledTeams);
  checks.push({
    id: "ide-run-cap",
    label: "IDE Hourly Run Cap",
    status: scaling.ideGlobalRunsPerHour < recommendedRunsPerHour ? "warn" : "ok",
    value: `${scaling.ideGlobalRunsPerHour.toLocaleString()}/hr (${enrolledTeams} teams)`,
    detail:
      scaling.ideGlobalRunsPerHour < recommendedRunsPerHour
        ? `Recommended >= ${recommendedRunsPerHour.toLocaleString()}/hr for ${enrolledTeams} teams (raise in Scaling Settings or select Large preset).`
        : "Sufficient IDE custom-run headroom for enrolled team count.",
  });

  // 8. Unified ContestReadinessSnapshot (#832)
  const verRow = (Array.isArray(dbVerRows) ? dbVerRows[0] : null) as { ver?: string } | null;
  const detectedDb = detectDbEngine({
    versionString: verRow?.ver ?? null,
    databaseUrl: process.env.DATABASE_URL,
    pgliteDataDir: process.env.PGLITE_DATA_DIR,
  });
  const prepareEnabled = process.env.DATABASE_PREPARE !== "false" && process.env.NODE_ENV === "production";
  const nowMs = Date.now();
  const recentJudgeErrorCount = recentVerdictRows.filter((r) => r.verdict === "JUDGE_ERROR").length;
  const loadtestTeamCount = Number(loadtestTeamRows[0]?.cnt ?? 0);

  const readinessChecks: ReadinessCheckItem[] = [
    ...evaluateDbReadiness(
      {
        engine: detectedDb.engine,
        versionLabel: detectedDb.label,
        prepareEnabled,
        dbPoolMax,
      },
      enrolledTeams,
    ),
    ...evaluateVpsReadiness({
      enrolledTeams,
      ulimitNofile,
      somaxconn,
      scalingPreset: detectScalingPreset(scaling),
      ideGlobalRunsPerHour: scaling.ideGlobalRunsPerHour,
      recommendedIdeRunsPerHour: recommendedRunsPerHour,
    }),
    ...evaluateNetworkReadiness({
      peers: peerRows.map((p) => {
        const ageSec = p.lastSeenAt ? Math.max(0, Math.round((nowMs - p.lastSeenAt.getTime()) / 1000)) : null;
        const peerStatus: "online" | "lagging" | "offline" =
          p.status !== "active" || ageSec === null || ageSec > 90
            ? "offline"
            : ageSec > 20
              ? "lagging"
              : "online";
        return {
          nodeId: p.nodeId,
          label: p.name || p.nodeId,
          status: peerStatus,
          lagSec: ageSec,
        };
      }),
    }),
    ...evaluateWorkerReadiness({
      enrolledTeams,
      recentJudgeErrorCount,
      recentTotalVerdicts: recentVerdictRows.length,
      workers: onlineWorkerRows.map((w) => ({
        id: w.id,
        name: w.name,
        pool: w.pool,
        slots: w.slots,
        online: true,
        isolationMode: w.isolationMode,
      })),
    }),
  ];

  if (loadtestTeamCount > 0) {
    readinessChecks.push({
      id: "roster-loadtest-leftover",
      pillar: "ide",
      label: "Leftover Loadtest Teams",
      status: "warn",
      value: `${loadtestTeamCount} loadtest-team* found`,
      detail: `Found ${loadtestTeamCount} synthetic loadtest team(s) still in this contest roster.`,
      remediation: "Delete synthetic loadtest-team* rows before opening the official contest.",
    });
  }

  const readiness = buildContestReadinessSnapshot({
    dbEngine: detectedDb.engine,
    dbEngineLabel: detectedDb.label,
    checks: readinessChecks,
  });

  // Surface any hard DB/network/worker blockers into the legacy `checks` list too
  for (const blocker of readiness.blockers) {
    if (!checks.some((c) => c.id === blocker.id)) {
      checks.push({
        id: blocker.id,
        label: blocker.label,
        status: blocker.status === "blocked" ? "fail" : blocker.status,
        value: blocker.value,
        detail: blocker.remediation ? `${blocker.detail} ${blocker.remediation}` : blocker.detail,
      });
    }
  }

  return {
    checkedAtIso: new Date().toISOString(),
    campusPublicIp,
    campusLanUrl,
    ulimitNofile,
    somaxconn,
    heapUsedMb,
    heapTotalMb,
    rssMb,
    dbPoolMax,
    singleNodeMode,
    pdfTotalBytes,
    pdfCount,
    problemCount: problems.length,
    casReadyCount: casInfo.casReadyCount,
    casMissingLetters: casInfo.casMissingLetters,
    customCheckerCount: casInfo.customCheckerCount,
    modelSolutionCount: casInfo.modelSolutionCount,
    pools,
    checks,
    readiness,
  };
}

/**
 * 1-click Pre-Warm Contest Now (#730):
 * - Pre-loads all problem PDFs & structured text statements into RAM caches.
 * - Pre-builds & caches the single merged Problemset PDF on disk + RAM.
 * - Pre-warms public + staff scoreboard caches.
 * - Signals worker & cas-proxy fleet prewarm.
 * - Runs non-blocking Postgres ANALYZE on hot ICPC tables.
 */
export async function runContestPrewarmAll(
  contest: IcpcContestRow,
): Promise<ContestPrewarmReport> {
  const started = Date.now();
  const [problems, effective] = await Promise.all([
    getIcpcContestProblemsCached(contest.id),
    getEffectiveContestState(contest),
  ]);

  // 1. Warm individual PDFs/JSON first (populates statementPdfCache so booklet build reuses warm RAM buffers
  //    without duplicate disk reads or double heap allocation), alongside CAS inspection, scoreboards, workers & ANALYZE.
  const [pdfSizes, jsonHits, casInfo, scoreboardOk, prewarmStatus, analyzeOk] =
    await Promise.all([
      Promise.all(
        problems.map(async (p) => {
          if (!p.statementPath) return 0;
          const buf = await readProblemStatementPdf(contest.id, p.id, p.statementVersion).catch(() => null);
          return buf ? buf.byteLength : 0;
        }),
      ),
      Promise.all(
        problems.map(async (p) => {
          const st = await readProblemStatement(contest.id, p.id, p.statementVersion).catch(() => null);
          return st ? 1 : 0;
        }),
      ),
      inspectContestCasAndCheckers(contest.id, problems),
      Promise.all([
        computeCachedContestScoreboard(contest, effective, {
          publicOnly: true,
          actorTeamId: null,
          scope: "official",
        }),
        computeCachedContestScoreboard(contest, effective, {
          publicOnly: false,
          actorTeamId: null,
          scope: "all",
        }),
      ])
        .then(() => true)
        .catch(() => false),
      triggerContestPrewarm(contest.id)
        .then(() => getContestPrewarmStatus(contest.id))
        .catch(() => null),
      db
        .execute(
          sql`ANALYZE icpc_submissions, icpc_judgements, judge_jobs, icpc_teams, icpc_balloons, icpc_clarifications`,
        )
        .then(() => true)
        .catch(() => false),
    ]);

  // 2. Build/cache merged Problemset PDF booklet reusing the now-warm statementPdfCache entries.
  const booklet = await getOrBuildContestProblemsetPdf(contest, problems).catch(() => null);

  let pdfsWarmed = 0;
  let pdfTotalBytes = 0;
  for (const sz of pdfSizes) {
    if (sz > 0) {
      pdfsWarmed += 1;
      pdfTotalBytes += sz;
    }
  }
  const jsonWarmed = jsonHits.reduce<number>((sum, n) => sum + n, 0);

  return {
    warmedAtIso: new Date().toISOString(),
    durationMs: Date.now() - started,
    problemCount: problems.length,
    pdfsWarmed,
    pdfTotalBytes,
    jsonWarmed,
    bookletBytes: booklet?.bytes.byteLength ?? 0,
    scoreboardWarmed: scoreboardOk,
    casReadyCount: casInfo.casReadyCount,
    casMissingLetters: casInfo.casMissingLetters,
    customCheckerCount: casInfo.customCheckerCount,
    modelSolutionCount: casInfo.modelSolutionCount,
    onlineWorkers: prewarmStatus?.onlineWorkers ?? 0,
    warmWorkers: prewarmStatus?.warmWorkers ?? 0,
    analyzeOk,
  };
}
