import { bufferToBodyView, getLocalCasStore, isValidSha256 } from "@/lib/cas";
import { areCasHashesAuthorized, resolveCasPrincipal } from "@/lib/cas-auth";
import { UUID_RE } from "@/lib/icpc";

export const dynamic = "force-dynamic";

function matchesEtag(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  for (const part of ifNoneMatch.split(",")) {
    const clean = part.trim().replace(/^W\//, "");
    if (clean === etag) return true;
  }
  return false;
}

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * GET /api/cas/objects/[hash]?contestId=<uuid>
 * Authenticated immutable object fetch (strictly denied to contestant sessions and cross-contest callers).
 * Supports `If-None-Match` conditional 304 responses to skip disk reads on already-cached hashes.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ hash: string }> },
) {
  const { hash } = await context.params;
  if (!isValidSha256(hash)) {
    return Response.json(
      { ok: false, error: "Invalid SHA-256 hash." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawContestId = new URL(request.url).searchParams.get("contestId")?.trim() || null;
  if (rawContestId && !UUID_RE.test(rawContestId)) {
    return Response.json(
      { ok: false, error: "Invalid contestId." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const principal = await resolveCasPrincipal(request, { contestId: rawContestId });
  if (!principal) {
    return Response.json(
      { ok: false, error: "Forbidden." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  if (!(await areCasHashesAuthorized(principal, [hash]))) {
    return Response.json(
      { ok: false, error: "Forbidden: hash outside authorized contest scope." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const cas = getLocalCasStore();
  const etag = `"${hash}"`;
  const cacheHeaders = {
    ETag: etag,
    "Cache-Control": "private, max-age=31536000, immutable",
    Vary: "Authorization, Cookie",
    "X-Content-Type-Options": "nosniff",
  };

  if (matchesEtag(request.headers.get("if-none-match"), etag)) {
    if (!(await cas.has(hash))) {
      return Response.json(
        { ok: false, error: "CAS object not found." },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    return new Response(null, { status: 304, headers: cacheHeaders });
  }

  const bytes = await cas.get(hash);
  if (!bytes) {
    return Response.json(
      { ok: false, error: "CAS object not found." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  return new Response(bufferToBodyView(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      ...cacheHeaders,
    },
  });
}
