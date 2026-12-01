/**
 * Whether this deployment is the hosted dev site (e.g. dev.arena.psutacm.com),
 * as opposed to production or localhost.
 *
 * Checks explicit APP_ENV / VERCEL_ENV first, then falls back to the configured
 * NEXT_PUBLIC_APP_URL hostname. Local development (localhost / NODE_ENV=development)
 * returns false unless APP_ENV is explicitly set (useful for previewing the dev UI).
 */
export function isDevSite(env: Record<string, string | undefined> = process.env): boolean {
  const appEnv = env.APP_ENV?.trim().toLowerCase();
  if (appEnv === "production" || appEnv === "prod") return false;
  if (appEnv === "dev" || appEnv === "development" || appEnv === "preview" || appEnv === "staging") {
    return true;
  }
  if (env.VERCEL_ENV === "preview") return true;

  const url = env.NEXT_PUBLIC_APP_URL?.trim();
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host.startsWith("dev.") || host.startsWith("staging.")) return true;
    } catch {
      // Ignore malformed URLs.
    }
  }
  return false;
}
