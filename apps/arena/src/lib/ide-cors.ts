// Shared CORS helpers for Arena endpoints called by the standalone PXL IDE
// (ide.psutacm.com in production, localhost in development).

const ORIGINS = (process.env.PUBLIC_IDE_ORIGINS ?? "https://ide.psutacm.com")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export function isAllowedIdeOrigin(origin: string | null): origin is string {
  return Boolean(origin) && (ORIGINS.includes(origin!) || (process.env.NODE_ENV !== "production" && /^http:\/\/localhost:\d+$/.test(origin!)));
}

export function ideCorsHeaders(origin: string | null, methods = "GET, POST, OPTIONS"): Record<string, string> {
  if (!isAllowedIdeOrigin(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "content-type, content-encoding, authorization, if-none-match",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function ideOptionsResponse(request: Request, methods = "GET, POST, OPTIONS") {
  const origin = request.headers.get("origin");
  return new Response(null, { status: isAllowedIdeOrigin(origin) ? 204 : 403, headers: ideCorsHeaders(origin, methods) });
}
