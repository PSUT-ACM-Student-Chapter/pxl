import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { isValidSha256, type LocalCasStore } from "./cas";
import type { MerkleTestcaseGroupNode, ProblemRevisionManifest } from "./icpc-merkle";

// ---------------------------------------------------------------------------
// Bitset CAS Manifest Diff & Safe Mark-and-Sweep GC Helpers
// ---------------------------------------------------------------------------

/** Minimum safety grace period (1 hour) so in-flight uploads/previews are never deleted. */
export const MIN_CAS_GC_GRACE_MS = 60 * 60_000;
export const DEFAULT_CAS_GC_GRACE_DAYS = 14;
export const MAX_BITSET_BYTES = 4096; // Supports up to 32,768 blobs per problem manifest

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic canonical ordered list of unique SHA-256 blob hashes belonging to
 * a problem revision manifest (Manifest -> Checker files -> Group nodes -> Testcase in/ans).
 * Both Arena and `pxl-worker` use this exact ordering so bit index `i` always maps to the same blob.
 */
export function collectOrderedManifestBlobs(
  manifestHash: string,
  manifest: ProblemRevisionManifest,
  groups: readonly MerkleTestcaseGroupNode[],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const push = (h: string | null | undefined) => {
    if (!h || !isValidSha256(h) || seen.has(h)) return;
    seen.add(h);
    ordered.push(h);
  };

  push(manifestHash);
  if (manifest.checker?.kind === "custom" && Array.isArray(manifest.checker.files)) {
    const sortedFiles = [...manifest.checker.files].sort((a, b) => compareCodeUnit(a.path, b.path));
    for (const f of sortedFiles) push(f.sha256);
  }
  const sortedGroups = [...manifest.groups].sort((a, b) => compareCodeUnit(a.name, b.name));
  const groupByName = new Map<string, MerkleTestcaseGroupNode>();
  for (const node of groups) groupByName.set(node.name, node);

  for (const g of sortedGroups) {
    push(g.treeHash);
    const node = groupByName.get(g.name);
    if (!node) continue;
    const sortedCases = [...node.cases].sort(
      (a, b) => a.ordinal - b.ordinal || compareCodeUnit(a.name, b.name),
    );
    for (const tc of sortedCases) {
      push(tc.inHash);
      push(tc.ansHash);
    }
  }
  return ordered;
}

/**
 * Encode which hashes in `orderedHashes` a caller already holds locally as a compact bitset
 * (`ceil(N / 8)` bytes, LSB-first within each byte: bit `i % 8` of byte `i >> 3`).
 */
export function encodeHaveBitset(
  orderedHashes: readonly string[],
  haveSet: ReadonlySet<string>,
): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(orderedHashes.length / 8));
  for (let i = 0; i < orderedHashes.length; i++) {
    if (haveSet.has(orderedHashes[i]!)) {
      bytes[i >> 3] |= 1 << (i & 7);
    }
  }
  return bytes;
}

/**
 * Decode a caller's bitset against `orderedHashes` and return only the missing hashes.
 * Missing/short trailing bytes default to 0 (missing), so omitting the bitset requests all blobs.
 */
export function decodeMissingHashesFromBitset(
  orderedHashes: readonly string[],
  haveBitset: Uint8Array | null | undefined,
): string[] {
  if (!haveBitset || haveBitset.byteLength === 0) return [...orderedHashes];
  const missing: string[] = [];
  for (let i = 0; i < orderedHashes.length; i++) {
    const byteIdx = i >> 3;
    const hasBit = byteIdx < haveBitset.byteLength && (haveBitset[byteIdx]! & (1 << (i & 7))) !== 0;
    if (!hasBit) {
      missing.push(orderedHashes[i]!);
    }
  }
  return missing;
}

const STRICT_BASE64_STD_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const STRICT_BASE64_URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

/** Safely decode a strict base64/base64url-encoded bitset with byte-length validation. */
export function parseBase64Bitset(raw: string | null | undefined): Uint8Array | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Base64 expands 3 bytes -> 4 chars
  if (trimmed.length > Math.ceil((MAX_BITSET_BYTES * 4) / 3) + 4) return null;
  const isStd = STRICT_BASE64_STD_RE.test(trimmed);
  const isUrl = !isStd && STRICT_BASE64_URL_RE.test(trimmed);
  if (!isStd && !isUrl) return null;
  if (trimmed.includes("=") && trimmed.length % 4 !== 0) return null;
  if (trimmed.length % 4 === 1) return null;

  const normalized = isUrl ? trimmed.replace(/-/g, "+").replace(/_/g, "/") : trimmed;
  const buf = Buffer.from(normalized, "base64");
  if (buf.byteLength === 0 || buf.byteLength > MAX_BITSET_BYTES) return null;
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export type CasGcReport = {
  dryRun: boolean;
  gracePeriodMs: number;
  scannedObjects: number;
  referencedObjects: number;
  eligibleObjects: number;
  deletedObjects: number;
  reclaimedBytes: number;
  skippedRecentObjects: number;
  cleanedTmpFiles: number;
};

export type ContestPrewarmStatus = {
  totalProblems: number;
  onlineWorkers: number;
  warmWorkers: number;
  triggeredAtIso: string | null;
};

