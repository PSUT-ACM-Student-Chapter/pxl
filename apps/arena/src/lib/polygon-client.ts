// Typed, zero-dependency Codeforces Polygon API client (SHA-512 signed requests).
// Used server-side so the VPS pulls Linux Full problem packages directly from
// polygon.codeforces.com without routing 200+ MB archives through the organizer's browser.

import crypto from "node:crypto";

const POLYGON_API_BASE = "https://polygon.codeforces.com/api";

export type PolygonCreds = {
  apiKey: string;
  apiSecret: string;
};

export type PolygonProblemSummary = {
  id: number;
  owner: string;
  name: string;
  deleted: boolean;
  revision: number;
  latestPackage?: number;
  modified: boolean;
};

export type PolygonPackageInfo = {
  id: number;
  revision: number;
  creationTimeSeconds: number;
  state: "PENDING" | "RUNNING" | "READY" | "FAILED" | string;
  comment?: string;
  type: "standard" | "linux" | "windows" | string;
};

export class PolygonApiError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "PolygonApiError";
    this.status = status;
  }
}

/**
 * Computes the Codeforces Polygon `apiSig` parameter:
 * `<6-char rand>` + sha512(`<rand>/<methodName>?<sorted k=v joined by &>#<apiSecret>`).
 */
export function signPolygonParams(
  methodName: string,
  params: Record<string, string | number>,
  creds: PolygonCreds,
  opts?: { rand?: string; timeSec?: number },
): URLSearchParams {
  const rand = opts?.rand ?? crypto.randomBytes(3).toString("hex");
  const timeSec = opts?.timeSec ?? Math.floor(Date.now() / 1000);

  const pairs: Array<[string, string]> = Object.entries({
    ...params,
    apiKey: creds.apiKey,
    time: String(timeSec),
  }).map(([k, v]) => [k, String(v)]);

  // Polygon requires lexicographical sort by key, then by value.
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));

  const query = pairs.map(([k, v]) => `${k}=${v}`).join("&");
  const toHash = `${rand}/${methodName}?${query}#${creds.apiSecret}`;
  const hash = crypto.createHash("sha512").update(toHash, "utf8").digest("hex");

  const body = new URLSearchParams();
  for (const [k, v] of pairs) body.append(k, v);
  body.append("apiSig", `${rand}${hash}`);
  return body;
}

/** Picks the newest READY Linux (Full) package from a Polygon `problem.packages` list. */
export function pickLatestReadyLinuxPackage(packages: readonly PolygonPackageInfo[]): PolygonPackageInfo | null {
  const readyLinux = packages.filter(
    (p) => String(p.state).toUpperCase() === "READY" && String(p.type).toLowerCase() === "linux",
  );
  if (readyLinux.length === 0) return null;
  readyLinux.sort((a, b) => b.revision - a.revision || b.id - a.id);
  return readyLinux[0];
}

const RETRYABLE_HTTP_STATUS = new Set([502, 503, 504]);
const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError") return false;
  const code = (err as Error & { cause?: { code?: string }; code?: string }).cause?.code ??
    (err as Error & { code?: string }).code;
  return Boolean(code && TRANSIENT_NETWORK_CODES.has(code));
}

async function fetchWithTransientRetry(
  url: string,
  initFactory: () => RequestInit,
  retryDelayMs = 1_500,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, initFactory());
      if (RETRYABLE_HTTP_STATUS.has(res.status) && attempt < 1) {
        await res.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      return res;
    } catch (err) {
      if (attempt < 1 && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      throw err;
    }
  }
}

async function callPolygonJson<T>(
  methodName: string,
  params: Record<string, string | number>,
  creds: PolygonCreds,
  timeoutMs = 20_000,
): Promise<T> {
  const res = await fetchWithTransientRetry(`${POLYGON_API_BASE}/${methodName}`, () => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: signPolygonParams(methodName, params, creds),
    signal: AbortSignal.timeout(timeoutMs),
  }));

  const data = (await res.json().catch(() => null)) as
    | { status: "OK"; result: T }
    | { status: "FAILED"; comment?: string }
    | null;

  if (!res.ok || !data || data.status !== "OK") {
    const comment = data && "comment" in data && data.comment ? data.comment : `HTTP ${res.status}`;
    throw new PolygonApiError(`Polygon ${methodName} failed: ${comment}`, res.status || 502);
  }
  return data.result;
}

/** Returns `{ "A": PolygonProblemSummary, "B": ... }` for a Polygon Contest ID. */
export async function listPolygonContestProblems(
  contestId: number,
  creds: PolygonCreds,
): Promise<Array<{ letter: string; problem: PolygonProblemSummary }>> {
  const result = await callPolygonJson<Record<string, PolygonProblemSummary>>(
    "contest.problems",
    { contestId },
    creds,
  );
  return Object.entries(result)
    .map(([index, problem]) => ({ letter: index.trim().toUpperCase(), problem }))
    .sort((a, b) => a.letter.localeCompare(b.letter, undefined, { numeric: true }));
}

export async function listPolygonProblemPackages(
  problemId: number,
  creds: PolygonCreds,
): Promise<PolygonPackageInfo[]> {
  return callPolygonJson<PolygonPackageInfo[]>("problem.packages", { problemId }, creds);
}

const MAX_POLYGON_DOWNLOAD_BYTES = 200 * 1024 * 1024; // 200 MB server-side cap

/** Downloads a built Linux (Full) problem `.zip` directly from Polygon. */
export async function downloadPolygonLinuxPackage(
  problemId: number,
  packageId: number,
  creds: PolygonCreds,
  timeoutMs = 120_000,
): Promise<Uint8Array> {
  const res = await fetchWithTransientRetry(`${POLYGON_API_BASE}/problem.package`, () => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: signPolygonParams("problem.package", { problemId, packageId, type: "linux" }, creds),
    signal: AbortSignal.timeout(timeoutMs),
  }));

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let comment = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { comment?: string };
      if (parsed?.comment) comment = parsed.comment;
    } catch {
      // non-JSON error body
    }
    throw new PolygonApiError(`Polygon package download failed: ${comment}`, res.status);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const errJson = (await res.json().catch(() => null)) as { comment?: string } | null;
    throw new PolygonApiError(
      `Polygon package download failed: ${errJson?.comment ?? "unexpected JSON response"}`,
      400,
    );
  }

  const contentLen = Number(res.headers.get("content-length") ?? "0");
  if (contentLen > MAX_POLYGON_DOWNLOAD_BYTES) {
    throw new PolygonApiError(
      `Polygon package is ${(contentLen / (1024 * 1024)).toFixed(1)} MB (exceeds 200 MB server cap).`,
      413,
    );
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_POLYGON_DOWNLOAD_BYTES) {
      throw new PolygonApiError("Polygon package exceeds 200 MB server cap.", 413);
    }
    return new Uint8Array(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_POLYGON_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => {});
        throw new PolygonApiError("Polygon package exceeds 200 MB server cap.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const merged = Buffer.concat(chunks, total);
  chunks.length = 0;
  return merged;
}
