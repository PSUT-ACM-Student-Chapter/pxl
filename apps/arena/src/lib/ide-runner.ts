import "server-only";
import { count, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db, publicRuns } from "@/db";
import { type Language, LANGUAGE_IDS, LANGUAGES, LIMITS, type RunOutput, type RunResult, sameOutput } from "./ide";
import { getPistonConcurrencyGate, RunnerQueueError } from "./ide-runner-queue";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { isNativeIdeWorkerPoolLiveEnabled } from "./runtime-settings";

// Runs PXL IDE code on the horizontally scalable native `pxl-worker` fleet by default
// (CAS compile cache + ioi/isolate sandbox + Hierarchical Token Bucket backpressure),
// falling back automatically to a self-hosted Piston container (`IDE_RUNNER_URL`) when
// zero native workers are online or when `IDE_NATIVE_WORKER_POOL=0` (or the /admin toggle) is set for rollback.
//
// Admins can inspect live fleet status (and prepare the optional Piston fallback) from /admin → IDE.

const BUDGET_MS = 45_000;
const MULTI_INPUT_CONCURRENCY = 2;
const PISTON_STATUS_TTL_MS = 15_000;

export type RunnerInfo = { readyAt: string; versions: string };
export type PistonProbeState = "ready" | "not_prepared" | "unreachable" | "unconfigured";
export type IdeRunnerFleetStatus = {
  nativePoolEnabled: boolean;
  nativeWorkersOnline: number;
  pistonConfigured: boolean;
  pistonState: PistonProbeState;
  piston: RunnerInfo | null;
  activeBackend: "native_workers" | "piston_fallback" | "unconfigured";
};
type PistonRuntime = { language: string; version: string; aliases?: string[] };
type PistonPackage = { language: string; language_version: string; installed: boolean };
type PistonStage = { stdout?: string; stderr?: string; output?: string; code?: number | null; signal?: string | null; status?: string | null; wall_time?: number };
type PistonExecuteResult = { compile?: PistonStage; run?: PistonStage; message?: string };

const pistonProbeCache = getGlobalTtlCache<{ state: PistonProbeState; info: RunnerInfo | null }>(
  "ide:piston-probe",
  4,
);

const PISTON_LANG: Record<Language, string> = {
  cpp: "c++",
  java: "java",
  python: "python",
};

// Piston package names to install when preparing a fresh container.
const REQUIRED_PACKAGES = ["gcc", "java", "python"] as const;

// Per-run memory limits: JVM reserves more virtual address space than C++/Python,
// so cap Java at 1 GB (matching PISTON_RUN_MEMORY_LIMIT) instead of leaving it unbounded.
const RUN_MEMORY_BYTES: Record<Language, number> = {
  cpp: 256 * 1024 * 1024,
  java: 1024 * 1024 * 1024,
  python: 256 * 1024 * 1024,
};

function runnerUrl(): string | null {
  const url = process.env.IDE_RUNNER_URL?.trim();
  return url ? url.replace(/\/+$/, "") : null;
}

