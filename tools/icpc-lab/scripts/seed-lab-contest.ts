#!/usr/bin/env tsx
/**
 * Seeds a realistic running Native ICPC Lab contest directly into a local or staging
 * PXL Arena PostgreSQL + CAS store and outputs `.lab-manifest.json` (mode 0600).
 *
 * SAFETY: Refuses to run against any production host (*.psutacm.com) or non-local DB
 * unless `--allow-staging-db` is explicitly passed.
 *
 * Usage (from repo root):
 *   NODE_PATH="$(pwd)/apps/arena/node_modules" DATABASE_URL="postgresql://..." \
 *     APP_SECRET="..." SESSION_SECRET="..." PXL_CAS_DIR="tools/icpc-lab/.lab-data/arena/cas" \
 *     ./apps/arena/node_modules/.bin/tsx --tsconfig apps/arena/tsconfig.json \
 *       tools/icpc-lab/scripts/seed-lab-contest.ts \
 *       --target http://127.0.0.1:3000 --teams 60 --out tools/icpc-lab/.lab-manifest.json
 */

import { randomBytes, scryptSync } from "node:crypto";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../../apps/arena/src/db/schema";
import { LocalCasStore } from "../../../apps/arena/src/lib/cas";
import { encrypt, hmac } from "../../../apps/arena/src/lib/crypto";
import { hashNodeToken } from "../../../apps/arena/src/lib/icpc-cluster-clock";
import { buildContestSnapshotRoot, ingestCdpZipToCas } from "../../../apps/arena/src/lib/icpc-merkle";
import { buildZip } from "../../../apps/arena/src/lib/icpc-package";

const {
  clusterNodes,
  icpcContests,
  icpcProblemRevisions,
  icpcProblems,
  icpcTeams,
  judgeWorkers,
} = schema;

function parseArgs(argv: string[]) {
  const args = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i]!;
    if (!cur.startsWith("--")) continue;
    const key = cur.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      flags.add(key);
    } else {
      args.set(key, next);
      i++;
    }
  }
  return { args, flags };
}

function assertSafeHost(rawUrl: string, label: string, allowRemoteDb = false) {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "psutacm.com" || host.endsWith(".psutacm.com")) {
    throw new Error(`SAFETY BLOCK: refusing to touch production domain "${host}" (${label})`);
  }
  if (!allowRemoteDb && (label === "DATABASE_URL" || label === "LAN_DATABASE_URL")) {
    const isLocal =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "postgres" ||
      host === "postgres-lan" ||
      host === "db";
    if (!isLocal) {
      throw new Error(
        `SAFETY BLOCK: ${label} host "${host}" is not local. Pass --allow-staging-db only if targeting a dedicated staging database.`,
      );
    }
  }
}

