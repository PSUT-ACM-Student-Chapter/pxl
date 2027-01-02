import fs from "node:fs/promises";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, icpcProblems, icpcProblemSolutions, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission, icpcStorageRoot } from "@/lib/icpc";
import {
  type CanaryStep,
  type CanaryStepStatus,
  evaluateContestSafeguards,
  evaluateDomjudgeLanguages,
  evaluateIntegrationSubmission,
  evaluateRosterReadiness,
} from "@/lib/icpc-canary";
import {
  DomjudgeApiError,
  getDomjudgeClient,
  latestJudgementsBySubmission,
  resolveOrCreateJuryTeamId,
} from "@/lib/icpc-client";
import { evaluateDiskHealth, listRealJudgehosts } from "@/lib/icpc-health";
import { countPendingSubmissions } from "@/lib/icpc-ops-alerts";
import { isSameOriginPost } from "@/lib/icpc-persist";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";
import { listContestWorkers, runIdeCodeOnNativeWorkers } from "@/lib/icpc-worker-scheduler";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export type { CanaryStep, CanaryStepStatus };
export type CanaryMode = "quick" | "integration";

const INTEGRATION_POLL_INTERVAL_MS = 750;
const INTEGRATION_POLL_TIMEOUT_MS = 18_000;
const PISTON_EXEC_TIMEOUT_MS = 10_000;
const IN_FLIGHT_TTL_MS = 65_000;

const CANARY_CPP_PROBE = `#include <iostream>
int main() {
  std::cout << "PXL_CANARY_OK\\n";
  return 0;
}
`;

const CANARY_PYTHON_PROBE = `print("PXL_CANARY_OK")\n`;

const CANARY_JAVA_PROBE = `public class Main {
  public static void main(String[] args) {
    System.out.println("PXL_CANARY_OK");
  }
}
`;

const DOMJUDGE_LANG_CANDIDATES: Record<"cpp" | "java" | "python", readonly string[]> = {
  cpp: ["cpp", "c++", "g++"],
  java: ["java"],
  python: ["python3", "py3", "python"],
};

const MODEL_LANG_EXT: Record<"cpp" | "java" | "python", string> = {
  cpp: "cpp",
  java: "java",
  python: "py",
};

const globalForCanary = globalThis as typeof globalThis & {
  __pxlCanaryInFlight?: Map<string, number>;
};
function canaryInFlightMap(): Map<string, number> {
  if (!globalForCanary.__pxlCanaryInFlight) {
    globalForCanary.__pxlCanaryInFlight = new Map();
  }
  return globalForCanary.__pxlCanaryInFlight;
}

function truncateError(msg: string, max = 240): string {
  const clean = msg.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

async function timed<T>(
  fn: () => Promise<T>,
): Promise<{ value?: T; error?: string; rawError?: unknown; ms: number }> {
  const start = Date.now();
  try {
    const value = await fn();
    return { value, ms: Date.now() - start };
  } catch (err) {
    return {
      error: truncateError(err instanceof Error ? err.message : "Unknown error"),
      rawError: err,
      ms: Date.now() - start,
    };
  }
}

async function executePistonProbe(
  baseUrl: string,
  pistonLang: "c++" | "python",
  filename: string,
  code: string,
  expected: string,
): Promise<{ ok: boolean; detail: string; ms: number }> {
  const start = Date.now();
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/v2/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: pistonLang,
        version: "*",
        files: [{ name: filename, content: code }],
        stdin: "",
        compile_timeout: 8_000,
        run_timeout: 3_000,
        compile_memory_limit: 512 * 1024 * 1024,
        run_memory_limit: 256 * 1024 * 1024,
      }),
      signal: AbortSignal.timeout(PISTON_EXEC_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, detail: `HTTP ${res.status}`, ms: Date.now() - start };
    }
    const data = (await res.json()) as {
      compile?: { code?: number | null; signal?: string | null; stderr?: string; output?: string };
      run?: { code?: number | null; signal?: string | null; stdout?: string; wall_time?: number };
      message?: string;
    };
    if (data.compile && (data.compile.code !== 0 || data.compile.signal)) {
      return { ok: false, detail: "compile-error", ms: Date.now() - start };
    }
    if (!data.run) {
      return {
        ok: false,
        detail: truncateError(data.message ?? "empty response", 120),
        ms: Date.now() - start,
      };
    }
    const wallMs = Math.round(data.run.wall_time ?? Date.now() - start);
    if (data.run.code !== 0 || data.run.signal) {
      return { ok: false, detail: `runtime-error (${data.run.signal ?? data.run.code})`, ms: wallMs };
    }
    const out = (data.run.stdout ?? "").trim();
    if (out !== expected) {
      return { ok: false, detail: `wrong-output (${truncateError(out || "<empty>", 60)})`, ms: wallMs };
    }
    return { ok: true, detail: "accepted", ms: wallMs };
  } catch (err) {
    return {
      ok: false,
      detail: truncateError(err instanceof Error ? err.message : "timeout", 120),
      ms: Date.now() - start,
    };
  }
}

