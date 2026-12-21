// Typed, zero-dependency Codeforces Polygon API client (SHA-512 signed requests).
// Used server-side so the VPS pulls Linux Full problem packages directly from
// polygon.codeforces.com without routing 200+ MB archives through the organizer's browser.

import crypto from "node:crypto";
import { open, rm } from "node:fs/promises";

const POLYGON_API_BASE = "https://polygon.codeforces.com/api";
const POLYGON_USER_AGENT = "PXL-Arena-PolygonSync/1.0";
const DEFAULT_RETRY_DELAYS_MS = [1_000, 2_500] as const;

export type PolygonCreds = {
  apiKey: string;
  apiSecret: string;
  /** Optional Polygon contest/problem PIN code for PIN-protected problems. */
  pin?: string;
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

export type PolygonDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number | null;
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
  const trimmedPin = creds.pin?.trim();

  const merged: Record<string, string | number> = {
    ...params,
    apiKey: creds.apiKey,
    time: String(timeSec),
  };
  if (trimmedPin && !("pin" in merged)) {
    merged.pin = trimmedPin;
  }

  const pairs: Array<[string, string]> = Object.entries(merged).map(([k, v]) => [k, String(v)]);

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

const RETRYABLE_HTTP_STATUS = new Set([429, 500, 502, 503, 504]);
const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ERR_STREAM_PREMATURE_CLOSE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError") return false;
  const code = (err as Error & { cause?: { code?: string }; code?: string }).cause?.code ??
    (err as Error & { code?: string }).code;
  if (code && TRANSIENT_NETWORK_CODES.has(code)) return true;
  return /terminated|premature close|socket hang up/i.test(err.message);
}

function isRetryablePolygonComment(comment: string | undefined): boolean {
  if (!comment) return false;
  return /call limit exceeded|too many requests|temporarily unavailable|try again later|server is busy/i.test(comment);
}

function parseRetryAfterMs(res: Response, fallbackMs: number): number {
  const raw = res.headers.get("retry-after");
  if (!raw) return fallbackMs;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(10_000, Math.max(fallbackMs, Math.round(secs * 1000)));
  }
  return fallbackMs;
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function combineSignals(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  return AbortSignal.any([timeoutSignal, externalSignal]);
}