function mintTeamSessionTokenLocal(contestId: string, teamId: string): string {
  const payload = {
    contestId,
    teamId,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${b64}.${hmac(`icpc-team:${b64}`)}`;
}

async function mintWorkerTokenLocal(
  db: PostgresJsDatabase<typeof schema>,
  params: {
    contestId: string | null;
    name: string;
    pool: "reference" | "official" | "ide";
  },
) {
  const suffix = randomBytes(4).toString("hex");
  const slugPart = params.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20);
  const nodeId = `wrk-${slugPart}-${suffix}`;
  const token = `pxl_wrk_${randomBytes(24).toString("base64url")}`;
  const tokenHash = hashNodeToken(token);

  await db.transaction(async (tx) => {
    await tx.insert(clusterNodes).values({
      nodeId,
      name: params.name,
      role: "worker",
      tokenHash,
      scopedContestId: params.contestId,
      status: "active",
      createdBy: null,
    });
    await tx.insert(judgeWorkers).values({
      id: nodeId,
      nodeId,
      name: params.name,
      pool: params.pool,
      arch: "x86_64",
      isolationMode: "linux_isolate",
      cpuScaleMilli: 1000,
      slots: 1,
      activeSlots: 0,
      status: "offline",
      consecutiveFailures: 0,
      warmProblemsJson: [],
      lastSeenAt: new Date(0),
    });
  });

  return { nodeId, token };
}

function buildSumProblemZip(letter: string, title: string, caseCount: number, hasKillerCase: boolean): Uint8Array {
  const entries = new Map<string, Uint8Array>();
  entries.set("problem.yaml", Buffer.from(`name: "${letter} - ${title}"\n`, "utf8"));
  entries.set(
    "problem_statement/problem.pdf",
    Buffer.from(`%PDF-1.4\n% PXL ICPC Lab synthetic statement for Problem ${letter} (${title})\n`, "utf8"),
  );

  entries.set("data/sample/01.in", Buffer.from("3\n10 20 30\n", "utf8"));
  entries.set("data/sample/01.ans", Buffer.from("60\n", "utf8"));

  // Last testcase is a large killer case (n=8000) matching corpus.go's cpp-killer-case & cpp-gray-zone
  for (let i = 1; i <= caseCount; i++) {
    const pad = String(i).padStart(2, "0");
    const n = hasKillerCase && i === caseCount ? 8000 : 10 + i * 25;
    const nums: string[] = new Array(n);
    let sum = 0n;
    for (let k = 0; k < n; k++) {
      const val = BigInt(((i * 131 + k * 977) % 100_000) - 50_000);
      nums[k] = val.toString();
      sum += val;
    }
    entries.set(`data/secret/${pad}.in`, Buffer.from(`${n}\n${nums.join(" ")}\n`, "utf8"));
    entries.set(`data/secret/${pad}.ans`, Buffer.from(`${sum.toString()}\n`, "utf8"));
  }
  return buildZip(entries);
}

async function main() {
  const { args, flags } = parseArgs(process.argv.slice(2));
  const allowStagingDb = flags.has("allow-staging-db");

  const dbUrl = process.env.DATABASE_URL ?? "";
  if (!dbUrl) throw new Error("DATABASE_URL is required");
  assertSafeHost(dbUrl, "DATABASE_URL", allowStagingDb);

  if (!process.env.APP_SECRET || process.env.APP_SECRET.length < 32) {
    throw new Error("APP_SECRET (32+ chars) is required and must match the Arena container");
  }

  const targetUrl = (args.get("target") ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
  assertSafeHost(targetUrl, "target", true);

  const lanUrl = (args.get("lan") ?? "").replace(/\/+$/, "");
  if (lanUrl) assertSafeHost(lanUrl, "lan", true);

  const lanDbUrl = args.get("lan-db-url") ?? process.env.LAN_DATABASE_URL ?? "";
  if (lanDbUrl) assertSafeHost(lanDbUrl, "LAN_DATABASE_URL", allowStagingDb);
  const lanCasDir = args.get("lan-cas-dir") ?? "";

  const toxiproxyUrl = (args.get("toxiproxy") ?? "").replace(/\/+$/, "");
  if (toxiproxyUrl) assertSafeHost(toxiproxyUrl, "toxiproxy", true);
  const casProxyUrl = (args.get("cas-proxy") ?? "").replace(/\/+$/, "");
  if (casProxyUrl) assertSafeHost(casProxyUrl, "cas-proxy", true);
  const clusterSyncHealthUrl = (args.get("cluster-sync-health") ?? "").replace(/\/+$/, "");
  if (clusterSyncHealthUrl) assertSafeHost(clusterSyncHealthUrl, "cluster-sync-health", true);

  const outPath = args.get("out") ?? path.resolve(process.cwd(), "tools/icpc-lab/.lab-manifest.json");
  const slug = args.get("slug") ?? "icpc-lab-live";
  const teamCount = Math.max(2, Math.min(400, Number(args.get("teams") ?? "60") || 60));

  const primarySql = postgres(dbUrl, { max: 4, connect_timeout: 10 });
  const db = drizzle(primarySql, { schema });
  const lanSql = lanDbUrl ? postgres(lanDbUrl, { max: 4, connect_timeout: 10 }) : null;
  const lanDb = lanSql ? drizzle(lanSql, { schema }) : null;

  try {
    const now = Date.now();
    const startsAt = new Date(now - 10 * 60_000);
    const endsAt = new Date(now + 5 * 60 * 60_000);
    const projectorKey = `lab_proj_${randomBytes(12).toString("hex")}`;

    // Clean up any previous run with the same lab slug on primary (and LAN mirror if enabled)
    for (const targetDb of lanDb ? [db, lanDb] : [db]) {
      const existing = await targetDb
        .select({ id: icpcContests.id })
        .from(icpcContests)
        .where(eq(icpcContests.slug, slug))
        .limit(1);
      if (existing[0]) {
        await targetDb.delete(icpcContests).where(eq(icpcContests.id, existing[0].id));
      }
    }

    const shortCode = `LAB${randomBytes(2).toString("hex").toUpperCase()}`;
    const contestValues = {
      slug,
      shortCode,
      title: "PXL ICPC Lab — Load & Chaos Benchmark",
      description: "Automated real-load and chaos test contest seeded by tools/icpc-lab.",
      startsAt,
      endsAt,
      freezeMinutesBeforeEnd: 60,
      isFrozen: false,
      idePolicy: "open_ide" as const,
      judgingMode: "auto" as const,
      judgeBackend: "native" as const,
      submissionCooldownSec: 0,
      blockPostAcSubmissions: false,
      projectorKey,
      status: "running" as const,
    };

    const [contest] = await db.insert(icpcContests).values(contestValues).returning();
    if (!contest) throw new Error("Failed to insert lab contest");

    if (lanDb) {
      await lanDb.insert(icpcContests).values({ ...contestValues, id: contest.id });
    }

    const primaryCasDir = process.env.PXL_CAS_DIR || path.join(process.cwd(), ".pxl-cas");
    const cas = new LocalCasStore(primaryCasDir);
    const lanCas = lanCasDir ? new LocalCasStore(lanCasDir) : null;

    const problemSpecs = [
      { letter: "A", title: "Warmup Sum", color: "#2563EB", label: "Blue", tl: 2000, ml: 256, cases: 10, killer: true },
      { letter: "B", title: "Prefix Ledger", color: "#16A34A", label: "Green", tl: 2000, ml: 256, cases: 12, killer: true },
      { letter: "C", title: "Campus Router", color: "#EA580C", label: "Orange", tl: 1500, ml: 256, cases: 14, killer: true },
      { letter: "D", title: "Merkle Trees", color: "#9333EA", label: "Purple", tl: 2000, ml: 256, cases: 12, killer: true },
      { letter: "E", title: "Strict Timing", color: "#DC2626", label: "Red", tl: 1500, ml: 256, cases: 10, killer: true },
      { letter: "F", title: "Memory Bounds", color: "#0891B2", label: "Cyan", tl: 2000, ml: 128, cases: 10, killer: true },
      { letter: "G", title: "Heavy Input", color: "#CA8A04", label: "Gold", tl: 2500, ml: 256, cases: 16, killer: true },
      { letter: "H", title: "Final Boss", color: "#DB2777", label: "Pink", tl: 2000, ml: 256, cases: 14, killer: true },
    ];

    const seededProblems: Array<{
      id: string;
      letter: string;
      title: string;
      timeLimitMs: number;
      memoryLimitMb: number;
      caseCount: number;
    }> = [];
    const snapshotProblems: Array<{ letter: string; manifestSha256: string | null }> = [];

    for (const spec of problemSpecs) {
      const probValues = {
        contestId: contest.id,
        letter: spec.letter,
        title: spec.title,
        balloonColor: spec.color,
        balloonLabel: spec.label,
        timeLimitMs: spec.tl,
        memoryLimitMb: spec.ml,
        samples: [{ input: "3\n10 20 30\n", output: "60\n" }],
      };
      const [prob] = await db.insert(icpcProblems).values(probValues).returning();
      if (!prob) throw new Error(`Failed to insert problem ${spec.letter}`);
      if (lanDb) {
        await lanDb.insert(icpcProblems).values({ ...probValues, id: prob.id });
      }

      const zipBytes = buildSumProblemZip(spec.letter, spec.title, spec.cases, spec.killer);
      const ingested = await ingestCdpZipToCas(cas, zipBytes, {
        problemId: prob.id,
        revision: 1,
        timeLimitMs: spec.tl,
        memoryLimitMb: spec.ml,
      });
      if (lanCas) {
        await ingestCdpZipToCas(lanCas, zipBytes, {
          problemId: prob.id,
          revision: 1,
          timeLimitMs: spec.tl,
          memoryLimitMb: spec.ml,
        });
      }

      const revValues = {
        problemId: prob.id,
        contestId: contest.id,
        revision: 1,
        status: "published" as const,
        manifestJson: ingested.manifest as unknown as Record<string, unknown>,
        manifestSha256: ingested.manifestHash,
        judgeSpecHash: ingested.manifest.judgeSpecHash,
        testcaseCount: ingested.manifest.totalTestcases,
        publishedAt: new Date(),
      };
      const [revRow] = await db.insert(icpcProblemRevisions).values(revValues).returning({ id: icpcProblemRevisions.id });
      if (lanDb && revRow) {
        await lanDb.insert(icpcProblemRevisions).values({ ...revValues, id: revRow.id });
      }

      for (const targetDb of lanDb ? [db, lanDb] : [db]) {
        await targetDb
          .update(icpcProblems)
          .set({
            activeRevisionId: revRow?.id ?? null,
            manifestSha256: ingested.manifestHash,
            judgeSpecHash: ingested.manifest.judgeSpecHash,
          })
          .where(eq(icpcProblems.id, prob.id));
      }

      snapshotProblems.push({ letter: spec.letter, manifestSha256: ingested.manifestHash });
      seededProblems.push({
        id: prob.id,
        letter: spec.letter,
        title: spec.title,
        timeLimitMs: spec.tl,
        memoryLimitMb: spec.ml,
        caseCount: ingested.manifest.totalTestcases,
      });
    }

    const snapshot = await buildContestSnapshotRoot(cas, {
      contestId: contest.id,
      revision: 1,
      toolchainRoot: null,
      problems: snapshotProblems,
    });
    if (lanCas) {
      await buildContestSnapshotRoot(lanCas, {
        contestId: contest.id,
        revision: 1,
        toolchainRoot: null,
        problems: snapshotProblems,
      });
    }
    for (const targetDb of lanDb ? [db, lanDb] : [db]) {
      await targetDb
        .update(icpcContests)
        .set({ activeSnapshotHash: snapshot.rootHash })
        .where(eq(icpcContests.id, contest.id));
    }

    const dummyPass = "lab-pass";
    const dummySalt = randomBytes(8).toString("hex");
    const dummyHash = `${dummySalt}:${scryptSync(dummyPass, dummySalt, 32).toString("hex")}`;
    const dummyEncrypted = encrypt(dummyPass);

    const teamRows = Array.from({ length: teamCount }, (_, i) => {
      const n = i + 1;
      return {
        contestId: contest.id,
        name: `Lab Team ${String(n).padStart(3, "0")}`,
        affiliation: n % 3 === 0 ? "PSUT Lab B" : "PSUT Lab A",
        category: "official" as const,
        lab: n % 3 === 0 ? "Lab-B" : "Lab-A",
        seat: `S-${n}`,
        loginUsername: `labteam${n}`,
        passcodeHash: dummyHash,
        passcodeEncrypted: dummyEncrypted,
      };
    });

    const insertedTeams = await db.insert(icpcTeams).values(teamRows).returning();
    if (lanDb) {
      await lanDb.insert(icpcTeams).values(insertedTeams);
    }

    const teams = insertedTeams.map((t) => ({
      teamId: t.id,
      name: t.name,
      bearerToken: mintTeamSessionTokenLocal(contest.id, t.id),
    }));

    // Mint distinct worker tokens so local worker containers never collide on judge_workers.id
    const [tokRef, tokOff, tokOffSlow, tokIde, tokZombie] = await Promise.all([
      mintWorkerTokenLocal(db, { contestId: contest.id, name: "Lab Reference Pool", pool: "reference" }),
      mintWorkerTokenLocal(db, { contestId: contest.id, name: "Lab Official Fast", pool: "official" }),
      mintWorkerTokenLocal(db, { contestId: contest.id, name: "Lab Official Slow", pool: "official" }),
      mintWorkerTokenLocal(db, { contestId: null, name: "Lab IDE Pool", pool: "ide" }),
      mintWorkerTokenLocal(db, { contestId: contest.id, name: "Lab Rogue Zombie", pool: "official" }),
    ]);

    // Mint a real cluster peer node token (`role: "lan_contest"`) for Cloud <-> LAN cluster-sync
    const clusterSyncToken = `pxl_sync_${randomBytes(24).toString("base64url")}`;
    const clusterSyncHash = hashNodeToken(clusterSyncToken);
    const lanNodeId = "lab-lan-node";
    const primaryNodeId = "lab-cloud-primary";

    await db.delete(clusterNodes).where(eq(clusterNodes.nodeId, lanNodeId));
    await db.insert(clusterNodes).values({
      nodeId: lanNodeId,
      name: "Lab LAN Mirror Node",
      role: "lan_contest",
      tokenHash: clusterSyncHash,
      scopedContestId: contest.id,
      status: "active",
      createdBy: null,
    });
    if (lanDb) {
      await lanDb.delete(clusterNodes).where(eq(clusterNodes.nodeId, primaryNodeId));
      await lanDb.insert(clusterNodes).values({
        nodeId: primaryNodeId,
        name: "Lab Cloud Primary Node",
        role: "cloud_primary",
        tokenHash: clusterSyncHash,
        scopedContestId: contest.id,
        status: "active",
        createdBy: null,
      });
    }

    const manifest = {
      contestId: contest.id,
      contestSlug: contest.slug,
      contestTitle: contest.title,
      targetUrl,
      lanUrl: lanUrl || undefined,
      toxiproxyUrl: toxiproxyUrl || undefined,
      casProxyUrl: casProxyUrl || undefined,
      clusterSyncHealthUrl: clusterSyncHealthUrl || undefined,
      clusterSyncToken,
      projectorKey,
      problems: seededProblems,
      teams,
      workerTokens: {
        reference: tokRef.token,
        official: tokOff.token,
        officialSlow: tokOffSlow.token,
        ide: tokIde.token,
        zombie: tokZombie.token,
      },
      seededAt: new Date().toISOString(),
    };

    await mkdir(path.dirname(outPath), { recursive: true });
    const tmpPath = `${outPath}.tmp`;
    await writeFile(tmpPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    await chmod(tmpPath, 0o600);
    await rename(tmpPath, outPath);

    console.log(`Seeded PXL ICPC Lab contest "${contest.slug}" (${contest.id})`);
    console.log(`  Snapshot: ${snapshot.rootHash.slice(0, 16)}...`);
    console.log(`  Problems: ${seededProblems.length} (CAS + 4-level Merkle DAG ready)`);
    console.log(`  Teams:    ${teams.length}`);
    console.log(`  LAN Sync: ${lanDb ? "mirrored to LAN DB + peer token minted" : "peer token minted"}`);
    console.log(`  Manifest: ${outPath} (mode 0600)`);
  } finally {
    await primarySql.end();
    if (lanSql) await lanSql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
