// Same-origin reverse proxy for PostHog (/ingest/*).
// Routing through our own origin keeps CSP `connect-src 'self'` tight, avoids
// adblockers dropping metrics, and strips Arena session cookies before anything
// leaves our server.

import { readPostHogConfig, resolvePostHogProxyTarget } from "@/lib/posthog";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB cap to prevent OOM on large POSTs
const UPSTREAM_TIMEOUT_MS = 10_000;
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

async function readBoundedBody(request: Request): Promise<Uint8Array | "too-large"> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return "too-large";
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return "too-large";
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function proxyToPostHog(request: Request): Promise<Response> {
  const config = readPostHogConfig();
  if (!config) return new Response("Not found", { status: 404 });

  const incoming = new URL(request.url);
  const target = resolvePostHogProxyTarget(incoming.pathname, incoming.search, config.hosts);
  if (!target) return new Response("Bad request", { status: 400 });

  let body: BodyInit | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const raw = await readBoundedBody(request);
    if (raw === "too-large") return new Response("Payload too large", { status: 413 });
    body = raw as BodyInit;
  }

  const headers = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return new Response("Bad gateway", { status: 502 });
  }

  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    return new Response("Bad gateway", { status: 502 });
  }

  const responseHeaders = new Headers();
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const val = upstream.headers.get(name);
    if (val) responseHeaders.set(name, val);
  }

  return new Response(NULL_BODY_STATUSES.has(upstream.status) ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export async function GET(request: Request) {
  return proxyToPostHog(request);
}

export async function POST(request: Request) {
  return proxyToPostHog(request);
}
