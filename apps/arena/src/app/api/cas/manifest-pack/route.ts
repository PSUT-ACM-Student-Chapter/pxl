import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, icpcProblemRevisions, judgeWorkers, problemVault } from "@/db";
import {
  bufferToBodyView,
  CasClientError,
  type CasCompression,
  getLocalCasStore,
  MAX_CAS_BATCH_BYTES,
  MAX_CAS_BATCH_HASHES,
  SHA256_RE,
} from "@/lib/cas";
import { resolveCasPrincipal } from "@/lib/cas-auth";
import {
  collectOrderedManifestBlobs,
  decodeMissingHashesFromBitset,
  parseBase64Bitset,
} from "@/lib/cas-packfile";
import { UUID_RE } from "@/lib/icpc";
import type { MerkleTestcaseGroupNode, ProblemRevisionManifest } from "@/lib/icpc-merkle";

export const dynamic = "force-dynamic";

const ManifestPackSchema = z.object({
  contestId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().regex(UUID_RE).optional()),
  manifestSha256: z.string().regex(SHA256_RE),
  haveBitsetBase64: z.string().max(8192).optional(),
  compression: z.enum(["zstd", "gzip", "none"]).optional(),
});

const globalForPackFlights = globalThis as typeof globalThis & {
  __pxlColdPackFlights?: Map<string, Promise<void>>;
};

function getColdPackFlights(): Map<string, Promise<void>> {
  return (globalForPackFlights.__pxlColdPackFlights ??= new Map());
}

