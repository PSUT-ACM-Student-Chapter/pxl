import "server-only";
import { Sandbox } from "@vercel/sandbox";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { type Language, LANGUAGES, LIMITS, type RunOutput, type RunResult, sameOutput } from "./ide";
import { getKv, setKv } from "./kv";

// Runs PXL IDE code in a Vercel Sandbox (an isolated Firecracker microVM).
//
// One persistent sandbox, "pxl-ide-runner", has the compilers installed once
// (prepareRunner, from /admin). It saves its disk when it stops and wakes up
// on the next run, so it only costs while people are actually running code.
// Each run gets a throwaway Linux user, a private home directory, no network
// (deny-all), CPU/memory/output limits and timeouts; the user and its
// processes are deleted afterwards.

const NAME = "pxl-ide-runner";
const READY_KEY = "ide:runner";
const IDLE_MS = 3 * 60_000; // keep the VM awake 3 min after the last run (resuming from snapshot is fast)
// No new input starts after this long, so a run (the last input takes at most 5 s) ends inside the routes' 60 s
// maxDuration: a function cut off there never reaches the cleanup in `finally`.
const BUDGET_MS = 45_000;
const MAX_CONCURRENT_RUNS = 5;

type RunnerInfo = { readyAt: string; versions: string };

let cachedRunner: { at: number; info: RunnerInfo } | null = null;
let activeRuns = 0;

export async function runnerStatus(): Promise<RunnerInfo | null> {
  if (cachedRunner && Date.now() - cachedRunner.at < 60_000) return cachedRunner.info;
  const raw = await getKv(READY_KEY);
  if (!raw) {
    cachedRunner = null;
    return null;
  }
  const info = JSON.parse(raw) as RunnerInfo;
  cachedRunner = { at: Date.now(), info };
  return info;
}

/** One-time setup (admin): create the runner and install g++, Java and Python. Takes a minute or two. */
export async function prepareRunner(): Promise<RunnerInfo> {
  const sandbox = await Sandbox.getOrCreate({
    name: NAME,
    persistent: true,
    resources: { vcpus: 1 },
    timeout: IDLE_MS,
    keepLastSnapshots: { count: 1, expiration: 0 },
    snapshotExpiration: 0,
    // Network only while installing; locked down right after.
    networkPolicy: "allow-all",
  });
  await sandbox.update({ networkPolicy: "allow-all" });
  const install = await sandbox.runCommand({
    cmd: "bash",
    args: ["-c", "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq g++ openjdk-21-jdk-headless python3 coreutils procps"],
    sudo: true,
  });
  if (install.exitCode !== 0) throw new Error(`Installing compilers failed: ${(await install.stderr()).slice(-500)}`);
  await sandbox.update({ networkPolicy: "deny-all" });
  const v = await sandbox.runCommand("bash", ["-c", "g++ --version | head -1; javac -version 2>&1; python3 --version"]);
  const info = { readyAt: new Date().toISOString(), versions: (await v.stdout()).trim() };
  await setKv(READY_KEY, JSON.stringify(info));
  cachedRunner = { at: Date.now(), info };
  return info;
}

async function runner() {
  const sandbox = await Sandbox.get({ name: NAME, resume: true });
  // Stay awake a while for the next run (a session can't pass the plan's maximum).
  await sandbox.extendTimeout(IDLE_MS).catch(() => {});
  return sandbox;
}

const COMPILE: Record<Language, string | null> = {
  cpp: "g++ -std=gnu++20 -O2 -pipe -Wall -Wextra -Wshadow -o main main.cpp",
  java: "javac -encoding UTF-8 Main.java",
  python: null,
};
const RUN: Record<Language, string> = {
  cpp: "./main",
  java: "java -Xss64m -Xmx256m -XX:+UseSerialGC Main",
  python: "python3 main.py",
};
// Per-process limits inside the job: CPU seconds, processes, file size (KB), and memory (KB; not for the JVM, which reserves a lot).
const ULIMIT: Record<Language, string> = {
  cpp: "ulimit -t 10 -u 64 -f 32768 -v 1048576",
  java: "ulimit -t 10 -u 256 -f 32768",
  python: "ulimit -t 10 -u 64 -f 32768 -v 1048576",
};

