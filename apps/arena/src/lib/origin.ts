import "server-only";

/**
 * True when a state-changing request came from Arena's own pages. Browsers send
 * `Origin` on every POST; a missing or foreign one means another site (or a
 * script) is trying to act with the visitor's cookies. Server Actions get this
 * check from Next.js; plain route handlers need it themselves.
 */
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
