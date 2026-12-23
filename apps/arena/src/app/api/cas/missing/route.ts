import { z } from "zod";
import { getLocalCasStore, MAX_CAS_BATCH_HASHES, SHA256_RE } from "@/lib/cas";
import { areCasHashesAuthorized, resolveCasPrincipal } from "@/lib/cas-auth";
import { UUID_RE } from "@/lib/icpc";

const MissingSchema = z.object({
  contestId: z.string().regex(UUID_RE).optional(),
  hashes: z.array(z.string().regex(SHA256_RE)).max(MAX_CAS_BATCH_HASHES),
});

/**
 * POST /api/cas/missing
 * Authenticated node/staff delta check: returns only SHA-256 hashes missing from local CAS.
 */
export async function POST(request: Request) {
  const parsed = MissingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Invalid CAS hash list." }, { status: 400 });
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

  const cas = getLocalCasStore();
  const missing = await cas.findMissing(parsed.data.hashes);
  return Response.json({ ok: true, missing }, { headers: { "Cache-Control": "no-store" } });
}
