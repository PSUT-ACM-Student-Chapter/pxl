import {
  CasClientError,
  type CasCompression,
  getLocalCasStore,
  MAX_CAS_BATCH_BYTES,
  readBoundedRequestBody,
} from "@/lib/cas";
import { resolveCasPrincipal } from "@/lib/cas-auth";
import { UUID_RE } from "@/lib/icpc";

/**
 * POST /api/cas/put-batch
 * Authenticated peer/admin batch upload of verified immutable CAS objects.
 * Workers are strictly forbidden from writing arbitrary objects into Arena's CAS.
 */
export async function POST(request: Request) {
  const rawContestId = new URL(request.url).searchParams.get("contestId")?.trim() || null;
  if (rawContestId && !UUID_RE.test(rawContestId)) {
    return Response.json({ ok: false, error: "Invalid contestId." }, { status: 400 });
  }

  const principal = await resolveCasPrincipal(request, {
    contestId: rawContestId,
    requireWrite: true,
    requireSameOriginForCookies: true,
  });
  if (!principal) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const rawEnc = request.headers.get("x-pxl-cas-compression");
  const encHeader = (rawEnc ?? "gzip").trim().toLowerCase();
  if (encHeader !== "zstd" && encHeader !== "gzip" && encHeader !== "none") {
    return Response.json({ ok: false, error: "Unsupported CAS compression algorithm." }, { status: 400 });
  }
  const compression: CasCompression = encHeader;

  const bodyRes = await readBoundedRequestBody(request, MAX_CAS_BATCH_BYTES);
  if (!bodyRes.ok) {
    return Response.json({ ok: false, error: bodyRes.error }, { status: 413 });
  }

  const cas = getLocalCasStore();
  try {
    const res = await cas.unpackBatch(bodyRes.bytes, compression);
    return Response.json(
      { ok: true, stored: res.stored, existed: res.existed, count: res.hashes.length },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof CasClientError) {
      return Response.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[cas] put-batch failed:", err);
    return Response.json({ ok: false, error: "Internal CAS storage error." }, { status: 500 });
  }
}