/**
 * Mark-and-sweep garbage collector over a LocalCasStore directory.
 * - Never touches any hash present in `referencedHashes`.
 * - Enforces a minimum grace period floor (`MIN_CAS_GC_GRACE_MS` = 1 hour) so active uploads are safe.
 * - Skips symlinks and non-SHA256 filenames cleanly.
 */
export async function sweepUnreferencedCasObjects(
  cas: LocalCasStore,
  referencedHashes: ReadonlySet<string>,
  opts?: { dryRun?: boolean; gracePeriodMs?: number; nowMs?: number },
): Promise<CasGcReport> {
  const dryRun = opts?.dryRun ?? true;
  const nowMs = opts?.nowMs ?? Date.now();
  const gracePeriodMs = Math.max(
    MIN_CAS_GC_GRACE_MS,
    opts?.gracePeriodMs ?? DEFAULT_CAS_GC_GRACE_DAYS * 24 * 60 * 60_000,
  );
  const cutoffMs = nowMs - gracePeriodMs;

  const objectsRoot = path.join(cas.rootDir, "objects", "sha256");
  const tmpDir = path.join(cas.rootDir, "tmp");

  let scannedObjects = 0;
  let eligibleObjects = 0;
  let deletedObjects = 0;
  let reclaimedBytes = 0;
  let skippedRecentObjects = 0;
  let cleanedTmpFiles = 0;

  const shardA = await readdir(objectsRoot, { withFileTypes: true }).catch(() => []);
  for (const dirA of shardA) {
    if (!dirA.isDirectory() || !/^[a-f0-9]{2}$/.test(dirA.name)) continue;
    const pathA = path.join(objectsRoot, dirA.name);
    const shardB = await readdir(pathA, { withFileTypes: true }).catch(() => []);
    for (const dirB of shardB) {
      if (!dirB.isDirectory() || !/^[a-f0-9]{2}$/.test(dirB.name)) continue;
      const pathB = path.join(pathA, dirB.name);
      const files = await readdir(pathB, { withFileTypes: true }).catch(() => []);
      for (const entry of files) {
        if (!entry.isFile() || !isValidSha256(entry.name)) continue;
        const hash = entry.name;
        if (!hash.startsWith(dirA.name + dirB.name)) continue;
        scannedObjects++;
        if (referencedHashes.has(hash)) continue;

        const filePath = path.join(pathB, hash);
        const st = await lstat(filePath).catch(() => null);
        if (!st || !st.isFile() || st.isSymbolicLink()) continue;

        if (st.mtimeMs > cutoffMs) {
          skippedRecentObjects++;
          continue;
        }
        eligibleObjects++;
        if (dryRun) {
          reclaimedBytes += st.size;
        } else {
          const removed = await rm(filePath, { force: true })
            .then(() => true)
            .catch(() => false);
          if (removed) {
            deletedObjects++;
            reclaimedBytes += st.size;
          }
        }
      }
    }
  }

  // Sweep unreferenced pre-compressed cold packfiles in `<cas>/pack-cache/`.
  const packCacheDir = path.join(cas.rootDir, "pack-cache");
  const packEntries = await readdir(packCacheDir, { withFileTypes: true }).catch(() => []);
  for (const entry of packEntries) {
    if (!entry.isFile()) continue;
    const match = entry.name.match(/^([a-f0-9]{64})\.(zstd|gzip|none)$/);
    if (!match) continue;
    const manifestHash = match[1]!;
    if (referencedHashes.has(manifestHash)) continue;
    const packPath = path.join(packCacheDir, entry.name);
    const st = await lstat(packPath).catch(() => null);
    if (!st || !st.isFile() || st.isSymbolicLink()) continue;
    if (st.mtimeMs > cutoffMs) {
      skippedRecentObjects++;
      continue;
    }
    eligibleObjects++;
    if (dryRun) {
      reclaimedBytes += st.size;
    } else {
      const removed = await rm(packPath, { force: true })
        .then(() => true)
        .catch(() => false);
      if (removed) {
        deletedObjects++;
        reclaimedBytes += st.size;
      }
    }
  }

  // Also sweep orphaned stale staging files in `<cas>/tmp/` older than 1 hour.
  const tmpCutoffMs = nowMs - MIN_CAS_GC_GRACE_MS;
  const tmpEntries = await readdir(tmpDir, { withFileTypes: true }).catch(() => []);
  for (const entry of tmpEntries) {
    if (!entry.isFile()) continue;
    const tmpPath = path.join(tmpDir, entry.name);
    const st = await lstat(tmpPath).catch(() => null);
    if (!st || !st.isFile() || st.isSymbolicLink()) continue;
    if (st.mtimeMs <= tmpCutoffMs) {
      if (dryRun) {
        cleanedTmpFiles++;
      } else {
        const removed = await rm(tmpPath, { force: true })
          .then(() => true)
          .catch(() => false);
        if (removed) cleanedTmpFiles++;
      }
    }
  }

  return {
    dryRun,
    gracePeriodMs,
    scannedObjects,
    referencedObjects: referencedHashes.size,
    eligibleObjects,
    deletedObjects,
    reclaimedBytes,
    skippedRecentObjects,
    cleanedTmpFiles,
  };
}
