export type DbEnv = {
  APP_ENV?: string;
  PREVIEW_DATABASE_URL?: string;
  DATABASE_URL?: string;
  [key: string]: string | undefined;
};

function isPreviewEnv(env: DbEnv): boolean {
  return env.APP_ENV?.trim().toLowerCase() === "preview";
}

function rawAnalyticsDatabaseUrl(env: DbEnv): string | undefined {
  return (isPreviewEnv(env) ? env.PREVIEW_DATABASE_URL : env.DATABASE_URL)?.trim() || undefined;
}

/**
 * Resolve the Postgres URL for PXL Analytics.
 * Preview deployments must use PREVIEW_DATABASE_URL and never fall back to DATABASE_URL.
 */
export function resolveAnalyticsDatabaseUrl(env: DbEnv = process.env): string {
  const url = rawAnalyticsDatabaseUrl(env);
  if (!url) {
    throw new Error(
      isPreviewEnv(env)
        ? "PREVIEW_DATABASE_URL is not set — refusing to use the production database in a preview."
        : "DATABASE_URL is not set for PXL Analytics.",
    );
  }
  return url;
}

export function isAnalyticsDatabaseConfigured(env: DbEnv = process.env): boolean {
  return Boolean(rawAnalyticsDatabaseUrl(env));
}
