import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const STATEMENT_TOKEN_SCOPE = "pxl-icpc-statement-pdf-v1";
const DEFAULT_TOKEN_TTL_SEC = 8 * 3600; // 8 hours (covers a full 5h contest + buffer)

function resolveSigningSecret(overrideSecret?: string): string | null {
  const raw = (overrideSecret ?? process.env.APP_SECRET ?? process.env.SESSION_SECRET ?? "").trim();
  return raw.length >= 16 ? raw : null;
}

export type StatementPdfTokenPayload = {
  /** Contest UUID */
  c: string;
  /** Problem UUID or "booklet" for the merged contest Problemset PDF */
  p: string;
  /** Statement version string (problem statementVersion or booklet version hash) */
  v: string;
  /** Expiry unix timestamp (seconds) */
  exp: number;
};

function signPayloadEncoded(encodedPayload: string, secret: string): string {
  return createHmac("sha256", `${STATEMENT_TOKEN_SCOPE}:${secret}`)
    .update(encodedPayload)
    .digest("base64url");
}

/**
 * Mints a compact, unguessable, CDN-cacheable HMAC-SHA256 token for a post-kickoff PDF asset.
 * Returns null if no signing secret (`APP_SECRET` / `SESSION_SECRET`) is configured.
 */
export function mintStatementPdfToken(
  input: {
    contestId: string;
    target: string; // problemId or "booklet"
    version: string;
    ttlSec?: number;
    nowSec?: number;
  },
  overrideSecret?: string,
): string | null {
  const secret = resolveSigningSecret(overrideSecret);
  if (!secret) return null;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSec = Math.max(60, Math.min(24 * 3600, Math.floor(input.ttlSec ?? DEFAULT_TOKEN_TTL_SEC)));
  // Quantize expiry to 4-hour boundaries so all 300 teams share ONE immutable signed URL
  // across the entire 5-hour contest (zero periodic /state ETag churn & 100% CDN edge hit ratio).
  const rawExp = nowSec + ttlSec;
  const bucketSec = 4 * 3600;
  const quantizedExp = Math.ceil(rawExp / bucketSec) * bucketSec;

  const payload: StatementPdfTokenPayload = {
    c: input.contestId,
    p: input.target,
    v: input.version,
    exp: quantizedExp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayloadEncoded(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyStatementPdfToken(
  rawToken: string,
  expected: {
    contestId: string;
    target: string;
    version: string;
    nowSec?: number;
  },
  overrideSecret?: string,
): { ok: true; payload: StatementPdfTokenPayload } | { ok: false; reason: string } {
  const secret = resolveSigningSecret(overrideSecret);
  if (!secret) return { ok: false, reason: "signing_secret_missing" };

  const cleaned = rawToken.trim().replace(/\.pdf$/i, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== cleaned.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const encoded = cleaned.slice(0, dotIdx);
  const providedSig = cleaned.slice(dotIdx + 1);
  if (!encoded || !providedSig || encoded.length > 512 || providedSig.length > 128) {
    return { ok: false, reason: "malformed" };
  }

  const expectedSig = signPayloadEncoded(encoded, secret);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, reason: "invalid_signature" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, reason: "invalid_payload" };
  }
  const p = parsed as Partial<StatementPdfTokenPayload>;
  if (
    typeof p.c !== "string" ||
    typeof p.p !== "string" ||
    typeof p.v !== "string" ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp)
  ) {
    return { ok: false, reason: "invalid_payload" };
  }

  const nowSec = expected.nowSec ?? Math.floor(Date.now() / 1000);
  if (p.exp < nowSec) {
    return { ok: false, reason: "expired" };
  }
  if (p.c !== expected.contestId || p.p !== expected.target || p.v !== expected.version) {
    return { ok: false, reason: "scope_mismatch" };
  }

  return { ok: true, payload: p as StatementPdfTokenPayload };
}

export function buildSignedStatementPdfPath(slug: string, problemId: string, token: string): string {
  return `/api/icpc/${encodeURIComponent(slug)}/problems/${encodeURIComponent(problemId)}/statement-asset/${encodeURIComponent(token)}.pdf`;
}

export function buildSignedProblemsetPdfPath(slug: string, token: string): string {
  return `/api/icpc/${encodeURIComponent(slug)}/problemset-pdf/${encodeURIComponent(token)}.pdf`;
}

export type ByteRangeParseResult =
  | { kind: "none" }
  | { kind: "single"; start: number; end: number }
  | { kind: "unsatisfiable" };

/**
 * Parses a single RFC 9110 `Range: bytes=...` header for zero-copy HTTP 206 streaming.
 * Multi-range headers fall back to `{ kind: "none" }` (serve full 200 per RFC 9110 §14.2).
 */
export function parseByteRange(rangeHeader: string | null, totalLength: number): ByteRangeParseResult {
  if (!rangeHeader) return { kind: "none" };
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) return { kind: "none" };
  const spec = trimmed.slice(6).trim();
  if (!spec || spec.includes(",")) return { kind: "none" };
  if (totalLength <= 0) return { kind: "unsatisfiable" };

  const dashIdx = spec.indexOf("-");
  if (dashIdx < 0) return { kind: "unsatisfiable" };

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (startStr === "") {
    // Suffix byte range: `bytes=-500` -> last 500 bytes
    if (!/^\d+$/.test(endStr)) return { kind: "unsatisfiable" };
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { kind: "unsatisfiable" };
    const start = Math.max(0, totalLength - suffixLen);
    return { kind: "single", start, end: totalLength - 1 };
  }

  if (!/^\d+$/.test(startStr)) return { kind: "unsatisfiable" };
  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) {
    return { kind: "unsatisfiable" };
  }

  if (endStr === "") {
    return { kind: "single", start, end: totalLength - 1 };
  }
  if (!/^\d+$/.test(endStr)) return { kind: "unsatisfiable" };
  const rawEnd = Number.parseInt(endStr, 10);
  if (!Number.isFinite(rawEnd) || rawEnd < start) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "single", start, end: Math.min(rawEnd, totalLength - 1) };
}

