// Shared CORS helpers for Arena endpoints called by the standalone PXL IDE
// (ide.psutacm.com in production, localhost in development).

const ORIGINS = (process.env.PUBLIC_IDE_ORIGINS ?? "https://ide.psutacm.com")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export function resolveAllowedIdeOrigin(origin: string | null): string | null {
  if (!origin) return null;
  const canonical = ORIGINS.find((allowed) => allowed === origin);
  if (canonical) return canonical;
  if (process.env.NODE_ENV !== "production") {
    const match = /^http:\/\/localhost:(\d{1,5})$/.exec(origin);
    if (match) return `http://localhost:${match[1]}`;
  }
  return null;
}

export function isAllowedIdeOrigin(origin: string | null): origin is string {
  return resolveAllowedIdeOrigin(origin) !== null;
}

export function ideCorsHeaders(
  origin: string | null,
  methods = "GET, POST, OPTIONS",
  opts?: { credentials?: boolean; noStore?: boolean },
): Record<string, string> {
  const base: Record<string, string> = {
    ...(opts?.noStore ? { "Cache-Control": "no-store" } : {}),
    Vary: "Origin",
  };
  const canonical = resolveAllowedIdeOrigin(origin);
  if (!canonical) return base;
  return {
    "Access-Control-Allow-Origin": canonical,
    ...(opts?.credentials ? { "Access-Control-Allow-Credentials": "true" } : {}),
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "content-type, content-encoding, authorization, if-none-match",
    "Access-Control-Max-Age": "86400",
    ...base,
  };
}

export function ideOptionsResponse(
  request: Request,
  methods = "GET, POST, OPTIONS",
  opts?: { credentials?: boolean; noStore?: boolean },
) {
  const origin = request.headers.get("origin");
  return new Response(null, { status: isAllowedIdeOrigin(origin) ? 204 : 403, headers: ideCorsHeaders(origin, methods, opts) });
}
