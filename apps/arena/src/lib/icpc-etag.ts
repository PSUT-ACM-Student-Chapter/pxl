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

type EtagResponseOpts = {
  cors?: Record<string, string>;
  serverNowMs?: number;
  vary?: string;
};

function buildEtagHeaders(etag: string, opts: EtagResponseOpts): {
  headers: Record<string, string>;
  roundedNowMs: number | null;
} {
  const headers: Record<string, string> = {
    ...(opts.cors ?? {}),
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: opts.vary ?? "Origin, Authorization, Cookie",
  };
  const roundedNowMs =
    opts.serverNowMs !== undefined && Number.isFinite(opts.serverNowMs)
      ? Math.round(opts.serverNowMs)
      : null;
  if (roundedNowMs !== null) {
    headers["X-Server-Now-Ms"] = String(roundedNowMs);
  }
  if (opts.cors && "Access-Control-Allow-Origin" in opts.cors) {
    const existingExpose = headers["Access-Control-Expose-Headers"];
    const exposeList = ["ETag", "X-Server-Now-Ms"];
    headers["Access-Control-Expose-Headers"] = existingExpose
      ? `${existingExpose}, ${exposeList.join(", ")}`
      : exposeList.join(", ");
  }
  return { headers, roundedNowMs };
}

/**
 * Build a `200 OK` JSON response or a 0-byte `304 Not Modified` response with weak ETag
 * validation, `Cache-Control: private, no-cache`, and optional `X-Server-Now-Ms` clock sync.
 */
export function jsonWithEtag(
  request: Request,
  payload: unknown,
  opts: EtagResponseOpts & { hashPayload?: unknown } = {},
): Response {
  const etag = computeWeakEtag(opts.hashPayload ?? payload);
  const { headers } = buildEtagHeaders(etag, opts);

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  return Response.json(payload, { status: 200, headers });
}

export type PreSerializedEtagPayload = {
  etag: string;
  /** Full pre-serialized JSON object string (guaranteed free of a duplicate `serverNowMs` key). */
  jsonFull: string;
};

/**
 * Serialize a JSON object payload once and compute its weak ETag once so hot
 * polling routes (e.g., 300 teams polling `/scoreboard`) perform O(1) `304` checks
 * and zero per-request `JSON.stringify` / `SHA-256` work.
 */
export function buildPreSerializedEtagPayload(
  hashPayload: Record<string, unknown>,
): PreSerializedEtagPayload {
  const sanitized =
    "serverNowMs" in hashPayload
      ? Object.fromEntries(Object.entries(hashPayload).filter(([k]) => k !== "serverNowMs"))
      : hashPayload;
  const jsonFull = JSON.stringify(sanitized);
  const digest = createHash("sha256").update(jsonFull).digest("base64url").slice(0, 22);
  return {
    etag: `W/"${digest}"`,
    jsonFull,
  };
}

/**
 * Serve a pre-serialized JSON object with weak ETag validation and optional
 * `serverNowMs` injection without re-running `JSON.stringify` or `SHA-256`.
 */
export function preSerializedJsonWithEtag(
  request: Request,
  pre: PreSerializedEtagPayload,
  opts: EtagResponseOpts = {},
): Response {
  const { headers, roundedNowMs } = buildEtagHeaders(pre.etag, opts);

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), pre.etag)) {
    return new Response(null, { status: 304, headers });
  }

  let body = pre.jsonFull;
  if (roundedNowMs !== null && pre.jsonFull.startsWith("{")) {
    const rest = pre.jsonFull.slice(1);
    body =
      rest === "}"
        ? `{"serverNowMs":${roundedNowMs}}`
        : `{"serverNowMs":${roundedNowMs},${rest}`;
  }

  return new Response(body, {
    status: 200,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}