/**
 * Builds a zero-copy PDF Response supporting `Accept-Ranges: bytes` and HTTP 206 Partial Content.
 */
export function buildPdfStreamResponse(
  request: Request,
  pdfBytes: Uint8Array,
  headers: Record<string, string>,
): Response {
  const total = pdfBytes.byteLength;
  const range = parseByteRange(request.headers.get("range"), total);
  if (range.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: {
        ...headers,
        "Cache-Control": "no-store",
        "Content-Range": `bytes */${total}`,
        "Accept-Ranges": "bytes",
      },
    });
  }
  if (range.kind === "single") {
    const slice = pdfBytes.subarray(range.start, range.end + 1);
    return new Response(slice as unknown as BodyInit, {
      status: 206,
      headers: {
        ...headers,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${range.start}-${range.end}/${total}`,
        "Content-Length": String(slice.byteLength),
      },
    });
  }
  return new Response(pdfBytes as unknown as BodyInit, {
    status: 200,
    headers: {
      ...headers,
      "Accept-Ranges": "bytes",
      "Content-Length": String(total),
    },
  });
}

export type BookletVersionProblemInput = {
  id: string;
  letter: string;
  title: string;
  statementPath: string | null;
  statementVersion: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  samples?: unknown;
};

export type BookletVersionContestInput = {
  title: string;
  startsAt: Date | null;
};

/**
 * Computes a deterministic 16-char hex version fingerprint across the contest metadata
 * and every problem's letter, title, statement version, and fallback samples.
 * Changes immediately whenever any problem PDF, title, order, or cover header changes.
 */
export function computeProblemsetBookletVersion(
  problems: ReadonlyArray<BookletVersionProblemInput>,
  contest?: BookletVersionContestInput,
): string {
  const h = createHash("sha256");
  if (contest) {
    h.update(`contest:${contest.title}:${contest.startsAt ? contest.startsAt.toISOString() : ""}|`);
  }
  for (const p of problems) {
    h.update(`${p.id}:${p.letter}:${p.title}:${p.statementVersion}:${p.statementPath ? "1" : "0"}`);
    if (!p.statementPath) {
      h.update(`:${p.timeLimitMs}:${p.memoryLimitMb}:${JSON.stringify(p.samples ?? [])}`);
    }
    h.update("|");
  }
  return h.digest("hex").slice(0, 16);
}