function buildStreamedPackResponse(
  stream: ReadableStream<Uint8Array>,
  size: number,
  totalBlobs: number,
  compression: CasCompression,
  cacheHeader: "hit" | "miss",
): Response {
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
      "X-Pxl-Cas-Total": String(totalBlobs),
      "X-Pxl-Cas-Compression": compression,
      "X-Pxl-Cas-Found": String(totalBlobs),
      "X-Pxl-Cas-Missing": "0",
      "X-Pxl-Cas-Remaining": "0",
      "X-Pxl-Cas-Pack-Cache": cacheHeader,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * POST /api/cas/manifest-pack
 * Single-round-trip (or auto-chunked for >32 MiB problems) Bitset CAS sync:
 * - Authorizes `manifestSha256` directly against Postgres `icpc_problem_revisions` (never
 *   trusting arbitrary CAS JSON blobs such as contestant submissions).
 * - Decodes the caller's compact bitset against canonical manifest ordering and packs
 *   up to 32 MiB / 4,096 missing blobs per response, returning `X-Pxl-Cas-Remaining` if more chunks exist.
 */
export async function POST(request: Request) {
  const parsed = ManifestPackSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: "Invalid CAS manifest-pack request." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const principal = await resolveCasPrincipal(request, {
    contestId: parsed.data.contestId,
    requireSameOriginForCookies: true,
  });
  if (!principal) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Enforce the same worker status & pool gate as /api/judge-workers/prewarm so quarantined,
  // draining, revoked, or untrusted `ide`-pool workers cannot pull full secret testcase packs.
  if (principal.kind === "node" && principal.role === "worker") {
    const [worker] = await db
      .select({ status: judgeWorkers.status, pool: judgeWorkers.pool })
      .from(judgeWorkers)
      .where(eq(judgeWorkers.nodeId, principal.nodeId))
      .limit(1);
    if (
      !worker ||
      worker.pool === "ide" ||
      worker.status === "quarantined" ||
      worker.status === "draining" ||
      worker.status === "revoked"
    ) {
      return Response.json(
        { ok: false, error: "Forbidden: worker is not eligible to pull contest testcase packs." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  // Strictly authorize and load manifest metadata from Postgres (`icpc_problem_revisions` or global `problem_vault`)
  // so a contestant-uploaded submission JSON can NEVER be parsed as a manifest to exfiltrate foreign blobs.
  const whereClause = principal.isGlobal
    ? eq(icpcProblemRevisions.manifestSha256, parsed.data.manifestSha256)
    : and(
        eq(icpcProblemRevisions.manifestSha256, parsed.data.manifestSha256),
        eq(icpcProblemRevisions.contestId, principal.scopedContestId!),
      );
  type ManifestJsonType = (typeof icpcProblemRevisions.$inferSelect)["manifestJson"];
  let [rev]: Array<{ manifestSha256: string; manifestJson: ManifestJsonType }> = await db
    .select({
      manifestSha256: icpcProblemRevisions.manifestSha256,
      manifestJson: icpcProblemRevisions.manifestJson,
    })
    .from(icpcProblemRevisions)
    .where(whereClause)
    .limit(1);

  if (!rev && principal.isGlobal) {
    const [vaultRev] = await db
      .select({
        manifestSha256: problemVault.manifestSha256,
        manifestJson: problemVault.manifestJson,
      })
      .from(problemVault)
      .where(eq(problemVault.manifestSha256, parsed.data.manifestSha256))
      .limit(1);
    if (vaultRev?.manifestSha256 && vaultRev.manifestJson) {
      rev = {
        manifestSha256: vaultRev.manifestSha256,
        manifestJson: vaultRev.manifestJson as unknown as ManifestJsonType,
      };
    }
  }

  if (!rev) {
    return Response.json(
      { ok: false, error: "Forbidden: problem manifest not found in authorized contest scope." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  let haveBitset: Uint8Array | null = null;
  if (parsed.data.haveBitsetBase64 !== undefined && parsed.data.haveBitsetBase64.trim() !== "") {
    haveBitset = parseBase64Bitset(parsed.data.haveBitsetBase64);
    if (!haveBitset) {
      return Response.json(
        { ok: false, error: "Invalid haveBitsetBase64 payload." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const manifest = rev.manifestJson as unknown as ProblemRevisionManifest;
  if (!manifest || manifest.schema !== 1 || !Array.isArray(manifest.groups)) {
    return Response.json(
      { ok: false, error: "Problem manifest record is malformed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const cas = getLocalCasStore();
  const groups: MerkleTestcaseGroupNode[] = [];
  for (const g of manifest.groups) {
    const node = await cas.getJson<MerkleTestcaseGroupNode>(g.treeHash).catch(() => null);
    if (!node) {
      // Fail closed: never silently omit a group node and shift bitset indices.
      return Response.json(
        { ok: false, error: "Problem Merkle group node temporarily unavailable in local CAS." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    groups.push(node);
  }

  const ordered = collectOrderedManifestBlobs(rev.manifestSha256, manifest, groups);
  const missingHashes = decodeMissingHashesFromBitset(ordered, haveBitset);
  const compression: CasCompression = parsed.data.compression ?? "gzip";

  if (missingHashes.length === 0) {
    return new Response(null, {
      status: 204,
      headers: {
        "X-Pxl-Cas-Total": String(ordered.length),
        "X-Pxl-Cas-Found": "0",
        "X-Pxl-Cas-Missing": "0",
        "X-Pxl-Cas-Remaining": "0",
        "X-Pxl-Cas-Compression": compression,
        "Cache-Control": "no-store",
      },
    });
  }

  const allMissing = missingHashes.length === ordered.length;
  const cacheableCompression = compression !== "none";
  if (allMissing && cacheableCompression) {
    const cachedStream = await cas.getCachedPackStream(rev.manifestSha256, compression);
    if (cachedStream) {
      return buildStreamedPackResponse(cachedStream.stream, cachedStream.size, ordered.length, compression, "hit");
    }

    // Singleflight: if another cold worker is already building this exact packfile, await it and stream!
    const flightKey = `${rev.manifestSha256}.${compression}`;
    const flights = getColdPackFlights();
    const inflight = flights.get(flightKey);
    if (inflight) {
      await inflight.catch(() => {});
      const readyStream = await cas.getCachedPackStream(rev.manifestSha256, compression);
      if (readyStream) {
        return buildStreamedPackResponse(readyStream.stream, readyStream.size, ordered.length, compression, "hit");
      }
    }
  }

  // Budget the chunk so problems >32 MiB or >4,096 blobs stream cleanly across multiple bitset calls
  // instead of permanently failing with HTTP 413/400.
  const chunkHashes: string[] = [];
  let budgetedBytes = 0;
  for (const h of missingHashes) {
    if (chunkHashes.length >= MAX_CAS_BATCH_HASHES) break;
    const size = await cas.objectSize(h);
    if (size === null) continue;
    if (chunkHashes.length > 0 && budgetedBytes + size > MAX_CAS_BATCH_BYTES) break;
    chunkHashes.push(h);
    budgetedBytes += size;
  }

  if (chunkHashes.length === 0) {
    return Response.json(
      { ok: false, error: "Requested CAS blobs are not present on this Arena node." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const remainingCount = Math.max(0, missingHashes.length - chunkHashes.length);
  const canUseColdPackCache =
    cacheableCompression && allMissing && remainingCount === 0 && chunkHashes.length === ordered.length;

  try {
    if (canUseColdPackCache) {
      const flightKey = `${rev.manifestSha256}.${compression}`;
      const flights = getColdPackFlights();
      let flight = flights.get(flightKey);
      let isLeader = false;
      if (!flight) {
        isLeader = true;
        flight = (async () => {
          const built = await cas.packBatch(chunkHashes, compression);
          if (built.missing.length === 0) {
            await cas.putCachedPack(rev.manifestSha256, compression, built.payload);
          }
        })().finally(() => {
          if (flights.get(flightKey) === flight) flights.delete(flightKey);
        });
        flights.set(flightKey, flight);
      }
      await flight;
      const readyStream = await cas.getCachedPackStream(rev.manifestSha256, compression);
      if (readyStream) {
        return buildStreamedPackResponse(
          readyStream.stream,
          readyStream.size,
          ordered.length,
          compression,
          isLeader ? "miss" : "hit",
        );
      }
    }

    const batch = await cas.packBatch(chunkHashes, compression);
    return new Response(bufferToBodyView(batch.payload), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Pxl-Cas-Total": String(ordered.length),
        "X-Pxl-Cas-Compression": compression,
        "X-Pxl-Cas-Found": String(batch.found),
        "X-Pxl-Cas-Missing": String(batch.missing.length),
        "X-Pxl-Cas-Remaining": String(remainingCount),
        "X-Pxl-Cas-Pack-Cache": "bypass",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof CasClientError) {
      return Response.json(
        { ok: false, error: err.message },
        { status: err.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    console.error("[cas] manifest-pack failed:", err);
    return Response.json(
      { ok: false, error: "Internal CAS storage error." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
