/**
 * Whether this deployment is a hosted dev environment (as opposed to
 * production or localhost).
 *
 * Uses existing env vars: explicit APP_ENV ("dev" / "preview"), or
 * NEXT_PUBLIC_APP_URL whose hostname starts with "dev-".
 */
export function isDevSite(env: Record<string, string | undefined> = process.env): boolean {
  const appEnv = env.APP_ENV?.trim().toLowerCase();
  if (appEnv === "production" || appEnv === "prod") return false;
  if (appEnv === "dev" || appEnv === "preview") return true;

  const url = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!url) return false;
  try {
    return new URL(url).hostname.toLowerCase().startsWith("dev-");
  } catch {
    return false;
  }
}
