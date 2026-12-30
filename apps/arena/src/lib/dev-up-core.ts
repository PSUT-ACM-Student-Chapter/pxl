export const DEFAULT_LOCAL_DATABASE_URL =
  "postgres://postgres:postgres@localhost:5434/postgres";

export const DEFAULT_DEV_ADMIN_EMAIL = "admin@seed.local";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const FORBIDDEN_ENV_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.trim().toLowerCase());
}

/** Redact credentials from a raw URL string before placing it in logs or errors. */
export function redactUrlCredentials(rawUrl: string): string {
  const schemeEnd = rawUrl.indexOf("://");
  const atIdx = rawUrl.lastIndexOf("@");
  if (schemeEnd !== -1 && atIdx > schemeEnd + 2) {
    return `${rawUrl.slice(0, schemeEnd + 3)}<redacted>${rawUrl.slice(atIdx)}`;
  }
  return rawUrl;
}

export type SafeLocalDatabaseTarget = {
  url: string;
  host: string;
  bindHost: string;
  port: number;
  pgliteDir: string;
};

/**
 * Validates that `DATABASE_URL` points strictly to a local loopback Postgres/PGlite host
 * (including any `?host=` / `?hostaddr=` libpq query overrides) and that `NODE_ENV` is not
 * `"production"`. Throws a descriptive, credential-safe error otherwise so `npm run dev:up`
 * and `npm run db:seed` can never touch a staging or production database.
 */
export function parseSafeLocalDatabaseUrl(
  rawUrl: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): SafeLocalDatabaseTarget {
  if (nodeEnv?.trim().toLowerCase() === "production") {
    throw new Error("Refusing to touch local dev database when NODE_ENV=production.");
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid DATABASE_URL: "${redactUrlCredentials(trimmed)}".`);
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `Refusing unsupported DATABASE_URL protocol "${parsed.protocol}". Expected postgres:// or postgresql://.`,
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!isLocalHostname(host)) {
    throw new Error(
      `Refusing to touch non-local database host "${host}". Point DATABASE_URL at local PGlite (localhost:5434).`,
    );
  }
  for (const [k, v] of parsed.searchParams.entries()) {
    const key = k.toLowerCase();
    if (key === "host" || key === "hostaddr") {
      for (const part of v.split(",")) {
        if (!isLocalHostname(part)) {
          throw new Error(
            `Refusing non-local DATABASE_URL query parameter "${key}=${part}".`,
          );
        }
      }
    }
  }
  const port = parsed.port ? Number(parsed.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in DATABASE_URL: "${parsed.port}".`);
  }
  const normalizedHost = host === "[::1]" ? "::1" : host;
  const bindHost = normalizedHost === "localhost" ? "127.0.0.1" : normalizedHost;
  const pgliteDir = port === 5434 ? ".pglite" : `.pglite-${port}`;
  return { url: trimmed, host: normalizedHost, bindHost, port, pgliteDir };
}

/**
 * Validates the full merged environment before running `dev:up`:
 * - blocks `NODE_ENV=production`
 * - blocks `APP_ENV=preview` (which diverts `src/db/index.ts` to `PREVIEW_DATABASE_URL`)
 * - blocks non-local libpq `PGHOST` / `PGHOSTADDR` overrides
 * - validates `DATABASE_URL` via `parseSafeLocalDatabaseUrl`
 */
export function assertSafeLocalDevEnv(
  env: Record<string, string | undefined>,
): SafeLocalDatabaseTarget {
  if (env.NODE_ENV?.trim().toLowerCase() === "production") {
    throw new Error("Refusing to run dev:up when NODE_ENV=production.");
  }
  if (env.APP_ENV?.trim().toLowerCase() === "preview") {
    throw new Error(
      "Refusing to run dev:up when APP_ENV=preview (unset APP_ENV so Arena uses local PGlite instead of PREVIEW_DATABASE_URL).",
    );
  }
  for (const key of ["PGHOST", "PGHOSTADDR"] as const) {
    const val = env[key]?.trim();
    if (val) {
      for (const part of val.split(",")) {
        if (!isLocalHostname(part)) {
          throw new Error(
            `Refusing non-local ${key}="${part}". Unset ${key} or point it at localhost.`,
          );
        }
      }
    }
  }
  return parseSafeLocalDatabaseUrl(env.DATABASE_URL || DEFAULT_LOCAL_DATABASE_URL, env.NODE_ENV);
}

/** Parse a `.env` / `.env.local` file into a null-prototype dictionary without mutating `process.env`. */
export function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || FORBIDDEN_ENV_KEYS.has(key)) continue;
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/** Generate a safe default `.env.local` for local PGlite Arena development. */
export function buildLocalEnvFileContent(appSecret: string): string {
  const cleanSecret = appSecret.trim();
  if (cleanSecret.length < 32 || /[\r\n]/.test(cleanSecret)) {
    throw new Error("APP_SECRET must be at least 32 single-line characters.");
  }
  return [
    "# Auto-generated by `npm run dev:up` for local PGlite development.",
    "# Safe to customize; never point DATABASE_URL at a staging or production host.",
    `DATABASE_URL=${DEFAULT_LOCAL_DATABASE_URL}`,
    `APP_SECRET=${cleanSecret}`,
    "DEV_LOGIN=1",
    `ADMIN_EMAILS=${DEFAULT_DEV_ADMIN_EMAIL}`,
    "IDE_LOCAL_RUNNER=1",
    "",
  ].join("\n");
}

export type DevUpCliOptions = {
  forceSeed: boolean;
  skipSeed: boolean;
  nextArgs: string[];
  port: number;
};

/** Separate `dev:up` flags (`--seed`, `--no-seed`) from passthrough `next dev` arguments. */
export function parseDevUpArgs(argv: readonly string[]): DevUpCliOptions {
  let forceSeed = false;
  let skipSeed = false;
  let port = 3000;
  const nextArgs: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--seed") {
      forceSeed = true;
      continue;
    }
    if (arg === "--no-seed") {
      skipSeed = true;
      continue;
    }
    nextArgs.push(arg);

    if ((arg === "-p" || arg === "--port") && i + 1 < argv.length) {
      const candidate = Number(argv[i + 1]);
      if (Number.isInteger(candidate) && candidate >= 1 && candidate <= 65535) {
        port = candidate;
      }
    } else if (arg.startsWith("--port=")) {
      const candidate = Number(arg.slice("--port=".length));
      if (Number.isInteger(candidate) && candidate >= 1 && candidate <= 65535) {
        port = candidate;
      }
    }
  }

  return { forceSeed, skipSeed, nextArgs, port };
}

export function shouldRunSeed(opts: {
  markerExists: boolean;
  forceSeed: boolean;
  skipSeed: boolean;
}): boolean {
  if (opts.skipSeed) return false;
  return opts.forceSeed || !opts.markerExists;
}
