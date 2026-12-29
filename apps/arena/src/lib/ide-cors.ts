import { buildCorsHeaders, resolveAllowedCorsOrigin } from "@pxl/auth/server";

// Shared CORS helpers for Arena endpoints called by the standalone PXL IDE
// (ide.psutacm.com in production, localhost in development).

export function resolveAllowedIdeOrigin(origin: string | null): string | null {
  return resolveAllowedCorsOrigin(origin, {
    extraOriginsCsv: process.env.PUBLIC_IDE_ORIGINS ?? "https://ide.psutacm.com",
    allowExplicitHttp: true,
  });
}

export function isAllowedIdeOrigin(origin: string | null): origin is string {
  return resolveAllowedIdeOrigin(origin) !== null;
}

export function ideCorsHeaders(
  origin: string | null,
  methods = "GET, POST, OPTIONS",
  opts?: { credentials?: boolean; noStore?: boolean; allowHeaders?: string },
): Record<string, string> {
  return buildCorsHeaders(resolveAllowedIdeOrigin(origin), {
    methods,
    credentials: opts?.credentials,
    allowHeaders: opts?.allowHeaders ?? "content-type, content-encoding, authorization, if-none-match",
    maxAge: 86400,
    cacheControl: opts?.noStore ? "no-store" : undefined,
  });
}

export function ideOptionsResponse(
  request: Request,
  methods = "GET, POST, OPTIONS",
  opts?: { credentials?: boolean; noStore?: boolean; allowHeaders?: string },
) {
  const origin = request.headers.get("origin");
  return new Response(null, {
    status: isAllowedIdeOrigin(origin) ? 204 : 403,
    headers: ideCorsHeaders(origin, methods, opts),
  });
}
