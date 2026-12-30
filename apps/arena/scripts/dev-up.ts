/**
 * 1-Command Local Development Bootstrap for PXL Arena (`npm run dev:up`).
 *
 * 1. Auto-creates a safe local `.env.local` if missing (random 32-byte APP_SECRET,
 *    local PGlite DATABASE_URL, DEV_LOGIN=1, ADMIN_EMAILS=admin@seed.local, IDE_LOCAL_RUNNER=1).
 * 2. Refuses to run against any non-local DATABASE_URL, PGHOST/PGHOSTADDR, APP_ENV=preview,
 *    or NODE_ENV=production.
 * 3. Reuses an already-listening local PGlite/Postgres or starts PGlite automatically.
 * 4. Runs `db:migrate`, runs `db:seed` on first boot (or `--seed`), and launches `next dev`.
 * 5. Handles Ctrl+C (SIGINT/SIGTERM) cleanly so PGlite flushes before exit.
 *
 * Flags:
 *   --seed      Force running `npm run db:seed` even if already seeded
 *   --no-seed   Skip first-boot seeding
 *   (any other flags, e.g. `-p 3005`, are forwarded directly to `next dev`)
 */
import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  assertSafeLocalDevEnv,
  buildLocalEnvFileContent,
  DEFAULT_DEV_ADMIN_EMAIL,
  parseDevUpArgs,
  parseDotEnv,
  shouldRunSeed,
} from "../src/lib/dev-up-core";

const CWD = process.cwd();

function resolveNodeScript(relPath: string): string {
  const full = path.join(CWD, "node_modules", relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing ${relPath} under node_modules. Run \`npm ci\` inside apps/arena first.`);
  }
  return full;
}

function isPortListening(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function waitForPort(
  host: string,
  port: number,
  child: ChildProcess,
  timeoutMs = 25_000,
): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let done = false;
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (done) return;
      done = true;
      reject(
        new Error(
          `pglite-server exited early (code=${code ?? "null"}, signal=${signal ?? "null"}) before listening on ${host}:${port}.`,
        ),
      );
    };
    child.once("exit", onExit);

    const tick = async () => {
      if (done) return;
      if (await isPortListening(host, port)) {
        done = true;
        child.off("exit", onExit);
        resolve();
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        done = true;
        child.off("exit", onExit);
        reject(new Error(`Timed out waiting for local PGlite on ${host}:${port}.`));
        return;
      }
      setTimeout(() => void tick(), 200);
    };
    void tick();
  });
}