function resolveDomjudgeLangId(
  lang: "cpp" | "java" | "python",
  enabledLangIds: readonly string[],
): string | null {
  const candidates = DOMJUDGE_LANG_CANDIDATES[lang];
  if (enabledLangIds.length === 0) return candidates[0];
  const lowerMap = new Map(enabledLangIds.map((id) => [id.toLowerCase(), id]));
  for (const c of candidates) {
    const matched = lowerMap.get(c);
    if (matched) return matched;
  }
  return null;
}

function probeFilename(language: "cpp" | "java" | "python", sourceCode: string): string {
  if (language === "java") {
    const m = sourceCode.match(/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (m?.[1]) return `${m[1]}.java`;
    return "Main.java";
  }
  return `canary_probe.${MODEL_LANG_EXT[language]}`;
}

/**
 * POST /api/icpc/[slug]/health/canary
 * Contest-day readiness & end-to-end integration test for admins (`icpc.manage`).
 * Body (optional): `{ mode?: "quick" | "integration" }` (default `"quick"`).
 *
 * - `"quick"`: fast non-mutating check of DB/roster, disk, DOMjudge API & languages, judgehosts,
 *   contest sync/scoreboard/queue, Piston runtimes, and contest-day safeguards.
 * - `"integration"`: runs all quick checks PLUS a live Piston compile+execute test (C++ & Python)
 *   AND a real DOMjudge submission → judgehost → verdict probe using the hidden `PXL Jury Verification`
 *   team (never visible on public scoreboards, never triggers balloons, excluded from `/judge`).
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!isSameOriginPost(request)) {
    return Response.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }

  const user = await currentUser();
  if (!user) return Response.json({ ok: false, error: "Unauthorized." }, { status: 401 });

  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return Response.json({ ok: false, error: "Contest not found." }, { status: 404 });

  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return Response.json({ ok: false, error: "Permission denied." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { mode?: unknown } | null;
  const mode: CanaryMode = body?.mode === "integration" ? "integration" : "quick";

  const inFlight = canaryInFlightMap();
  const runStartedAt = Date.now();
  if (mode === "integration") {
    // Prune stale entries in case a previous invocation was hard-killed by the runtime.
    for (const [cid, started] of inFlight) {
      if (runStartedAt - started > IN_FLIGHT_TTL_MS) inFlight.delete(cid);
    }
    const existingStart = inFlight.get(contest.id);
    if (existingStart !== undefined && runStartedAt - existingStart <= IN_FLIGHT_TTL_MS) {
      return Response.json(
        {
          ok: false,
          error: "An integration test is already running for this contest — wait a few seconds.",
        },
        { status: 429 },
      );
    }
    inFlight.set(contest.id, runStartedAt);
  }

  try {
    const steps: CanaryStep[] = [];
    const storageRoot = icpcStorageRoot();
    const isPureNative = contest.judgeBackend === "native";
    const djContestId = effectiveDomjudgeContestId(contest);
    const dj = isPureNative ? null : getDomjudgeClient();
    const pistonUrl = process.env.IDE_RUNNER_URL?.trim() || process.env.PISTON_URL?.trim();

    const [
      dbCheck,
      diskCheck,
      djPingCheck,
      djHostsCheck,
      nativeWorkersCheck,
      pistonRuntimesCheck,
      deployPauseState,
    ] = await Promise.all([
      timed(async () => {
        const [problemRows, teamRows] = await Promise.all([
          db
            .select({
              id: icpcProblems.id,
              letter: icpcProblems.letter,
              domjudgeProblemId: icpcProblems.domjudgeProblemId,
              manifestSha256: icpcProblems.manifestSha256,
              judgeSpecHash: icpcProblems.judgeSpecHash,
              statementPath: icpcProblems.statementPath,
              samples: icpcProblems.samples,
            })
            .from(icpcProblems)
            .where(eq(icpcProblems.contestId, contest.id))
            .orderBy(asc(icpcProblems.letter)),
          db
            .select({
              domjudgeTeamId: icpcTeams.domjudgeTeamId,
              lab: icpcTeams.lab,
              seat: icpcTeams.seat,
            })
            .from(icpcTeams)
            .where(eq(icpcTeams.contestId, contest.id)),
        ]);
        const linkedProblems = problemRows.filter((p) => Boolean(p.domjudgeProblemId?.trim()));
        const casReadyProblems = problemRows.filter(
          (p) => Boolean(p.manifestSha256 && p.judgeSpecHash),
        ).length;
        const problemsWithStatement = problemRows.filter(
          (p) => Boolean(p.statementPath) || (Array.isArray(p.samples) && p.samples.length > 0),
        ).length;
        const contestantDjTeamIds = new Set<string>();
        let teamsLinked = 0;
        let teamsSeated = 0;
        for (const t of teamRows) {
          const djId = t.domjudgeTeamId?.trim();
          if (djId) {
            teamsLinked++;
            contestantDjTeamIds.add(djId);
          }
          if (t.lab?.trim() && t.seat?.trim()) teamsSeated++;
        }
        return {
          problemsTotal: problemRows.length,
          problemsLinked: linkedProblems.length,
          casReadyProblems,
          problemsWithStatement,
          linkedProblems,
          teamsTotal: teamRows.length,
          teamsLinked,
          teamsSeated,
          contestantDjTeamIds,
        };
      }),
      timed(async () => {
        await fs.mkdir(storageRoot, { recursive: true });
        await fs.access(storageRoot, fs.constants.W_OK);
        const st = await fs.statfs(storageRoot).catch(() => null);
        if (!st) return evaluateDiskHealth(null, null);
        const bsize = Number(st.bsize);
        return evaluateDiskHealth(Number(st.bavail) * bsize, Number(st.blocks) * bsize);
      }),
      dj
        ? timed(() => dj.ping(3_000))
        : Promise.resolve({ value: undefined, error: isPureNative ? "Skipped (Native PXL)" : "Not configured", ms: 0 }),
      dj
        ? timed(() => dj.getJudgehosts(3_000))
        : Promise.resolve({ value: undefined, error: isPureNative ? "Skipped (Native PXL)" : "Not configured", ms: 0 }),
      isPureNative
        ? timed(() => listContestWorkers(contest.id))
        : Promise.resolve(null),
      pistonUrl
        ? timed(async () => {
            const res = await fetch(`${pistonUrl.replace(/\/+$/, "")}/api/v2/runtimes`, {
              signal: AbortSignal.timeout(3_000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const raw = (await res.json()) as unknown;
            const list = Array.isArray(raw) ? raw : [];
            const hasLang = (name: string) =>
              list.some((r) => {
                if (!r || typeof r !== "object") return false;
                const rec = r as { language?: unknown; aliases?: unknown };
                return (
                  rec.language === name ||
                  (Array.isArray(rec.aliases) && rec.aliases.includes(name))
                );
              });
            const missing = (["c++", "java", "python"] as const).filter((lang) => !hasLang(lang));
            return { total: list.length, missing };
          })
        : Promise.resolve(null),
      getProdDeployPauseState().catch(() => null),
    ]);

    // 1. Postgres DB & Contest Roster
    if (dbCheck.value) {
      const rosterEval = evaluateRosterReadiness({
        ...dbCheck.value,
        requireDomjudgeSync: !isPureNative,
      });
      steps.push({
        id: "db",
        label: "Postgres DB & Contest Roster",
        status: rosterEval.status,
        latencyMs: dbCheck.ms,
        detail: rosterEval.detail,
      });
    } else {
      steps.push({
        id: "db",
        label: "Postgres DB & Contest Roster",
        status: "fail",
        latencyMs: dbCheck.ms,
        detail: `Database query failed: ${dbCheck.error ?? "unknown error"}`,
      });
    }

    // 2. Storage & Disk
    if (diskCheck.value) {
      const d = diskCheck.value;
      const status: CanaryStepStatus =
        d.status === "critical" ? "fail" : d.status === "low" ? "warn" : "pass";
      steps.push({
        id: "disk",
        label: "Storage & Disk Free Space",
        status,
        latencyMs: diskCheck.ms,
        detail:
          d.freeGb !== null
            ? `Storage writable · ${d.freeGb} GB free (${d.usedPct ?? "?"}% used).`
            : "Storage writable (disk stats unavailable).",
      });
    } else {
      steps.push({
        id: "disk",
        label: "Storage & Disk Free Space",
        status: "fail",
        latencyMs: diskCheck.ms,
        detail: `Storage unwritable: ${diskCheck.error ?? "unknown error"}`,
      });
    }

    // 3. Judge Engine (Native PXL workers + CAS readiness, or DOMjudge CLICS API)
    const djReachable = Boolean(dj && djPingCheck.value?.ok);
    if (isPureNative) {
      const fleet = nativeWorkersCheck?.value;
      const problemsTotal = dbCheck.value?.problemsTotal ?? 0;
      const casReady = dbCheck.value?.casReadyProblems ?? 0;
      const unindexed = Math.max(0, problemsTotal - casReady);
      if (!fleet) {
        steps.push({
          id: "domjudge",
          label: "Native PXL Judge Engine",
          status: "fail",
          latencyMs: nativeWorkersCheck?.ms ?? 0,
          detail: `Could not query Native PXL worker fleet: ${nativeWorkersCheck?.error ?? "unknown error"}`,
        });
      } else if (fleet.onlineCount === 0) {
        steps.push({
          id: "domjudge",
          label: "Native PXL Judge Engine",
          status: "fail",
          latencyMs: nativeWorkersCheck.ms,
          detail: `0/${fleet.workers.length} Native PXL workers online — connect a pxl-worker before launch.`,
        });
      } else if (unindexed > 0) {
        steps.push({
          id: "domjudge",
          label: "Native PXL Judge Engine",
          status: "warn",
          latencyMs: nativeWorkersCheck.ms,
          detail: `${fleet.onlineCount}/${fleet.workers.length} worker(s) online · ${unindexed} of ${problemsTotal} problem(s) not indexed into CAS yet (sync package cache in Infra & Judging).`,
        });
      } else {
        steps.push({
          id: "domjudge",
          label: "Native PXL Judge Engine",
          status: "pass",
          latencyMs: nativeWorkersCheck.ms,
          detail: `${fleet.onlineCount}/${fleet.workers.length} worker(s) online · ${casReady}/${problemsTotal} problem package(s) CAS-ready (DOMjudge optional).`,
        });
      }
    } else if (!dj) {
      steps.push({
        id: "domjudge",
        label: "DOMjudge CLICS API",
        status: "fail",
        latencyMs: 0,
        detail: "DOMJUDGE_API_URL / credentials are not configured.",
      });
    } else if (djPingCheck.value?.ok) {
      steps.push({
        id: "domjudge",
        label: "DOMjudge CLICS API",
        status: "pass",
        latencyMs: djPingCheck.ms,
        detail: `Reachable (DOMjudge ${djPingCheck.value.domjudgeVersion ?? "unknown version"}).`,
      });
    } else {
      steps.push({
        id: "domjudge",
        label: "DOMjudge CLICS API",
        status: "fail",
        latencyMs: djPingCheck.ms,
        detail: `Unreachable: ${djPingCheck.error ?? "ping failed"}`,
      });
    }

    // 4. Judgehosts
    let activeJudgehosts = 0;
    if (dj && djHostsCheck.value) {
      const hosts = listRealJudgehosts(djHostsCheck.value);
      activeJudgehosts = hosts.filter((h) => h.online).length;
      const offlineNames = hosts.filter((h) => !h.online).map((h) => h.hostname);
      steps.push({
        id: "judgehosts",
        label: "DOMjudge Judgehosts",
        status: activeJudgehosts === 0 ? "fail" : activeJudgehosts < hosts.length ? "warn" : "pass",
        latencyMs: djHostsCheck.ms,
        detail:
          hosts.length === 0
            ? "0 judgehosts registered in DOMjudge."
            : offlineNames.length > 0
              ? `${activeJudgehosts}/${hosts.length} online (offline: ${offlineNames.slice(0, 5).join(", ")}).`
              : `${activeJudgehosts}/${hosts.length} judgehost(s) online & polling.`,
      });
    } else if (dj) {
      steps.push({
        id: "judgehosts",
        label: "DOMjudge Judgehosts",
        status: "fail",
        latencyMs: djHostsCheck.ms,
        detail: `Could not query judgehosts: ${djHostsCheck.error ?? "unknown error"}`,
      });
    }

    // Phase 2 (parallel): DOMjudge Contest Sync + Languages + Scoreboard, Live Piston Execute
    const linkedProblems = dbCheck.value?.linkedProblems ?? [];
    const contestantDjTeamIds = dbCheck.value?.contestantDjTeamIds ?? new Set<string>();
    const canProbeContest = Boolean(!isPureNative && dj && djContestId && djReachable);
    const missingPistonLangs = new Set<string>(pistonRuntimesCheck?.value?.missing ?? []);

    const [contestSyncCheck, languagesCheck, pistonExecCheck] = await Promise.all([
      canProbeContest
        ? timed(async () => {
            const [djProblems, subs, judgs, sb] = await Promise.all([
              dj!.listProblems(djContestId!),
              dj!.listSubmissionsCached(djContestId!, 1_000),
              dj!.listJudgementsCached(djContestId!, 1_000),
              dj!.getScoreboard(djContestId!, { publicOnly: true }),
            ]);
            const latest = latestJudgementsBySubmission(judgs);
            const contestantSubs = subs.filter((s) => contestantDjTeamIds.has(s.team_id));
            const { pendingSubmissions, oldestPendingSec } = countPendingSubmissions(
              contestantSubs,
              latest,
              Date.now(),
            );
            return {
              djProblemCount: djProblems.length,
              scoreboardRows: Array.isArray(sb.rows) ? sb.rows.length : 0,
              pendingSubmissions,
              oldestPendingSec,
            };
          })
        : Promise.resolve(null),
      canProbeContest
        ? timed(() => dj!.listLanguages(djContestId!, 3_000))
        : Promise.resolve(null),
      mode === "integration" && pistonUrl && pistonRuntimesCheck?.value
        ? timed(async () => {
            const [cppRes, pyRes] = await Promise.all([
              missingPistonLangs.has("c++")
                ? Promise.resolve({ ok: false, detail: "runtime missing", ms: 0 })
                : executePistonProbe(pistonUrl, "c++", "main.cpp", CANARY_CPP_PROBE, "PXL_CANARY_OK"),
              missingPistonLangs.has("python")
                ? Promise.resolve({ ok: false, detail: "runtime missing", ms: 0 })
                : executePistonProbe(pistonUrl, "python", "main.py", CANARY_PYTHON_PROBE, "PXL_CANARY_OK"),
            ]);
            return {
              cppOk: cppRes.ok,
              cppDetail: cppRes.detail,
              cppMs: cppRes.ms,
              pyOk: pyRes.ok,
              pyDetail: pyRes.detail,
              pyMs: pyRes.ms,
            };
          })
        : Promise.resolve(null),
    ]);

    // 5a. Contest Sync, Scoreboard & Judge Queue
    if (contestSyncCheck) {
      if (contestSyncCheck.value) {
        const { djProblemCount, scoreboardRows, pendingSubmissions, oldestPendingSec } =
          contestSyncCheck.value;
        const arenaLinked = dbCheck.value?.problemsLinked ?? 0;
        const countMismatch = arenaLinked > 0 && djProblemCount !== arenaLinked;
        const status: CanaryStepStatus =
          djProblemCount === 0 || oldestPendingSec >= 60
            ? "fail"
            : pendingSubmissions >= 8 || oldestPendingSec >= 20 || countMismatch
              ? "warn"
              : "pass";
        steps.push({
          id: "contest_sync",
          label: "Contest Sync, Scoreboard & Queue",
          status,
          latencyMs: contestSyncCheck.ms,
          detail: `${djProblemCount} problem(s) in DOMjudge${countMismatch ? ` (Arena has ${arenaLinked} linked)` : ""} · scoreboard OK (${scoreboardRows} rows) · ${pendingSubmissions} pending${oldestPendingSec > 0 ? ` (oldest ${oldestPendingSec}s)` : ""}.`,
        });
      } else {
        steps.push({
          id: "contest_sync",
          label: "Contest Sync, Scoreboard & Queue",
          status: "fail",
          latencyMs: contestSyncCheck.ms,
          detail: `Contest sync / scoreboard probe failed: ${contestSyncCheck.error ?? "unknown error"}`,
        });
      }
    } else if (!isPureNative) {
      steps.push({
        id: "contest_sync",
        label: "Contest Sync, Scoreboard & Queue",
        status: "warn",
        latencyMs: 0,
        detail: djContestId
          ? "Skipped (DOMjudge unreachable)."
          : "Contest is not linked to a DOMjudge contest yet.",
      });
    }

    // 5b. DOMjudge Enabled Languages
    const enabledDjLangIds: string[] = [];
    if (languagesCheck) {
      if (languagesCheck.value) {
        for (const l of languagesCheck.value) {
          if (l.allow_submit !== false) enabledDjLangIds.push(l.id);
        }
        const langEval = evaluateDomjudgeLanguages(languagesCheck.value);
        steps.push({
          id: "dj_languages",
          label: "DOMjudge Languages",
          status: langEval.status,
          latencyMs: languagesCheck.ms,
          detail: langEval.detail,
        });
      } else {
        steps.push({
          id: "dj_languages",
          label: "DOMjudge Languages",
          status: "warn",
          latencyMs: languagesCheck.ms,
          detail: `Could not list DOMjudge languages: ${languagesCheck.error ?? "unknown error"}`,
        });
      }
    }

    // 6. Piston / IDE Runner (Runtimes + optional Live Compile & Execute)
    if (pistonRuntimesCheck) {
      if (mode === "integration" && pistonExecCheck) {
        if (pistonExecCheck.value) {
          const { cppOk, cppDetail, cppMs, pyOk, pyDetail, pyMs } = pistonExecCheck.value;
          const missingRuntimes = pistonRuntimesCheck.value?.missing ?? [];
          const status: CanaryStepStatus =
            !cppOk || !pyOk ? "fail" : missingRuntimes.length > 0 ? "warn" : "pass";
          steps.push({
            id: "piston",
            label: "PXL IDE Runner (Piston Live Execute)",
            status,
            latencyMs: pistonExecCheck.ms,
            detail:
              cppOk && pyOk
                ? `Live compile & run passed · C++ (${cppMs}ms) & Python (${pyMs}ms)${missingRuntimes.length > 0 ? ` · missing runtime: ${missingRuntimes.join(", ")}` : " · Java installed"}.`
                : `Live execution failed — C++: ${cppDetail}, Python: ${pyDetail}.`,
          });
        } else {
          steps.push({
            id: "piston",
            label: "PXL IDE Runner (Piston Live Execute)",
            status: "fail",
            latencyMs: pistonExecCheck.ms,
            detail: `Live Piston execution threw: ${pistonExecCheck.error ?? "unknown error"}`,
          });
        }
      } else {
        const pistonStatus: CanaryStepStatus =
          pistonRuntimesCheck.value === undefined
            ? "warn"
            : pistonRuntimesCheck.value.missing.length === 0
              ? "pass"
              : "warn";
        steps.push({
          id: "piston",
          label: "PXL IDE Runner (Piston)",
          status: pistonStatus,
          latencyMs: pistonRuntimesCheck.ms,
          detail:
            pistonRuntimesCheck.value === undefined
              ? `Unreachable: ${pistonRuntimesCheck.error ?? "timeout"}`
              : pistonRuntimesCheck.value.missing.length === 0
                ? `Reachable (${pistonRuntimesCheck.value.total} runtimes · C++, Java, Python ready).`
                : `Reachable (${pistonRuntimesCheck.value.total} runtimes) — missing: ${pistonRuntimesCheck.value.missing.join(", ")} (run Prepare Runner in /admin → System → IDE).`,
        });
      }
    } else {
      steps.push({
        id: "piston",
        label: "PXL IDE Runner (Piston)",
        status: "warn",
        latencyMs: 0,
        detail: "IDE_RUNNER_URL is not configured.",
      });
    }

    // 7. End-to-End Native Worker Canary (Integration Mode; pure Native contests)
    if (mode === "integration" && isPureNative) {
      if (!nativeWorkersCheck?.value || nativeWorkersCheck.value.onlineCount === 0) {
        steps.push({
          id: "e2e_native_canary",
          label: "End-to-End Native Worker Canary",
          status: "fail",
          latencyMs: 0,
          detail: "Skipped (0 online Native PXL workers available to execute canary).",
        });
      } else {
        const nativeProbeCode = `#include <iostream>
int main() {
  long long a, b;
  if (std::cin >> a >> b) std::cout << (a + b) << "\\n";
  return 0;
}
`;
        const nativeCanaryCheck = await timed(() =>
          runIdeCodeOnNativeWorkers({
            language: "cpp",
            code: nativeProbeCode,
            inputs: [{ input: "19 23\n", expected: "42\n" }],
            tier: "contest_ide",
            actorKey: `canary:${contest.id}`,
            contestId: contest.id,
            timeoutMs: 15_000,
          }),
        );
        if (nativeCanaryCheck.value?.ok) {
          const firstRun = nativeCanaryCheck.value.runs[0];
          const passed = firstRun?.verdict === "accepted" && firstRun.stdout.trim() === "42";
          steps.push({
            id: "e2e_native_canary",
            label: "End-to-End Native Worker Canary",
            status: passed ? "pass" : "fail",
            latencyMs: nativeCanaryCheck.ms,
            detail: passed
              ? `Compiled & executed C++ A+B probe on native worker (${firstRun.ms}ms, output 42 ✓).`
              : `Native worker returned unexpected result (${firstRun?.verdict ?? "no run"}: ${nativeCanaryCheck.value.compile || firstRun?.stderr || firstRun?.stdout || "empty"}).`,
          });
        } else {
          steps.push({
            id: "e2e_native_canary",
            label: "End-to-End Native Worker Canary",
            status: "fail",
            latencyMs: nativeCanaryCheck.ms,
            detail: nativeCanaryCheck.value?.error ?? nativeCanaryCheck.error ?? "Native worker canary failed.",
          });
        }
      }
    }

    // 7b. End-to-End DOMjudge Submission → Judgehost Verdict (Integration Mode; DOMjudge/Shadow only)
    if (mode === "integration" && !isPureNative) {
      if (!canProbeContest || activeJudgehosts === 0 || linkedProblems.length === 0) {
        steps.push({
          id: "e2e_submission",
          label: "End-to-End Judge Submission",
          status: !canProbeContest || activeJudgehosts === 0 ? "fail" : "warn",
          latencyMs: 0,
          detail: !canProbeContest
            ? "Skipped (DOMjudge unreachable or contest unlinked)."
            : activeJudgehosts === 0
              ? "Skipped (0 online judgehosts available to judge submission)."
              : "Skipped (no problems synced to DOMjudge yet).",
        });
      } else {
        const subCheck = await timed(async () => {
          const juryTeamId = await resolveOrCreateJuryTeamId(dj!, djContestId!);

          // Prefer a real saved AC model solution on a linked problem if available;
          // otherwise submit a harmless C++ probe to verify compile → judgehost → verdict.
          const linkedIds = linkedProblems.map((p) => p.id);
          const acSolutions = await db
            .select({
              problemId: icpcProblemSolutions.problemId,
              language: icpcProblemSolutions.language,
              sourceCode: icpcProblemSolutions.sourceCode,
            })
            .from(icpcProblemSolutions)
            .where(
              and(
                inArray(icpcProblemSolutions.problemId, linkedIds),
                eq(icpcProblemSolutions.expectedVerdict, "AC"),
              ),
            )
            .limit(10);

          const probById = new Map(linkedProblems.map((p) => [p.id, p]));
          const enabledAcSolutions = acSolutions.filter(
            (s) => resolveDomjudgeLangId(s.language, enabledDjLangIds) !== null,
          );
          const chosenSol =
            enabledAcSolutions.find((s) => s.language === "cpp") ??
            enabledAcSolutions.find((s) => s.language === "python") ??
            enabledAcSolutions[0] ??
            null;
          const targetProblem =
            (chosenSol ? probById.get(chosenSol.problemId) : undefined) ?? linkedProblems[0];

          let probeLang: "cpp" | "java" | "python";
          let probeCode: string;
          let djLangId: string | null;
          if (chosenSol) {
            probeLang = chosenSol.language;
            probeCode = chosenSol.sourceCode;
            djLangId = resolveDomjudgeLangId(probeLang, enabledDjLangIds);
          } else {
            const fallbackOrder: Array<{ lang: "cpp" | "python" | "java"; code: string }> = [
              { lang: "cpp", code: CANARY_CPP_PROBE },
              { lang: "python", code: CANARY_PYTHON_PROBE },
              { lang: "java", code: CANARY_JAVA_PROBE },
            ];
            const picked = fallbackOrder.find(
              (f) => resolveDomjudgeLangId(f.lang, enabledDjLangIds) !== null,
            );
            if (!picked) {
              throw new Error(
                "No supported language (C++, Python, Java) is enabled for submission in DOMjudge.",
              );
            }
            probeLang = picked.lang;
            probeCode = picked.code;
            djLangId = resolveDomjudgeLangId(probeLang, enabledDjLangIds);
          }

          const sub = await dj!.submitSolution(djContestId!, {
            problemId: targetProblem.domjudgeProblemId!,
            languageId: djLangId!,
            code: probeCode,
            filename: probeFilename(probeLang, probeCode),
            teamId: juryTeamId,
          });

          const deadline = Date.now() + INTEGRATION_POLL_TIMEOUT_MS;
          let verdict: string | null = null;
          let maxRunTimeMs: number | null = null;
          while (Date.now() < deadline && !request.signal.aborted) {
            await new Promise((r) => setTimeout(r, INTEGRATION_POLL_INTERVAL_MS));
            if (request.signal.aborted) break;
            try {
              const judgs = await dj!.listJudgementsForSubmission(djContestId!, sub.id, 3_000);
              const latest = latestJudgementsBySubmission(judgs).get(sub.id);
              if (latest && latest.verdict !== "PENDING") {
                verdict = latest.verdict;
                maxRunTimeMs = latest.maxRunTimeMs;
                break;
              }
            } catch {
              // Retry until deadline
            }
          }

          return {
            usedModelSolution: Boolean(chosenSol),
            probeLanguage: probeLang,
            problemLetter: targetProblem.letter,
            submissionId: sub.id,
            verdict,
            maxRunTimeMs,
          };
        });

        if (subCheck.value) {
          const evalSub = evaluateIntegrationSubmission(subCheck.value);
          steps.push({
            id: "e2e_submission",
            label: "End-to-End Judge Submission",
            status: evalSub.status,
            latencyMs: subCheck.ms,
            detail: evalSub.detail,
          });
        } else {
          const isPreStartReject =
            subCheck.rawError instanceof DomjudgeApiError &&
            subCheck.rawError.status === 400 &&
            contest.status !== "running";
          steps.push({
            id: "e2e_submission",
            label: "End-to-End Judge Submission",
            status: isPreStartReject ? "warn" : "fail",
            latencyMs: subCheck.ms,
            detail: isPreStartReject
              ? `Skipped: DOMjudge rejected pre-start/inactive submission (${subCheck.error ?? "HTTP 400"}). Activate or start the contest in DOMjudge to run live judgehost probes.`
              : `Submission probe failed: ${subCheck.error ?? "unknown error"}`,
          });
        }
      }
    }

    // 8. Contest-Day Safeguards
    const safeguards = evaluateContestSafeguards({
      contestStatus: contest.status,
      startsAtMs: contest.startsAt.getTime(),
      endsAtMs: contest.endsAt.getTime(),
      prodDeployPaused: Boolean(deployPauseState?.paused),
      ideOriginsConfigured: Boolean(process.env.PUBLIC_IDE_ORIGINS?.trim()),
    });
    steps.push({
      id: "safeguards",
      label: "Contest-Day Safeguards",
      status: safeguards.status,
      latencyMs: 0,
      detail: safeguards.detail,
    });

    const hasFail = steps.some((s) => s.status === "fail");
    const hasWarn = steps.some((s) => s.status === "warn");

    return Response.json(
      {
        ok: !hasFail,
        mode,
        overall: hasFail ? "fail" : hasWarn ? "warn" : "pass",
        checkedAt: new Date().toISOString(),
        steps,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    if (mode === "integration" && inFlight.get(contest.id) === runStartedAt) {
      inFlight.delete(contest.id);
    }
  }
}