async function callPolygonJson<T>(
  methodName: string,
  params: Record<string, string | number>,
  creds: PolygonCreds,
  opts?: { timeoutMs?: number; retryDelaysMs?: readonly number[]; signal?: AbortSignal },
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? 25_000;
  const retryDelaysMs = opts?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < retryDelaysMs.length;
    try {
      const res = await fetch(`${POLYGON_API_BASE}/${methodName}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": POLYGON_USER_AGENT,
        },
        body: signPolygonParams(methodName, params, creds),
        signal: combineSignals(timeoutMs, opts?.signal),
      });

      const data = (await res.json().catch(() => null)) as
        | { status: "OK"; result: T }
        | { status: "FAILED"; comment?: string }
        | null;

      if (res.ok && data && data.status === "OK") {
        return data.result;
      }

      const comment = data && "comment" in data && data.comment ? data.comment : undefined;
      if (canRetry && (RETRYABLE_HTTP_STATUS.has(res.status) || isRetryablePolygonComment(comment))) {
        const waitMs = parseRetryAfterMs(res, retryDelaysMs[attempt]);
        await sleepWithAbort(waitMs, opts?.signal);
        continue;
      }

      throw new PolygonApiError(`Polygon ${methodName} failed: ${comment ?? `HTTP ${res.status}`}`, res.status || 502);
    } catch (err) {
      if (err instanceof PolygonApiError) throw err;
      if (canRetry && !opts?.signal?.aborted && isTransientNetworkError(err)) {
        await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
        continue;
      }
      throw err;
    }
  }
}

/** Returns `{ "A": PolygonProblemSummary, "B": ... }` for a Polygon Contest ID. */
export async function listPolygonContestProblems(
  contestId: number,
  creds: PolygonCreds,
  opts?: { retryDelaysMs?: readonly number[]; signal?: AbortSignal },
): Promise<Array<{ letter: string; problem: PolygonProblemSummary }>> {
  const result = await callPolygonJson<Record<string, PolygonProblemSummary>>(
    "contest.problems",
    { contestId },
    creds,
    opts,
  );
  return Object.entries(result)
    .map(([index, problem]) => ({ letter: index.trim().toUpperCase(), problem }))
    .sort((a, b) => a.letter.localeCompare(b.letter, undefined, { numeric: true }));
}

export async function listPolygonProblemPackages(
  problemId: number,
  creds: PolygonCreds,
  opts?: { retryDelaysMs?: readonly number[]; signal?: AbortSignal },
): Promise<PolygonPackageInfo[]> {
  return callPolygonJson<PolygonPackageInfo[]>("problem.packages", { problemId }, creds, opts);
}

export const MAX_POLYGON_DOWNLOAD_BYTES = 200 * 1024 * 1024; // 200 MB server-side cap

async function writeAllToHandle(fh: Awaited<ReturnType<typeof open>>, buf: Uint8Array): Promise<void> {
  let pos = 0;
  while (pos < buf.byteLength) {
    const { bytesWritten } = await fh.write(buf, pos, buf.byteLength - pos);
    if (bytesWritten === 0) {
      throw new Error("Short write while saving Polygon package to disk");
    }
    pos += bytesWritten;
  }
}

async function openPolygonPackageStream(
  problemId: number,
  packageId: number,
  creds: PolygonCreds,
  opts: { timeoutMs: number; maxBytes: number; signal?: AbortSignal },
): Promise<
  | { kind: "ok"; res: Response; totalBytes: number | null }
  | { kind: "retry"; waitMs: number }
> {
  const { timeoutMs, maxBytes, signal } = opts;
  const maxMb = Math.round(maxBytes / (1024 * 1024));
  const res = await fetch(`${POLYGON_API_BASE}/problem.package`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": POLYGON_USER_AGENT,
    },
    body: signPolygonParams("problem.package", { problemId, packageId, type: "linux" }, creds),
    signal: combineSignals(timeoutMs, signal),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let comment: string | undefined;
    try {
      const parsed = JSON.parse(text) as { comment?: string };
      if (parsed?.comment) comment = parsed.comment;
    } catch {
      // non-JSON error body
    }
    if (RETRYABLE_HTTP_STATUS.has(res.status) || isRetryablePolygonComment(comment)) {
      return { kind: "retry", waitMs: parseRetryAfterMs(res, 0) };
    }
    throw new PolygonApiError(`Polygon package download failed: ${comment ?? `HTTP ${res.status}`}`, res.status);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const errJson = (await res.json().catch(() => null)) as { comment?: string } | null;
    if (isRetryablePolygonComment(errJson?.comment)) {
      return { kind: "retry", waitMs: 0 };
    }
    throw new PolygonApiError(
      `Polygon package download failed: ${errJson?.comment ?? "unexpected JSON response"}`,
      400,
    );
  }

  const rawLen = Number(res.headers.get("content-length") ?? "0");
  const totalBytes = Number.isFinite(rawLen) && rawLen > 0 ? rawLen : null;
  if (totalBytes !== null && totalBytes > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new PolygonApiError(
      `Polygon package is ${(totalBytes / (1024 * 1024)).toFixed(1)} MB (exceeds ${maxMb} MB server cap).`,
      413,
    );
  }

  return { kind: "ok", res, totalBytes };
}

/**
 * Streams a built Linux (Full) problem `.zip` directly from Polygon to a file on disk,
 * keeping peak server RAM under ~1 MB even for 200 MB archives and retrying both
 * rate limits/5xx responses and mid-stream socket disconnects.
 */
export async function downloadPolygonLinuxPackageToFile(
  problemId: number,
  packageId: number,
  creds: PolygonCreds,
  destPath: string,
  opts?: {
    timeoutMs?: number;
    maxBytes?: number;
    onProgress?: (progress: PolygonDownloadProgress) => void;
    retryDelaysMs?: readonly number[];
    signal?: AbortSignal;
  },
): Promise<{ bytes: number }> {
  const timeoutMs = opts?.timeoutMs ?? 180_000;
  const maxBytes = opts?.maxBytes ?? MAX_POLYGON_DOWNLOAD_BYTES;
  const retryDelaysMs = opts?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const maxMb = Math.round(maxBytes / (1024 * 1024));

  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < retryDelaysMs.length;
    await rm(destPath, { force: true }).catch(() => {});

    try {
      const opened = await openPolygonPackageStream(problemId, packageId, creds, {
        timeoutMs,
        maxBytes,
        signal: opts?.signal,
      });
      if (opened.kind === "retry") {
        if (canRetry) {
          await sleepWithAbort(Math.max(opened.waitMs, retryDelaysMs[attempt]), opts?.signal);
          continue;
        }
        throw new PolygonApiError("Polygon package download failed: transient upstream error or rate limit.", 502);
      }

      const { res, totalBytes } = opened;
      const fh = await open(destPath, "w");
      let total = 0;
      let lastReportAt = 0;
      try {
        if (!res.body) {
          const ab = await res.arrayBuffer();
          if (ab.byteLength > maxBytes) {
            throw new PolygonApiError(`Polygon package exceeds ${maxMb} MB server cap.`, 413);
          }
          const buf = new Uint8Array(ab);
          if (buf.byteLength > 0) {
            await writeAllToHandle(fh, buf);
            total = buf.byteLength;
          }
        } else {
          const reader = res.body.getReader();
          let streamFinished = false;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                streamFinished = true;
                break;
              }
              if (!value || value.byteLength === 0) continue;
              total += value.byteLength;
              if (total > maxBytes) {
                throw new PolygonApiError(`Polygon package exceeds ${maxMb} MB server cap.`, 413);
              }
              await writeAllToHandle(fh, value);
              const now = Date.now();
              if (opts?.onProgress && now - lastReportAt >= 350) {
                lastReportAt = now;
                opts.onProgress({ downloadedBytes: total, totalBytes });
              }
            }
          } finally {
            if (!streamFinished) {
              await reader.cancel().catch(() => {});
            }
            reader.releaseLock();
          }
        }
      } finally {
        await fh.close().catch(() => {});
      }

      if (total === 0) {
        await rm(destPath, { force: true }).catch(() => {});
        if (canRetry) {
          await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
          continue;
        }
        throw new PolygonApiError("Polygon returned an empty package archive.", 502);
      }

      opts?.onProgress?.({ downloadedBytes: total, totalBytes: totalBytes ?? total });
      return { bytes: total };
    } catch (err) {
      await rm(destPath, { force: true }).catch(() => {});
      if (err instanceof PolygonApiError) throw err;
      if (canRetry && !opts?.signal?.aborted && isTransientNetworkError(err)) {
        await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
        continue;
      }
      throw err;
    }
  }
}

/** Downloads a built Linux (Full) problem `.zip` directly from Polygon into memory. */
export async function downloadPolygonLinuxPackage(
  problemId: number,
  packageId: number,
  creds: PolygonCreds,
  timeoutMs = 120_000,
  opts?: { retryDelaysMs?: readonly number[]; signal?: AbortSignal },
): Promise<Uint8Array> {
  const retryDelaysMs = opts?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < retryDelaysMs.length;
    try {
      const opened = await openPolygonPackageStream(problemId, packageId, creds, {
        timeoutMs,
        maxBytes: MAX_POLYGON_DOWNLOAD_BYTES,
        signal: opts?.signal,
      });
      if (opened.kind === "retry") {
        if (canRetry) {
          await sleepWithAbort(Math.max(opened.waitMs, retryDelaysMs[attempt]), opts?.signal);
          continue;
        }
        throw new PolygonApiError("Polygon package download failed: transient upstream error or rate limit.", 502);
      }

      const { res } = opened;
      if (!res.body) {
        const ab = await res.arrayBuffer();
        if (ab.byteLength > MAX_POLYGON_DOWNLOAD_BYTES) {
          throw new PolygonApiError("Polygon package exceeds 200 MB server cap.", 413);
        }
        if (ab.byteLength === 0) {
          if (canRetry) {
            await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
            continue;
          }
          throw new PolygonApiError("Polygon returned an empty package archive.", 502);
        }
        return new Uint8Array(ab);
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      let streamFinished = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            streamFinished = true;
            break;
          }
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_POLYGON_DOWNLOAD_BYTES) {
            throw new PolygonApiError("Polygon package exceeds 200 MB server cap.", 413);
          }
          chunks.push(value);
        }
      } finally {
        if (!streamFinished) {
          await reader.cancel().catch(() => {});
        }
        reader.releaseLock();
      }
      if (total === 0) {
        if (canRetry) {
          await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
          continue;
        }
        throw new PolygonApiError("Polygon returned an empty package archive.", 502);
      }
      if (chunks.length === 1) {
        return chunks[0];
      }
      const merged = Buffer.concat(chunks, total);
      chunks.length = 0;
      return merged;
    } catch (err) {
      if (err instanceof PolygonApiError) throw err;
      if (canRetry && !opts?.signal?.aborted && isTransientNetworkError(err)) {
        await sleepWithAbort(retryDelaysMs[attempt], opts?.signal);
        continue;
      }
      throw err;
    }
  }
}
