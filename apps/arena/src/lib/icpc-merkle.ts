import { canonicalJson, type LocalCasStore, sha256Hex } from "./cas";
import { normalizeZipPath, readZipEntries } from "./icpc-package";

// ---------------------------------------------------------------------------
// 4-Level Merkle DAG for PXL Contest Packages
//   Level 0: ContestSnapshotRoot     -> problems[letter] = ProblemRevisionManifest hash
//   Level 1: ProblemRevisionManifest -> judgeSpecHash (excludes PDF) + groups + checker + PDF
//   Level 2: TestcaseGroupNode       -> ordered array of { ordinal, name, inHash, ansHash }
//   Level 3: Leaf Blobs              -> raw .in, .ans, checker source/files, statement.pdf
// ---------------------------------------------------------------------------

export type MerkleTestcaseLeaf = {
  ordinal: number;
  name: string;
  inHash: string;
  inBytes: number;
  ansHash: string;
  ansBytes: number;
};

export type MerkleTestcaseGroupNode = {
  schema: 1;
  name: "sample" | "secret";
  cases: MerkleTestcaseLeaf[];
};

export type MerkleCheckerProtocol = "testlib" | "icpc";

export type MerkleCheckerSpec =
  | { kind: "default"; flags: string | null }
  | {
      kind: "custom";
      protocol?: MerkleCheckerProtocol;
      flags: string | null;
      files: Array<{ path: string; sha256: string; bytes: number }>;
    };

export function detectCustomCheckerProtocol(
  files: ReadonlyArray<{ relPath: string; bytes: Uint8Array }>,
): MerkleCheckerProtocol {
  for (const f of files) {
    if (!/\.(cpp|cc|cxx|h|hpp|hh)$/i.test(f.relPath)) continue;
    const sample = Buffer.from(f.bytes.subarray(0, Math.min(f.bytes.byteLength, 128 * 1024))).toString("utf8");
    if (sample.includes("registerTestlibCmd") || sample.includes("testlib.h")) {
      return "testlib";
    }
  }
  return "icpc";
}

export type ProblemRevisionManifest = {
  schema: 1;
  problemId: string;
  revision: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  /**
   * Hash of ONLY the judging-affecting fields (`timeLimitMs`, `memoryLimitMb`, `checker`, `groups`).
   * Excludes `statementPdfHash` and `revision` so PDF-only fixes preserve verdict memoization.
   */
  judgeSpecHash: string;
  checker: MerkleCheckerSpec;
  statementPdfHash: string | null;
  groups: Array<{
    name: "sample" | "secret";
    treeHash: string;
    count: number;
  }>;
  totalTestcases: number;
};

export type ContestSnapshotRoot = {
  schema: 1;
  contestId: string;
  revision: number;
  toolchainRoot: string | null;
  problems: Record<string, string>;
};

export function computeJudgeSpecHash(spec: {
  timeLimitMs: number;
  memoryLimitMb: number;
  checker: MerkleCheckerSpec;
  groups: ProblemRevisionManifest["groups"];
}): string {
  return sha256Hex(canonicalJson(spec));
}