async function fetchRuntimes(base: string, timeoutMs = 5_000): Promise<PistonRuntime[]> {
  const res = await fetch(`${base}/api/v2/runtimes`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Piston /runtimes returned ${res.status}`);
  return (await res.json()) as PistonRuntime[];
}

function summarizeRuntimes(runtimes: PistonRuntime[]): string | null {
  const find = (name: string) => runtimes.find((r) => r.language === name || r.aliases?.includes(name));
  const cpp = find("c++");
  const java = find("java");
  const python = find("python");
  if (!cpp || !java || !python) return null;
  return [`g++ ${cpp.version}`, `java ${java.version}`, `python ${python.version}`].join("\n");
}

async function probePistonStatus(base: string, timeoutMs = 2_500): Promise<{ state: PistonProbeState; info: RunnerInfo | null }> {
  try {
    const versions = summarizeRuntimes(await fetchRuntimes(base, timeoutMs));
    if (!versions) return { state: "not_prepared", info: null };
    return { state: "ready", info: { readyAt: new Date().toISOString(), versions } };
  } catch {
    return { state: "unreachable", info: null };
  }
}

/** Live check against Piston so /admin → IDE never reports stale status if packages were reset. */
export async function runnerStatus(): Promise<RunnerInfo | null> {
  const base = runnerUrl();
  if (!base) return null;
  const probe = await probePistonStatus(base, 5_000);
  return probe.info;
}

/** Unified status for the primary native `pxl-worker` IDE pool and optional Piston fallback. */
export async function ideRunnerFleetStatus(): Promise<IdeRunnerFleetStatus> {
  const nativePoolEnabled = await isNativeIdeWorkerPoolLiveEnabled();
  const base = runnerUrl();
  const pistonConfigured = Boolean(base);
  const [nativeWorkersOnline, pistonProbe] = await Promise.all([
    nativePoolEnabled
      ? import("./icpc-worker-scheduler")
          .then((m) => m.countOnlineIdeWorkers(null))
          .catch(() => 0)
      : Promise.resolve(0),
    base
      ? pistonProbeCache.getOrLoad(base, PISTON_STATUS_TTL_MS, () => probePistonStatus(base, 2_500))
      : Promise.resolve<{ state: PistonProbeState; info: RunnerInfo | null }>({ state: "unconfigured", info: null }),
  ]);

  const activeBackend: IdeRunnerFleetStatus["activeBackend"] =
    nativePoolEnabled && nativeWorkersOnline > 0
      ? "native_workers"
      : pistonProbe.info
        ? "piston_fallback"
        : "unconfigured";

  return {
    nativePoolEnabled,
    nativeWorkersOnline,
    pistonConfigured,
    pistonState: pistonProbe.state,
    piston: pistonProbe.info,
    activeBackend,
  };
}

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number(n) || 0);
  const pb = b.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** One-time setup (admin): ensure gcc (C++), Java and Python 3 packages are installed in Piston. */
export async function prepareRunner(): Promise<RunnerInfo> {
  const base = runnerUrl();
  if (!base) throw new Error("IDE_RUNNER_URL is not set.");

  const pkgRes = await fetch(`${base}/api/v2/packages`, { signal: AbortSignal.timeout(15_000) });
  if (!pkgRes.ok) throw new Error(`Piston /packages returned ${pkgRes.status}`);
  const packages = (await pkgRes.json()) as PistonPackage[];

  for (const name of REQUIRED_PACKAGES) {
    const matching = packages
      .filter((p) => p.language === name && (name !== "python" || p.language_version.startsWith("3.")))
      .sort((a, b) => compareSemver(b.language_version, a.language_version));
    if (matching.some((p) => p.installed)) continue;
    const candidate = matching[0];
    if (!candidate) throw new Error(`Piston package "${name}" not found in registry.`);
    const install = await fetch(`${base}/api/v2/packages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: candidate.language, version: candidate.language_version }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!install.ok) {
      const body = (await install.text()).slice(0, 300);
      throw new Error(`Installing ${name} ${candidate.language_version} failed (${install.status}): ${body}`);
    }
  }

  const versions = summarizeRuntimes(await fetchRuntimes(base));
  if (!versions) throw new Error("Compilers installed, but Piston did not report c++, java, and python runtimes.");
  const info: RunnerInfo = { readyAt: new Date().toISOString(), versions };
  pistonProbeCache.set(base, { state: "ready", info }, PISTON_STATUS_TTL_MS);
  return info;
}

type SingleInputOutcome =
  | { kind: "ok"; compile: string; run: RunOutput & { expected?: string } }
  | { kind: "compile-error"; compile: string; exitCode: number }
  | { kind: "error"; message: string };

