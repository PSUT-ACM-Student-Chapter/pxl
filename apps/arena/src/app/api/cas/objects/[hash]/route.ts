import { bufferToBodyView, getLocalCasStore, isValidSha256 } from "@/lib/cas";
import { areCasHashesAuthorized, resolveCasPrincipal } from "@/lib/cas-auth";
import { UUID_RE } from "@/lib/icpc";

/**
 * GET /api/cas/objects/[hash]?contestId=<uuid>
 * Authenticated immutable object fetch (strictly denied to contestant sessions and cross-contest callers).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ hash: string }> },
) {
  const { hash } = await context.params;
  if (!isValidSha256(hash)) {
    return Response.json({ ok: false, error: "Invalid SHA-256 hash." }, { status: 400 });
  }

  const rawContestId = new URL(request.url).searchParams.get("contestId")?.trim() || null;
  if (rawContestId && !UUID_RE.test(rawContestId)) {
    return Response.json({ ok: false, error: "Invalid contestId." }, { status: 400 });
  }

  const principal = await resolveCasPrincipal(request, { contestId: rawContestId });
  if (!principal) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }
  if (!(await areCasHashesAuthorized(principal, [hash]))) {
    return Response.json({ ok: false, error: "Forbidden: hash outside authorized contest scope." }, { status: 403 });
  }

  const cas = getLocalCasStore();
  const bytes = await cas.get(hash);
  if (!bytes) {
    return Response.json({ ok: false, error: "CAS object not found." }, { status: 404 });
  }

  return new Response(bufferToBodyView(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      ETag: `"${hash}"`,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