function parseValidatorFlagsFromYaml(yamlText: string | null): string | null {
  if (!yamlText) return null;
  const match = yamlText.match(/^\s*validator_flags\s*:\s*(.+)$/m);
  if (!match) return null;
  const raw = match[1]!.trim().replace(/^["']|["']$/g, "");
  return raw || null;
}

/**
 * Ingest an ICPC/DOMjudge CDP `.zip` into LocalCasStore and build its 4-level Merkle DAG.
 * Extracts `data/sample/*.in|.ans`, `data/secret/*.in|.ans`, `output_validators/**`,
 * and `problem_statement/problem*.pdf`.
 */
export async function ingestCdpZipToCas(
  cas: LocalCasStore,
  zipBytes: Uint8Array,
  meta: {
    problemId: string;
    revision: number;
    timeLimitMs: number;
    memoryLimitMb: number;
    /** When true, writes leaf blobs + group nodes to CAS but skips writing the manifest JSON yet. */
    skipManifestWrite?: boolean;
  },
): Promise<{
  manifest: ProblemRevisionManifest;
  manifestHash: string;
  groups: MerkleTestcaseGroupNode[];
  newObjects: number;
  reusedObjects: number;
}> {
  const entries = readZipEntries(zipBytes);
  let newObjects = 0;
  let reusedObjects = 0;

  const storeBlob = async (bytes: Uint8Array) => {
    const res = await cas.put(bytes);
    if (res.existed) reusedObjects++;
    else newObjects++;
    return res;
  };

  type RawPair = { inBytes?: Uint8Array; ansBytes?: Uint8Array };
  const byGroup: Record<"sample" | "secret", Map<string, RawPair>> = {
    sample: new Map(),
    secret: new Map(),
  };

  let yamlText: string | null = null;
  let statementPdfBytes: Uint8Array | null = null;
  const validatorFiles: Array<{ relPath: string; bytes: Uint8Array }> = [];

  for (const [rawPath, bytes] of entries) {
    const norm = normalizeZipPath(rawPath);
    if (!norm || norm.endsWith("/")) continue;

    if (norm === "problem.yaml") {
      yamlText = Buffer.from(bytes).toString("utf8");
      continue;
    }

    if (
      !statementPdfBytes &&
      (norm === "problem.pdf" ||
        norm === "problem_statement/problem.pdf" ||
        /^problem_statement\/problem\.[a-zA-Z0-9_-]+\.pdf$/i.test(norm))
    ) {
      statementPdfBytes = bytes;
      continue;
    }

    const tcMatch = norm.match(/^data\/(sample|secret)\/(.+)\.(in|ans)$/i);
    if (tcMatch) {
      const group = tcMatch[1]!.toLowerCase() as "sample" | "secret";
      const baseName = tcMatch[2]!;
      const ext = tcMatch[3]!.toLowerCase();
      const map = byGroup[group];
      const pair = map.get(baseName) ?? {};
      if (ext === "in") pair.inBytes = bytes;
      else pair.ansBytes = bytes;
      map.set(baseName, pair);
      continue;
    }

    const valMatch = norm.match(/^output_validators\/(.+)$/);
    if (valMatch) {
      validatorFiles.push({ relPath: valMatch[1]!, bytes });
    }
  }

  const validatorFlags = parseValidatorFlagsFromYaml(yamlText);
  let checker: MerkleCheckerSpec;
  if (validatorFiles.length > 0) {
    validatorFiles.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
    const storedFiles: Array<{ path: string; sha256: string; bytes: number }> = [];
    for (const vf of validatorFiles) {
      const res = await storeBlob(vf.bytes);
      storedFiles.push({ path: vf.relPath, sha256: res.hash, bytes: res.bytes });
    }
    checker = {
      kind: "custom",
      protocol: detectCustomCheckerProtocol(validatorFiles),
      flags: validatorFlags,
      files: storedFiles,
    };
  } else {
    checker = { kind: "default", flags: validatorFlags };
  }

  let statementPdfHash: string | null = null;
  if (statementPdfBytes) {
    statementPdfHash = (await storeBlob(statementPdfBytes)).hash;
  }

  const groupNodes: MerkleTestcaseGroupNode[] = [];
  const groupRefs: ProblemRevisionManifest["groups"] = [];
  let ordinal = 1;

  for (const groupName of ["sample", "secret"] as const) {
    const pairs = [...byGroup[groupName].entries()]
      .filter(([, p]) => p.inBytes !== undefined && p.ansBytes !== undefined)
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

    const cases: MerkleTestcaseLeaf[] = [];
    for (const [name, pair] of pairs) {
      const inRes = await storeBlob(pair.inBytes!);
      const ansRes = await storeBlob(pair.ansBytes!);
      cases.push({
        ordinal: ordinal++,
        name,
        inHash: inRes.hash,
        inBytes: inRes.bytes,
        ansHash: ansRes.hash,
        ansBytes: ansRes.bytes,
      });
    }

    const groupNode: MerkleTestcaseGroupNode = { schema: 1, name: groupName, cases };
    const groupStored = await cas.putCanonicalJson(groupNode);
    if (groupStored.existed) reusedObjects++;
    else newObjects++;

    groupNodes.push(groupNode);
    groupRefs.push({ name: groupName, treeHash: groupStored.hash, count: cases.length });
  }

  const judgeSpecHash = computeJudgeSpecHash({
    timeLimitMs: meta.timeLimitMs,
    memoryLimitMb: meta.memoryLimitMb,
    checker,
    groups: groupRefs,
  });

  const manifest: ProblemRevisionManifest = {
    schema: 1,
    problemId: meta.problemId,
    revision: meta.revision,
    timeLimitMs: meta.timeLimitMs,
    memoryLimitMb: meta.memoryLimitMb,
    judgeSpecHash,
    checker,
    statementPdfHash,
    groups: groupRefs,
    totalTestcases: ordinal - 1,
  };

  let manifestHash: string;
  if (meta.skipManifestWrite) {
    manifestHash = sha256Hex(canonicalJson(manifest));
  } else {
    const manifestStored = await cas.putCanonicalJson(manifest);
    if (manifestStored.existed) reusedObjects++;
    else newObjects++;
    manifestHash = manifestStored.hash;
  }

  return {
    manifest,
    manifestHash,
    groups: groupNodes,
    newObjects,
    reusedObjects,
  };
}

/** Build and store Level 0 ContestSnapshotRoot from the contest's active problem manifest hashes. */
export async function buildContestSnapshotRoot(
  cas: LocalCasStore,
  params: {
    contestId: string;
    revision: number;
    toolchainRoot?: string | null;
    problems: ReadonlyArray<{ letter: string; manifestSha256: string | null }>;
  },
): Promise<{ root: ContestSnapshotRoot; rootHash: string }> {
  const problems: Record<string, string> = {};
  for (const p of [...params.problems].sort((a, b) => a.letter.localeCompare(b.letter))) {
    if (p.manifestSha256) {
      problems[p.letter] = p.manifestSha256;
    }
  }
  const root: ContestSnapshotRoot = {
    schema: 1,
    contestId: params.contestId,
    revision: params.revision,
    toolchainRoot: params.toolchainRoot ?? null,
    problems,
  };
  const stored = await cas.putCanonicalJson(root);
  return { root, rootHash: stored.hash };
}

/** Collect every CAS hash referenced by a ProblemRevisionManifest (manifest, groups, checker, PDF, testcases). */
export function collectManifestHashes(
  manifestHash: string,
  manifest: ProblemRevisionManifest,
  groups: readonly MerkleTestcaseGroupNode[],
): string[] {
  const hashes = new Set<string>([manifestHash]);
  if (manifest.statementPdfHash) hashes.add(manifest.statementPdfHash);
  if (manifest.checker.kind === "custom") {
    for (const f of manifest.checker.files) hashes.add(f.sha256);
  }
  for (const g of manifest.groups) hashes.add(g.treeHash);
  for (const node of groups) {
    for (const tc of node.cases) {
      hashes.add(tc.inHash);
      hashes.add(tc.ansHash);
    }
  }
  return [...hashes];
}

export type ManifestDiff = {
  judgeSpecChanged: boolean;
  statementChanged: boolean;
  addedHashes: string[];
  removedHashes: string[];
  unchangedCount: number;
};

/** Compute the minimal set of blob hashes added/removed between two problem revisions. */
export function diffProblemRevisions(
  prev: { manifestHash: string; manifest: ProblemRevisionManifest; groups: readonly MerkleTestcaseGroupNode[] } | null,
  next: { manifestHash: string; manifest: ProblemRevisionManifest; groups: readonly MerkleTestcaseGroupNode[] },
): ManifestDiff {
  const nextHashes = new Set(collectManifestHashes(next.manifestHash, next.manifest, next.groups));
  if (!prev) {
    return {
      judgeSpecChanged: true,
      statementChanged: Boolean(next.manifest.statementPdfHash),
      addedHashes: [...nextHashes],
      removedHashes: [],
      unchangedCount: 0,
    };
  }
  const prevHashes = new Set(collectManifestHashes(prev.manifestHash, prev.manifest, prev.groups));
  const addedHashes: string[] = [];
  const removedHashes: string[] = [];
  let unchangedCount = 0;

  for (const h of nextHashes) {
    if (prevHashes.has(h)) unchangedCount++;
    else addedHashes.push(h);
  }
  for (const h of prevHashes) {
    if (!nextHashes.has(h)) removedHashes.push(h);
  }

  return {
    judgeSpecChanged: prev.manifest.judgeSpecHash !== next.manifest.judgeSpecHash,
    statementChanged: prev.manifest.statementPdfHash !== next.manifest.statementPdfHash,
    addedHashes,
    removedHashes,
    unchangedCount,
  };
}
