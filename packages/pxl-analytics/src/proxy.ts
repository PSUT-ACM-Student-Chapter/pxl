// Reusable Next.js App Router same-origin reverse proxy for PostHog (`/ingest/[...path]`).
// Keeps CSP `connect-src 'self'` tight, prevents adblockers from dropping metrics,
// bounds POST payloads & read time to protect shared VPS memory, and strips app session cookies.

import { readPostHogConfig, resolvePostHogProxyTarget } from "./config";

const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB cap to prevent OOM on large POSTs
const DEFAULT_BODY_READ_TIMEOUT_MS = 5_000;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const FORWARD_REQUEST_HEADERS = [
  "content-type",
  "content-encoding",
  "accept",
  "user-agent",
  "if-none-match",
  "if-modified-since",
] as const;

const FORWARD_RESPONSE_HEADERS = ["content-type", "cache-control", "etag", "vary"] as const;

export type PostHogProxyOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  maxBodyBytes?: number;
  bodyReadTimeoutMs?: number;
  upstreamTimeoutMs?: number;
};

async function readBoundedBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array | "too-large" | "aborted" | "timeout"> {
  const safeMax = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : DEFAULT_MAX_BODY_BYTES;
  const safeTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : DEFAULT_BODY_READ_TIMEOUT_MS;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > safeMax) return "too-large";
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      void reader.cancel().catch(() => {});
      resolve("timeout");
    }, safeTimeout);
  });

  try {
    for (;;) {
      const next = await Promise.race([reader.read(), timeoutPromise]);
      if (next === "timeout" || timedOut) return "timeout";
      if (next.done) break;
      if (!next.value) continue;
      total += next.value.byteLength;
      if (total > safeMax) {
        await reader.cancel().catch(() => {});
        return "too-large";
      }
      chunks.push(next.value);
    }
  } catch {
    return timedOut ? "timeout" : "aborted";
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    reader.releaseLock();
  }

  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Proxy a single incoming `/ingest/*` request to the configured PostHog upstream origin. */
export async function proxyToPostHog(
  request: Request,
  opts: PostHogProxyOptions = {},
): Promise<Response> {
  const config = readPostHogConfig(opts.env);
  if (!config) return new Response("Not found", { status: 404 });

  const incoming = new URL(request.url);
  const target = resolvePostHogProxyTarget(incoming.pathname, incoming.search, config.hosts);
  if (!target) return new Response("Bad request", { status: 400 });

  const maxBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const bodyTimeoutMs = opts.bodyReadTimeoutMs ?? DEFAULT_BODY_READ_TIMEOUT_MS;
  const timeoutMs = opts.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const fetchImpl = opts.fetchImpl ?? fetch;

  let body: BodyInit | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const raw = await readBoundedBody(request, maxBytes, bodyTimeoutMs);
    if (raw === "too-large") return new Response("Payload too large", { status: 413 });
    if (raw === "timeout") return new Response("Request timeout", { status: 408 });
    if (raw === "aborted") return new Response("Client aborted request body", { status: 400 });
    body = raw as BodyInit;
  }

  const headers = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  let upstream: Response;
  try {
    upstream = await fetchImpl(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return new Response("Bad gateway", { status: 502 });
  }

  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    await upstream.body?.cancel().catch(() => {});
    return new Response("Bad gateway", { status: 502 });
  }

  const responseHeaders = new Headers();
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const val = upstream.headers.get(name);
    if (val) responseHeaders.set(name, val);
  }

  if (NULL_BODY_STATUSES.has(upstream.status)) {
    await upstream.body?.cancel().catch(() => {});
    return new Response(null, { status: upstream.status, headers: responseHeaders });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

/** Create GET and POST Next.js route handlers for `/ingest/[...path]/route.ts`. */
export function createPostHogProxyHandlers(opts: PostHogProxyOptions = {}) {
  return {
    GET: (request: Request) => proxyToPostHog(request, opts),
    POST: (request: Request) => proxyToPostHog(request, opts),
  };
}