const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/**
 * Compile `code` once, then run it on each input. With `expected`, each run is
 * also compared to its expected output (accepted / wrong answer).
 */
export async function runCode(language: Language, code: string, inputs: { input: string; expected?: string }[]): Promise<RunResult> {
  if (activeRuns >= MAX_CONCURRENT_RUNS) {
    return { ok: false, error: "The code runner is busy right now. Try again in a few seconds." };
  }
  activeRuns++;
  try {
    const started = Date.now();
    if (!(await runnerStatus())) return { ok: false, error: "The IDE runner isn't set up yet. An admin can prepare it in /admin → IDE." };
    let sandbox: Sandbox;
    try {
      sandbox = await runner();
    } catch (e) {
      cachedRunner = null;
      console.error("[ide] runner unavailable", (e as Error).message);
      return { ok: false, error: "The code runner is busy or out of this month's free runs. Try again in a bit." };
    }

    const user = `j${randomBytes(5).toString("hex")}`;
    const tok = randomBytes(6).toString("hex");
    const BUILT_MARK = `@@PXL-BUILT-${tok}@@`;
    const CASE_MARK = `@@PXL-CASE-${tok}@@`;
    const ERR_MARK = `@@PXL-ERR-${tok}@@`;
    const job = await sandbox.createUser(user);
    const home = job.homeDir;
    try {
      // Written into the job user's private home (and owned by it).
      await job.writeFiles([
        { path: LANGUAGES[language].file, content: Buffer.from(code) },
        ...inputs.map((t, n) => ({ path: `in${n}.txt`, content: Buffer.from(t.input) })),
      ]);

      let compileLog = "";
      const compile = COMPILE[language];
      if (compile) {
        const artifact = language === "java" ? "Main.class" : "main";
        const c = await job.runCommand({
          cmd: "bash",
          args: [
            "-c",
            `cd ${home} && timeout -k 1s ${LIMITS.compileSeconds}s ${compile} > compile.log 2>&1; RC=$?; head -c 20000 compile.log; printf '%s' ${q(BUILT_MARK)}; if [ "$RC" -eq 0 ] && [ -e ${artifact} ]; then echo yes; else echo no; fi`,
          ],
        });
        const out = await c.stdout();
        const idx = out.lastIndexOf(BUILT_MARK);
        compileLog = idx >= 0 ? out.slice(0, idx) : out;
        const built = idx >= 0 ? out.slice(idx + BUILT_MARK.length).trim() : "no";
        if (built !== "yes") {
          return {
            ok: true,
            compile: compileLog || "Compilation failed.",
            runs: [{ stdout: "", stderr: "", exitCode: 1, ms: 0, verdict: "compile-error", truncated: false }],
          };
        }
      }

      // Run all test inputs in one RPC round-trip, enforcing ULIMIT inside a per-test subshell.
      const remainingBudgetMs = Math.max(0, BUDGET_MS - (Date.now() - started));
      const script = [
        `cd ${home}`,
        `START_NS=$(date +%s%N)`,
        `BUDGET_MS=${remainingBudgetMs}`,
        `for n in $(seq 0 ${inputs.length - 1}); do`,
        `  printf '%s' ${q(CASE_MARK)}`,
        `  ELAPSED_MS=$(( ($(date +%s%N) - START_NS) / 1000000 ))`,
        `  if [ "$ELAPSED_MS" -gt "$BUDGET_MS" ]; then`,
        `    echo "BUDGET"`,
        `    continue`,
        `  fi`,
        `  S=$(date +%s%N)`,
        `  ( ${ULIMIT[language]}; exec timeout -k 1s ${LIMITS.runSeconds}s ${RUN[language]} < "in$n.txt" > "out$n.txt" 2> "err$n.txt" )`,
        `  C=$?`,
        `  E=$(date +%s%N)`,
        `  echo "$C $(( (E - S) / 1000000 )) $(stat -c %s "out$n.txt")"`,
        `  head -c ${LIMITS.outputChars} "out$n.txt"`,
        `  printf '%s' ${q(ERR_MARK)}`,
        `  head -c 8000 "err$n.txt"`,
        `done`,
      ].join("\n");

      const r = await job.runCommand({ cmd: "bash", args: ["-c", script] });
      const rawAll = await r.stdout();
      const chunks = rawAll.split(CASE_MARK).slice(1);

      const runs: (RunOutput & { expected?: string })[] = inputs.map((t, n) => {
        const chunk = chunks[n];
        if (!chunk || chunk.startsWith("BUDGET")) {
          return { stdout: "", stderr: "Not run: this run used up its time. Run fewer inputs at once.", exitCode: 124, ms: 0, verdict: "time-limit", truncated: false, expected: t.expected };
        }
        const nl = chunk.indexOf("\n");
        const [codeStr, msStr, sizeStr] = (nl >= 0 ? chunk.slice(0, nl) : chunk).trim().split(" ");
        const body = nl >= 0 ? chunk.slice(nl + 1) : "";
        const errIdx = body.lastIndexOf(ERR_MARK);
        const stdout = errIdx >= 0 ? body.slice(0, errIdx) : body;
        const stderr = errIdx >= 0 ? body.slice(errIdx + ERR_MARK.length) : "";
        const exitCode = /^\d+$/.test(codeStr ?? "") ? Number(codeStr) : 1;
        const ms = Number(msStr) || 0;
        let verdict: RunOutput["verdict"] = exitCode === 124 ? "time-limit" : exitCode !== 0 ? "runtime-error" : "ok";
        if (verdict === "ok" && t.expected !== undefined) verdict = sameOutput(stdout, t.expected) ? "accepted" : "wrong-answer";
        return { stdout, stderr, exitCode, ms: exitCode === 124 ? LIMITS.runSeconds * 1000 : ms, verdict, truncated: Number(sizeStr) > LIMITS.outputChars, expected: t.expected };
      });
      return { ok: true, compile: compileLog, runs };
    } finally {
      // Remove the job's user, files (its home and anything it left in the shared temp folders) and any process it left behind.
      await sandbox.runCommand({ cmd: "bash", args: ["-c", `pkill -KILL -u ${user}; find /tmp /var/tmp /dev/shm -user ${user} -delete 2>/dev/null; userdel -r ${user} 2>/dev/null; true`], sudo: true }).catch(() => {});
    }
  } finally {
    activeRuns--;
  }
}

