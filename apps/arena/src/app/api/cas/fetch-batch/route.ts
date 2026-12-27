import { z } from "zod";
import {
  bufferToBodyView,
  CasClientError,
  type CasCompression,
  getLocalCasStore,
  MAX_CAS_BATCH_HASHES,
  SHA256_RE,
} from "@/lib/cas";
import { areCasHashesAuthorized, resolveCasPrincipal } from "@/lib/cas-auth";
import { UUID_RE } from "@/lib/icpc";

const FetchBatchSchema = z.object({
  contestId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().regex(UUID_RE).optional()),
  hashes: z.array(z.string().regex(SHA256_RE)).min(1).max(MAX_CAS_BATCH_HASHES),
  compression: z.enum(["zstd", "gzip", "none"]).optional(),
});

/**
 * POST /api/cas/fetch-batch
 * Streams up to 4,096 CAS objects in 1 async-compressed framed binary response so workers
 * and LAN nodes avoid tiny-file HTTP storms.
 */
export async function POST(request: Request) {
  const parsed = FetchBatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Invalid CAS batch request." }, { status: 400 });
  }

  const principal = await resolveCasPrincipal(request, {
    contestId: parsed.data.contestId,
    requireSameOriginForCookies: true,
  });
  if (!principal) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }
  if (!(await areCasHashesAuthorized(principal, parsed.data.hashes))) {
    return Response.json({ ok: false, error: "Forbidden: hash outside authorized contest scope." }, { status: 403 });
  }

  const compression: CasCompression = parsed.data.compression ?? "gzip";
  const cas = getLocalCasStore();
  try {
    const batch = await cas.packBatch(parsed.data.hashes, compression);
    return new Response(bufferToBodyView(batch.payload), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Pxl-Cas-Compression": compression,
        "X-Pxl-Cas-Found": String(batch.found),
        "X-Pxl-Cas-Missing": String(batch.missing.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof CasClientError) {
      return Response.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[cas] fetch-batch failed:", err);
    return Response.json({ ok: false, error: "Internal CAS storage error." }, { status: 500 });
  }
}