async function executeOne(base: string, language: Language, code: string, t: { input: string; expected?: string }): Promise<SingleInputOutcome> {
  let reqStart = Date.now();
  let data: PistonExecuteResult;
  try {
    const outcome = await getPistonConcurrencyGate().run(async (): Promise<{ ok: true; data: PistonExecuteResult } | { ok: false; message: string }> => {
      reqStart = Date.now();
      const res = await fetch(`${base}/api/v2/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: PISTON_LANG[language],
          version: "*",
          files: [{ name: LANGUAGES[language].file, content: code }],
          stdin: t.input,
          compile_timeout: LIMITS.compileSeconds * 1000,
          run_timeout: LIMITS.runSeconds * 1000,
          compile_memory_limit: 512 * 1024 * 1024,
          run_memory_limit: RUN_MEMORY_BYTES[language],
        }),
        signal: AbortSignal.timeout((LIMITS.compileSeconds + LIMITS.runSeconds + 10) * 1000),
      });
      if (!res.ok) {
        const text = (await res.text()).slice(0, 300);
        console.error("[ide] piston error", res.status, text);
        return { ok: false, message: "The code runner is temporarily busy or unavailable. Try again in a bit." };
      }
      return { ok: true, data: (await res.json()) as PistonExecuteResult };
    });
    if (!outcome.ok) return { kind: "error", message: outcome.message };
    data = outcome.data;
  } catch (e) {
    if (e instanceof RunnerQueueError) {
      return { kind: "error", message: e.message };
    }
    console.error("[ide] runner unreachable", (e as Error).message);
    return { kind: "error", message: "The code runner is temporarily unreachable. Try again in a bit." };
  }

  let compile = "";
  if (data.compile) {
    compile = (data.compile.output ?? `${data.compile.stdout ?? ""}${data.compile.stderr ?? ""}`).slice(0, 20000);
    if (data.compile.code !== 0 || data.compile.signal) {
      return { kind: "compile-error", compile: compile || "Compilation failed.", exitCode: data.compile.code ?? 1 };
    }
  }

  const run = data.run;
  if (!run) return { kind: "error", message: data.message ?? "The code runner returned an empty response." };

  const rawOut = run.stdout ?? "";
  const stdout = rawOut.slice(0, LIMITS.outputChars);
  const stderr = (run.stderr ?? "").slice(0, 8000);
  const wallMs = Math.round(run.wall_time ?? Date.now() - reqStart);
  // Distinguish timeouts from fast OOM SIGKILLs so memory errors aren't misreported as TLE.
  const timedOut = run.status === "TO" || run.code === 124 || (run.signal === "SIGKILL" && wallMs >= LIMITS.runSeconds * 1000 - 150);
  const exitCode = timedOut ? 124 : (run.code ?? (run.signal ? 1 : 0));
  const ms = timedOut ? LIMITS.runSeconds * 1000 : wallMs;

  let verdict: RunOutput["verdict"] = timedOut ? "time-limit" : exitCode !== 0 ? "runtime-error" : "ok";
  if (verdict === "ok" && t.expected !== undefined) verdict = sameOutput(stdout, t.expected) ? "accepted" : "wrong-answer";
  return { kind: "ok", compile, run: { stdout, stderr, exitCode, ms, verdict, truncated: rawOut.length > LIMITS.outputChars, expected: t.expected } };
}

/**
 * Compile and run `code` on each input, using the native `pxl-worker` fleet by default
 * and falling back to Piston (`IDE_RUNNER_URL`) when 0 native workers are online or
 * `IDE_NATIVE_WORKER_POOL=0` is set.
 */
export async function runCode(
  language: Language,
  code: string,
  inputs: { input: string; expected?: string }[],
  opts?: {
    maxInputConcurrency?: number;
    tier?: "contest_ide" | "public_ide";
    actorKey?: string;
    contestId?: string | null;
    teamId?: string | null;
  },
): Promise<RunResult> {
  const started = Date.now();
  const base = runnerUrl();
  const nativeEnabled = await isNativeIdeWorkerPoolLiveEnabled();

  // Primary native worker fleet execution (default): shares the horizontally scalable
  // pxl-worker pool with P2/P3 Token Bucket backpressure, falling back seamlessly to Piston
  // when zero native workers are online or IDE_NATIVE_WORKER_POOL=0 is explicitly set.
  if (nativeEnabled) {
    const { hasOnlineIdeWorkers, runIdeCodeOnNativeWorkers } = await import("./icpc-worker-scheduler");
    const hasWorkers = await hasOnlineIdeWorkers(opts?.contestId ?? null).catch((err) => {
      console.warn("[ide] native worker availability check failed, falling back:", (err as Error).message);
      return false;
    });
    if (hasWorkers) {
      return runIdeCodeOnNativeWorkers({
        language,
        code,
        inputs,
        tier: opts?.tier ?? "public_ide",
        actorKey: opts?.actorKey ?? "public:default",
        contestId: opts?.contestId ?? null,
        teamId: opts?.teamId ?? null,
      });
    }
  }

  if (!base) {
    return {
      ok: false,
      error: nativeEnabled
        ? "The IDE runner isn't ready yet (0 native workers online and IDE_RUNNER_URL is unset)."
        : "The IDE runner isn't configured (native IDE worker pool is paused and IDE_RUNNER_URL is unset).",
    };
  }

  if (opts?.actorKey) {
    const { consumeIdeRateLimit } = await import("./icpc-worker-scheduler");
    const gate = consumeIdeRateLimit({
      actorKey: opts.actorKey,
      tier: opts.tier ?? "public_ide",
    });
    if (!gate.allowed) {
      return {
        ok: false,
        error: gate.reason ?? "Runner is temporarily busy. Please try again in a few seconds.",
      };
    }
  }

  const first = await executeOne(base, language, code, inputs[0]);
  if (first.kind === "error") return { ok: false, error: first.message };
  if (first.kind === "compile-error") {
    return { ok: true, compile: first.compile, runs: [{ stdout: "", stderr: "", exitCode: first.exitCode, ms: 0, verdict: "compile-error", truncated: false }] };
  }

  const runs: (RunOutput & { expected?: string })[] = new Array(inputs.length);
  runs[0] = first.run;
  let fatalError: string | null = null;
  let nextIndex = 1;

  async function worker(runnerBase: string) {
    while (nextIndex < inputs.length && !fatalError) {
      const i = nextIndex++;
      const t = inputs[i];
      if (Date.now() - started > BUDGET_MS) {
        runs[i] = { stdout: "", stderr: "Not run: this run used up its time. Run fewer inputs at once.", exitCode: 124, ms: 0, verdict: "time-limit", truncated: false, expected: t.expected };
        continue;
      }
      const outcome = await executeOne(runnerBase, language, code, t);
      if (outcome.kind === "error") {
        fatalError = outcome.message;
        return;
      }
      if (outcome.kind === "compile-error") {
        runs[i] = { stdout: "", stderr: outcome.compile, exitCode: outcome.exitCode, ms: 0, verdict: "compile-error", truncated: false, expected: t.expected };
        continue;
      }
      runs[i] = outcome.run;
    }
  }

  const inputConcurrency = Math.max(1, Math.min(MULTI_INPUT_CONCURRENCY, opts?.maxInputConcurrency ?? MULTI_INPUT_CONCURRENCY));
  if (inputs.length > 1) {
    const workers = Array.from({ length: Math.min(inputConcurrency, inputs.length - 1) }, () => worker(base));
    await Promise.all(workers);
  }
  if (fatalError) return { ok: false, error: fatalError };

  return { ok: true, compile: first.compile, runs };
}

// ---------------------------------------------------------------------------
// Local development only: run on this machine instead of Piston, to try the
// editor without a running container (IDE_LOCAL_RUNNER=1, never in production).
// ---------------------------------------------------------------------------

const COMPILE_LOCAL: Record<Language, string | null> = {
  cpp: "g++ -std=gnu++20 -O2 -pipe -Wall -Wextra -Wshadow -o main main.cpp",
  java: "javac -encoding UTF-8 Main.java",
  python: null,
};
const RUN_LOCAL: Record<Language, string> = {
  cpp: "./main",
  java: "java -Xss64m -Xmx256m -XX:+UseSerialGC Main",
  python: "python3 main.py",
};

const localRunner = process.env.NODE_ENV !== "production" && process.env.IDE_LOCAL_RUNNER === "1";

async function runLocally(language: Language, code: string, inputs: { input: string; expected?: string }[]): Promise<RunResult> {
  const { execFile } = await import("node:child_process");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "pxl-ide-"));
  const sh = (cmd: string, stdin = "") =>
    new Promise<{ code: number; out: string; err: string; ms: number }>((resolve) => {
      const start = Date.now();
      const p = execFile("bash", ["-c", cmd], { cwd: dir, timeout: LIMITS.runSeconds * 1000, maxBuffer: 4_000_000 }, (e, out, err) =>
        resolve({ code: e ? (e.killed ? 124 : typeof e.code === "number" ? e.code : 1) : 0, out: String(out), err: String(err), ms: Date.now() - start }),
      );
      p.stdin?.end(stdin);
    });
  try {
    await writeFile(path.join(dir, LANGUAGES[language].file), code);
    let compile = "";
    if (COMPILE_LOCAL[language]) {
      const c = await sh(`${COMPILE_LOCAL[language]} 2>&1`);
      compile = c.out;
      if (c.code !== 0) return { ok: true, compile: compile || "Compilation failed.", runs: [{ stdout: "", stderr: "", exitCode: 1, ms: 0, verdict: "compile-error", truncated: false }] };
    }
    const runs = [];
    for (const t of inputs) {
      const r = await sh(RUN_LOCAL[language], t.input);
      let verdict: RunOutput["verdict"] = r.code === 124 ? "time-limit" : r.code !== 0 ? "runtime-error" : "ok";
      if (verdict === "ok" && t.expected !== undefined) verdict = sameOutput(r.out, t.expected) ? "accepted" : "wrong-answer";
      runs.push({ stdout: r.out.slice(0, LIMITS.outputChars), stderr: r.err.slice(0, 8000), exitCode: r.code, ms: r.ms, verdict, truncated: r.out.length > LIMITS.outputChars, expected: t.expected });
    }
    return { ok: true, compile, runs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// For the run endpoint (/api/ide/public-run) and /admin → IDE stats
// ---------------------------------------------------------------------------

/** What a run endpoint takes: { language, code, inputs: [{ input, expected? }] }, at most `maxInputs` inputs. */
export const runBody = (maxInputs: number) =>
  z.object({
    language: z.enum(LANGUAGE_IDS),
    code: z.string().min(1).max(LIMITS.codeChars),
    inputs: z
      .array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars).optional() }))
      .min(1)
      .max(maxInputs),
    problemKey: z.string().max(64).optional(),
    problemSource: z.string().max(32).optional(),
  });

/**
 * Run the code (on this machine with IDE_LOCAL_RUNNER=1), timed. `ok` when it
 * compiled and every input ran cleanly; both are kept with the run's row.
 */
export async function timedRun(
  language: Language,
  code: string,
  inputs: { input: string; expected?: string }[],
  opts?: {
    maxInputConcurrency?: number;
    tier?: "contest_ide" | "public_ide";
    actorKey?: string;
    contestId?: string | null;
    teamId?: string | null;
  },
) {
  const started = Date.now();
  const result = localRunner ? await runLocally(language, code, inputs) : await runCode(language, code, inputs, opts);
  const ok = result.ok && result.runs.every((r) => r.verdict === "ok" || r.verdict === "accepted");
  return { result, ok, ms: Date.now() - started };
}

/** Public IDE (ide.psutacm.com) runs in the last day and 30 days, by language (admin stats). */
export async function ideUsage() {
  const dayIso = new Date(Date.now() - 86400_000).toISOString();
  const month = new Date(Date.now() - 30 * 86400_000);
  const [[totals], langs] = await Promise.all([
    // Visitors are a daily hash, so "visitors" is per day.
    db
      .select({
        todayN: sql<number>`count(*) filter (where ${publicRuns.at} >= ${dayIso}::timestamptz)::int`,
        todayVisitors: sql<number>`count(distinct ${publicRuns.visitor}) filter (where ${publicRuns.at} >= ${dayIso}::timestamptz)::int`,
        monthN: count(),
        monthMs: sql<number>`coalesce(sum(${publicRuns.ms}), 0)::int`,
      })
      .from(publicRuns)
      .where(gte(publicRuns.at, month)),
    db.select({ language: publicRuns.language, n: count() }).from(publicRuns).where(gte(publicRuns.at, month)).groupBy(publicRuns.language),
  ]);
  return {
    today: { n: totals.todayN, visitors: totals.todayVisitors },
    last30: { n: totals.monthN, ms: totals.monthMs },
    langs,
  };
}