// ---------------------------------------------------------------------------
// Local development only: run on this machine instead of a sandbox, to try the
// editor without Vercel credentials (IDE_LOCAL_RUNNER=1, never in production).
// ---------------------------------------------------------------------------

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
    if (COMPILE[language]) {
      const c = await sh(`${COMPILE[language]} 2>&1`);
      compile = c.out;
      if (c.code !== 0) return { ok: true, compile: compile || "Compilation failed.", runs: [{ stdout: "", stderr: "", exitCode: 1, ms: 0, verdict: "compile-error", truncated: false }] };
    }
    const runs = [];
    for (const t of inputs) {
      const r = await sh(RUN[language], t.input);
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
// For the run endpoints (/api/ide/run for members, /api/ide/public-run)
// ---------------------------------------------------------------------------

/** What a run endpoint takes: { language, code, inputs: [{ input, expected? }] }, at most `maxInputs` inputs. */
export const runBody = (maxInputs: number) =>
  z.object({
    language: z.enum(["cpp", "java", "python"]),
    code: z.string().min(1).max(LIMITS.codeChars),
    inputs: z
      .array(z.object({ input: z.string().max(LIMITS.inputChars), expected: z.string().max(LIMITS.inputChars).optional() }))
      .min(1)
      .max(maxInputs),
  });

/**
 * Run the code (on this machine with IDE_LOCAL_RUNNER=1), timed. `ok` when it
 * compiled and every input ran cleanly; both are kept with the run's row.
 */
export async function timedRun(language: Language, code: string, inputs: { input: string; expected?: string }[]) {
  const started = Date.now();
  const result = localRunner ? await runLocally(language, code, inputs) : await runCode(language, code, inputs);
  const ok = result.ok && result.runs.every((r) => r.verdict === "ok" || r.verdict === "accepted");
  return { result, ok, ms: Date.now() - started };
}