function runNodeStep(
  scriptPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  label: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [scriptPath, ...args], {
      cwd: CWD,
      env,
      stdio: "inherit",
      shell: false,
    });
    proc.once("error", reject);
    proc.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `${label} failed (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
          ),
        );
      }
    });
  });
}

function stopChild(child: ChildProcess | null, timeoutMs = 5_000): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let finished = false;
    let timer: NodeJS.Timeout | undefined;
    const done = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    child.once("exit", done);
    try {
      child.kill("SIGTERM");
    } catch {
      done();
      return;
    }
    timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already exited
      }
      done();
    }, timeoutMs);
  });
}

async function main() {
  const cli = parseDevUpArgs(process.argv.slice(2));

  // Fail fast before writing anything if shell already points at prod/preview/non-local DB.
  assertSafeLocalDevEnv(process.env);

  const envPath = path.join(CWD, ".env.local");
  if (!fs.existsSync(envPath)) {
    const secret = crypto.randomBytes(32).toString("base64url");
    try {
      fs.writeFileSync(envPath, buildLocalEnvFileContent(secret), {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
      });
      console.log("[dev:up] Created safe local .env.local (random APP_SECRET + local PGlite :5434).");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }

  // Next.js loads `.env` -> `.env.development` -> `.env.local` -> `.env.development.local` -> `process.env`.
  const fileEnv: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const name of [".env", ".env.development", ".env.local", ".env.development.local"]) {
    const filePath = path.join(CWD, name);
    if (fs.existsSync(filePath)) {
      Object.assign(fileEnv, parseDotEnv(fs.readFileSync(filePath, "utf8")));
    }
  }
  const mergedEnv: NodeJS.ProcessEnv = {
    ...fileEnv,
    ...process.env,
  };

  const dbTarget = assertSafeLocalDevEnv(mergedEnv);
  mergedEnv.DATABASE_URL = dbTarget.url;

  if (!mergedEnv.APP_SECRET || mergedEnv.APP_SECRET.trim().length < 32) {
    throw new Error(
      [
        "APP_SECRET in .env.local must be at least 32 characters.",
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"',
      ].join("\n"),
    );
  }

  let ownedPglite: ChildProcess | null = null;
  let nextProc: ChildProcess | null = null;
  let shuttingDown = false;

  const cleanup = async (exitCode: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    await stopChild(nextProc);
    if (ownedPglite) {
      console.log("[dev:up] Stopping local PGlite cleanly...");
      await stopChild(ownedPglite);
    }
    process.exit(exitCode);
  };

  process.once("SIGINT", () => {
    console.log("\n[dev:up] Shutting down...");
    void cleanup(0);
  });
  process.once("SIGTERM", () => {
    void cleanup(0);
  });

  try {
    const alreadyRunning = await isPortListening(dbTarget.bindHost, dbTarget.port);
    if (alreadyRunning) {
      console.log(
        `[dev:up] Reusing running local Postgres/PGlite on ${dbTarget.bindHost}:${dbTarget.port}.`,
      );
    } else {
      const pgliteScript = resolveNodeScript("@electric-sql/pglite-socket/dist/scripts/server.js");
      console.log(
        `[dev:up] Starting local PGlite (${dbTarget.pgliteDir}) on ${dbTarget.bindHost}:${dbTarget.port}...`,
      );
      ownedPglite = spawn(
        process.execPath,
        [
          pgliteScript,
          `--db=${dbTarget.pgliteDir}`,
          `--host=${dbTarget.bindHost}`,
          `--port=${dbTarget.port}`,
          "--max-connections=10",
        ],
        {
          cwd: CWD,
          env: mergedEnv,
          stdio: ["ignore", "ignore", "pipe"],
          shell: false,
        },
      );
      ownedPglite.stderr?.on("data", (chunk: Buffer) => {
        const line = chunk.toString("utf8").trim();
        if (line) console.error(`[pglite] ${line}`);
      });
      await waitForPort(dbTarget.bindHost, dbTarget.port, ownedPglite);
      ownedPglite.once("exit", (code, signal) => {
        if (shuttingDown) return;
        console.error(
          `[dev:up] Managed local PGlite exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
        );
        void cleanup(1);
      });
      console.log(`[dev:up] Local PGlite is ready on ${dbTarget.bindHost}:${dbTarget.port}.`);
    }

    const drizzleScript = resolveNodeScript("drizzle-kit/bin.cjs");
    console.log("[dev:up] Running database migrations (db:migrate)...");
    await runNodeStep(drizzleScript, ["migrate"], mergedEnv, "db:migrate");

    const pgliteDirPath = path.join(CWD, dbTarget.pgliteDir);
    const seedMarkerPath = path.join(pgliteDirPath, ".dev-up-seeded");
    const markerExists = fs.existsSync(seedMarkerPath);

    if (shouldRunSeed({ markerExists, forceSeed: cli.forceSeed, skipSeed: cli.skipSeed })) {
      const tsxScript = resolveNodeScript("tsx/dist/cli.mjs");
      console.log("[dev:up] Seeding local demo data (db:seed)...");
      await runNodeStep(tsxScript, ["scripts/seed.ts"], mergedEnv, "db:seed");
      if (fs.existsSync(pgliteDirPath)) {
        fs.writeFileSync(seedMarkerPath, `${new Date().toISOString()}\n`, "utf8");
      }
    } else if (!cli.skipSeed) {
      console.log("[dev:up] Local DB already seeded (pass `--seed` to re-run db:seed).");
    }

    const nextScript = resolveNodeScript("next/dist/bin/next");
    const adminEmail =
      (mergedEnv.ADMIN_EMAILS || DEFAULT_DEV_ADMIN_EMAIL).split(",")[0]?.trim() ||
      DEFAULT_DEV_ADMIN_EMAIL;
    console.log("");
    console.log("  PXL Arena local dev is starting:");
    console.log(`    App:       http://localhost:${cli.port}`);
    console.log(`    Dev login: http://localhost:${cli.port}/login  (sign in as ${adminEmail})`);
    console.log(
      `    Database:  ${dbTarget.bindHost}:${dbTarget.port} (${ownedPglite ? "managed PGlite" : "reused"})`,
    );
    console.log("    Press Ctrl+C to stop cleanly.");
    console.log("");

    nextProc = spawn(process.execPath, [nextScript, "dev", ...cli.nextArgs], {
      cwd: CWD,
      env: mergedEnv,
      stdio: "inherit",
      shell: false,
    });

    nextProc.once("error", (err) => {
      console.error("[dev:up] Failed to start next dev:", err.message);
      void cleanup(1);
    });
    nextProc.once("exit", (code) => {
      void cleanup(code ?? 0);
    });
  } catch (err) {
    console.error(`[dev:up] Error: ${err instanceof Error ? err.message : String(err)}`);
    await cleanup(1);
  }
}

main().catch((err) => {
  console.error(`[dev:up] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
