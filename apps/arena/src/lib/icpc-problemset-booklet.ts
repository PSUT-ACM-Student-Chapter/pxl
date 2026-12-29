import "server-only";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { icpcContests, icpcProblems } from "@/db";
import { icpcStorageRoot, readProblemStatementPdf } from "./icpc";
import { buildPrintPacketPdf } from "./icpc-print-packet";
import { computeProblemsetBookletVersion } from "./icpc-statement-token";

type IcpcContestRow = typeof icpcContests.$inferSelect;
type IcpcProblemRow = typeof icpcProblems.$inferSelect;

export { computeProblemsetBookletVersion };

type CachedBooklet = {
  versionSig: string;
  bytes: Uint8Array;
};

const MAX_BOOKLET_CACHE_ENTRIES = 4;
const MAX_BOOKLET_CACHE_BYTES = 64 * 1024 * 1024; // 64 MiB bounded RAM ceiling

const globalBooklets = globalThis as unknown as {
  __pxlIcpcBookletCache?: Map<string, CachedBooklet>;
  __pxlIcpcBookletBytes?: number;
  __pxlIcpcBookletInFlight?: Map<string, Promise<Uint8Array | null>>;
};

function getBookletCache(): Map<string, CachedBooklet> {
  if (!globalBooklets.__pxlIcpcBookletCache) {
    globalBooklets.__pxlIcpcBookletCache = new Map();
    globalBooklets.__pxlIcpcBookletBytes = 0;
  }
  return globalBooklets.__pxlIcpcBookletCache;
}

function getInFlightMap(): Map<string, Promise<Uint8Array | null>> {
  if (!globalBooklets.__pxlIcpcBookletInFlight) {
    globalBooklets.__pxlIcpcBookletInFlight = new Map();
  }
  return globalBooklets.__pxlIcpcBookletInFlight;
}

function storeInBookletCache(contestId: string, entry: CachedBooklet): void {
  const cache = getBookletCache();
  const prev = cache.get(contestId);
  if (prev) {
    globalBooklets.__pxlIcpcBookletBytes = Math.max(
      0,
      (globalBooklets.__pxlIcpcBookletBytes ?? 0) - prev.bytes.byteLength,
    );
    cache.delete(contestId);
  }
  if (entry.bytes.byteLength > MAX_BOOKLET_CACHE_BYTES) {
    return;
  }
  while (
    cache.size >= MAX_BOOKLET_CACHE_ENTRIES ||
    (globalBooklets.__pxlIcpcBookletBytes ?? 0) + entry.bytes.byteLength > MAX_BOOKLET_CACHE_BYTES
  ) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted) {
      globalBooklets.__pxlIcpcBookletBytes = Math.max(
        0,
        (globalBooklets.__pxlIcpcBookletBytes ?? 0) - evicted.bytes.byteLength,
      );
    }
  }
  cache.set(contestId, entry);
  globalBooklets.__pxlIcpcBookletBytes =
    (globalBooklets.__pxlIcpcBookletBytes ?? 0) + entry.bytes.byteLength;
}

function bookletDiskPath(contestId: string, versionSig: string): string {
  return path.join(icpcStorageRoot(), contestId, `booklet-v${versionSig}.pdf`);
}

async function cleanupOldBookletsOnDisk(contestId: string, keepFilename: string): Promise<void> {
  const dir = path.join(icpcStorageRoot(), contestId);
  try {
    const entries = await readdir(dir);
    await Promise.all(
      entries
        .filter((f) => f.startsWith("booklet-v") && f.endsWith(".pdf") && f !== keepFilename)
        .map((f) => unlink(path.join(dir, f)).catch(() => {})),
    );
  } catch {
    // Ignore missing directory or transient cleanup error
  }
}

/**
 * Returns the single merged Problemset PDF booklet (all problems with PDFs or fallback summaries),
 * reading from RAM cache -> disk cache -> singleflight build (saving to disk + RAM).
 * Returns null if the contest has 0 problems.
 */
export async function getOrBuildContestProblemsetPdf(
  contest: Pick<IcpcContestRow, "id" | "slug" | "title" | "startsAt">,
  problems: readonly IcpcProblemRow[],
): Promise<{ bytes: Uint8Array; versionSig: string } | null> {
  if (problems.length === 0) return null;
  const versionSig = computeProblemsetBookletVersion(problems, contest);

  // 1. RAM cache hit (zero disk I/O, zero PDF merging)
  const cache = getBookletCache();
  const hit = cache.get(contest.id);
  if (hit && hit.versionSig === versionSig) {
    // Refresh LRU position
    cache.delete(contest.id);
    cache.set(contest.id, hit);
    return { bytes: hit.bytes, versionSig };
  }

  // 2. Singleflight build/load per (contestId, versionSig) so 300 kickoff downloads never stampede pdf-lib
  const flightKey = `${contest.id}:${versionSig}`;
  const inFlight = getInFlightMap();
  const existing = inFlight.get(flightKey);
  if (existing) {
    const bytes = await existing;
    return bytes ? { bytes, versionSig } : null;
  }

  const loadPromise = (async (): Promise<Uint8Array | null> => {
    const diskPath = bookletDiskPath(contest.id, versionSig);
    try {
      const onDisk = await readFile(diskPath);
      if (onDisk.byteLength > 0) {
        storeInBookletCache(contest.id, { versionSig, bytes: onDisk });
        return onDisk;
      }
    } catch {
      // Cache miss on disk — build below
    }

    const pdfProblems = await Promise.all(
      problems.map(async (p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        samples: p.samples,
        pdfBytes: p.statementPath
          ? await readProblemStatementPdf(contest.id, p.id, p.statementVersion)
          : null,
      })),
    );

    const startsAtLabel = contest.startsAt
      ? contest.startsAt.toISOString().replace("T", " ").slice(0, 16) + " UTC"
      : "TBD";
    const built = await buildPrintPacketPdf({
      contest: {
        slug: contest.slug,
        title: contest.title,
        startsAtLabel,
      },
      baseUrl: (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://arena.psutacm.com").replace(/\/+$/, ""),
      loginUrl: "",
      teams: [],
      problems: pdfProblems,
      hideLabSeat: true,
      problemsetOnly: true,
      includeProblemPages: false,
      includeFullStatements: true,
      duplexBlankBack: false,
      watermark: false,
    });

    // Atomic write to disk so concurrent readers or container restarts get instant hits
    try {
      const dir = path.dirname(diskPath);
      await mkdir(dir, { recursive: true });
      const tmpPath = `${diskPath}.${Date.now()}.tmp`;
      await writeFile(tmpPath, built);
      await rename(tmpPath, diskPath);
      void cleanupOldBookletsOnDisk(contest.id, path.basename(diskPath));
    } catch {
      // Disk caching is best-effort; RAM cache still serves it
    }

    storeInBookletCache(contest.id, { versionSig, bytes: built });
    return built;
  })();

  inFlight.set(flightKey, loadPromise);
  try {
    const bytes = await loadPromise;
    return bytes ? { bytes, versionSig } : null;
  } finally {
    inFlight.delete(flightKey);
  }
}
