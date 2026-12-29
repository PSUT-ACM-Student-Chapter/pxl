import "server-only";
import { resolveBaseUrl, verifySameOriginRequest } from "@pxl/server/http";

/**
 * True when a state-changing request came from Arena's own pages. Browsers send
 * `Origin` on every POST; a missing or foreign one means another site (or a
 * script) is trying to act with the visitor's cookies. Server Actions get this
 * check from Next.js; plain route handlers need it themselves.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  const allowed = new Set<string>();
  const envOrigin = resolveBaseUrl({
    envUrl: process.env.NEXT_PUBLIC_APP_URL,
    fallback: "",
  });
  if (envOrigin) allowed.add(envOrigin);

  // Match the request's active Host (preferring reverse-proxy x-forwarded-host only when
  // NEXT_PUBLIC_APP_URL is unset or when x-forwarded-proto is supplied by the reverse proxy).
  const hasForwardedProto = Boolean(request.headers.get("x-forwarded-proto")?.trim());
  const hostHeaders =
    !envOrigin || hasForwardedProto
      ? request.headers
      : new Headers(request.headers.get("host") ? { host: request.headers.get("host")! } : undefined);

  const httpsHostOrigin = resolveBaseUrl({ headers: hostHeaders, nodeEnv: "production", fallback: "" });
  if (httpsHostOrigin) allowed.add(httpsHostOrigin);

  // Allow plain HTTP same-host requests in non-prod OR on LAN/direct-HTTP deployments where
  // the request itself arrived over HTTP (never upgraded via x-forwarded-proto: https).
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",").at(-1)?.trim().toLowerCase();
  const isHttpRequest =
    process.env.NODE_ENV !== "production" ||
    forwardedProto === "http" ||
    (!forwardedProto && request.url.startsWith("http://"));
  if (isHttpRequest) {
    const httpHostOrigin = resolveBaseUrl({ headers: hostHeaders, nodeEnv: "development", fallback: "" });
    if (httpHostOrigin) allowed.add(httpHostOrigin);
  }

  return verifySameOriginRequest(request, allowed).ok;
}
