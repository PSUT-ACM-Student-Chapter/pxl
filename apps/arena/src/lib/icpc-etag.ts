import { createHash } from "node:crypto";

/**
 * Compute a compact weak ETag (`W/"..."`) from any JSON-serializable payload.
 * Used by authenticated ICPC polling endpoints (`/state`, `/scoreboard`, `/clarifications`)
 * to return 0-byte `304 Not Modified` responses without public CDN caching.
 */
export function computeWeakEtag(payload: unknown): string {
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("base64url").slice(0, 22);
  return `W/"${digest}"`;
}

function stripWeakPrefix(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") || trimmed.startsWith("w/") ? trimmed.slice(2).trim() : trimmed;
}

/** RFC 9110 weak comparison for `If-None-Match` header against a candidate ETag. */
export function matchesIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (!headerValue) return false;
  const trimmed = headerValue.trim();
  if (!trimmed) return false;
  if (trimmed === "*") return true;
  const target = stripWeakPrefix(etag);
  return trimmed.split(",").some((part) => stripWeakPrefix(part) === target);
}

/**
 * Build a `200 OK` JSON response or a 0-byte `304 Not Modified` response with weak ETag
 * validation, `Cache-Control: private, no-cache`, and optional `X-Server-Now-Ms` clock sync.
 */
export function jsonWithEtag(
  request: Request,
  payload: unknown,
  opts: {
    cors?: Record<string, string>;
    hashPayload?: unknown;
    serverNowMs?: number;
    vary?: string;
  } = {},
): Response {
  const etag = computeWeakEtag(opts.hashPayload ?? payload);
  const headers: Record<string, string> = {
    ...(opts.cors ?? {}),
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: opts.vary ?? "Origin, Authorization, Cookie",
  };
  if (opts.serverNowMs !== undefined && Number.isFinite(opts.serverNowMs)) {
    headers["X-Server-Now-Ms"] = String(Math.round(opts.serverNowMs));
  }
  if (opts.cors && "Access-Control-Allow-Origin" in opts.cors) {
    const existingExpose = headers["Access-Control-Expose-Headers"];
    const exposeList = ["ETag", "X-Server-Now-Ms"];
    headers["Access-Control-Expose-Headers"] = existingExpose
      ? `${existingExpose}, ${exposeList.join(", ")}`
      : exposeList.join(", ");
  }

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  return Response.json(payload, { status: 200, headers });
}
