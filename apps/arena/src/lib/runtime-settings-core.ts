// Pure runtime settings normalization, env-fallback resolution, and secret masking.
// Kept free of DB / Node crypto imports so it can be unit-tested and shared cleanly.

export const RUNTIME_SETTINGS_KV_KEY = "system:runtime-settings:v1";
export const INTEGRATION_SECRETS_KV_KEY = "system:integration-secrets:v1";

export type RuntimeSettingSource = "admin" | "env" | "default";

export type RuntimeSettingsStored = {
  /** Override for IDE_NATIVE_WORKER_POOL (`null` = inherit env/default). */
  ideNativeWorkerPool: boolean | null;
  /** Override for ALLOWLIST_ONLY (`null` = inherit env/default). */
  allowlistOnly: boolean | null;
  /** Override for REVIEWS_POLICY_SYNC_ENABLED (`null` = inherit env/default). */
  reviewsPolicySyncEnabled: boolean | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
};

export type IntegrationSecretsStored = {
  /** Encrypted Polygon API key (AES-256-GCM via APP_SECRET). */
  polygonApiKeyEnc: string | null;
  /** Encrypted Polygon API secret (AES-256-GCM via APP_SECRET). */
  polygonApiSecretEnc: string | null;
  /** Encrypted optional Discord alert webhook URL (AES-256-GCM via APP_SECRET). */
  discordAlertWebhookUrlEnc: string | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
};

export type MaskedSecretStatus = {
  configured: boolean;
  source: "admin" | "env" | "none";
  maskedHint: string | null;
  /** True if an encrypted admin value exists but could not be decrypted (e.g. APP_SECRET rotated). */
  decryptError?: boolean;
};

export type RuntimeSettingsEffective = {
  ideNativeWorkerPool: boolean;
  ideNativeWorkerPoolSource: RuntimeSettingSource;
  ideNativeWorkerPoolOverride: boolean | null;
  allowlistOnly: boolean;
  allowlistOnlySource: RuntimeSettingSource;
  allowlistOnlyOverride: boolean | null;
  reviewsPolicySyncEnabled: boolean;
  reviewsPolicySyncEnabledSource: RuntimeSettingSource;
  reviewsPolicySyncEnabledOverride: boolean | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type RuntimeEnvLike = Record<string, string | undefined>;

const DISCORD_WEBHOOK_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "canary.discord.com",
  "ptb.discord.com",
]);

const DISCORD_WEBHOOK_PATH_RE = /^\/api\/(?:v\d+\/)?webhooks\/\d{15,25}\/[A-Za-z0-9._-]{20,120}$/;

/** Strictly validate a Discord webhook URL to prevent SSRF to arbitrary origins. */
export function sanitizeDiscordWebhookUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed.length > 300 || /[\r\n\t\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

/** Return a non-reversible masked hint for UI display (never leaks short secrets). */
export function maskSecretHint(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (s.length < 10) return "••••••••";
  return `••••••${s.slice(-4)}`;
}

/** Parse a boolean env flag with explicit default. */
export function parseEnvBool(raw: string | undefined, defaultValue: boolean): { value: boolean; set: boolean } {
  const norm = raw?.trim().toLowerCase();
  if (!norm) return { value: defaultValue, set: false };
  if (norm === "0" || norm === "false" || norm === "off" || norm === "no") {
    return { value: false, set: true };
  }
  if (norm === "1" || norm === "true" || norm === "on" || norm === "yes") {
    return { value: true, set: true };
  }
  return { value: defaultValue, set: false };
}

export function emptyRuntimeSettingsStored(): RuntimeSettingsStored {
  return {
    ideNativeWorkerPool: null,
    allowlistOnly: null,
    reviewsPolicySyncEnabled: null,
    updatedAt: null,
    updatedBy: null,
  };
}

export function emptyIntegrationSecretsStored(): IntegrationSecretsStored {
  return {
    polygonApiKeyEnc: null,
    polygonApiSecretEnc: null,
    discordAlertWebhookUrlEnc: null,
    updatedAt: null,
    updatedBy: null,
  };
}

function readNullableBool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

function readNullableString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

export function parseRuntimeSettingsStored(raw: string | null | undefined): RuntimeSettingsStored {
  const base = emptyRuntimeSettingsStored();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
    return {
      ideNativeWorkerPool: readNullableBool(parsed.ideNativeWorkerPool),
      allowlistOnly: readNullableBool(parsed.allowlistOnly),
      reviewsPolicySyncEnabled: readNullableBool(parsed.reviewsPolicySyncEnabled),
      updatedAt: readNullableString(parsed.updatedAt),
      updatedBy: readNullableString(parsed.updatedBy),
    };
  } catch {
    return base;
  }
}

export function parseIntegrationSecretsStored(raw: string | null | undefined): IntegrationSecretsStored {
  const base = emptyIntegrationSecretsStored();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
    return {
      polygonApiKeyEnc: readNullableString(parsed.polygonApiKeyEnc),
      polygonApiSecretEnc: readNullableString(parsed.polygonApiSecretEnc),
      discordAlertWebhookUrlEnc: readNullableString(parsed.discordAlertWebhookUrlEnc),
      updatedAt: readNullableString(parsed.updatedAt),
      updatedBy: readNullableString(parsed.updatedBy),
    };
  } catch {
    return base;
  }
}

export function resolveRuntimeSettings(
  stored: RuntimeSettingsStored,
  env: RuntimeEnvLike = process.env,
): RuntimeSettingsEffective {
  const envNativePool = parseEnvBool(env.IDE_NATIVE_WORKER_POOL, true);
  const envAllowlistOnly = parseEnvBool(env.ALLOWLIST_ONLY, false);
  const envReviewsSync = parseEnvBool(env.REVIEWS_POLICY_SYNC_ENABLED, true);

  const ideNativeWorkerPool =
    stored.ideNativeWorkerPool !== null ? stored.ideNativeWorkerPool : envNativePool.value;
  const ideNativeWorkerPoolSource: RuntimeSettingSource =
    stored.ideNativeWorkerPool !== null ? "admin" : envNativePool.set ? "env" : "default";

  const allowlistOnly =
    stored.allowlistOnly !== null ? stored.allowlistOnly : envAllowlistOnly.value;
  const allowlistOnlySource: RuntimeSettingSource =
    stored.allowlistOnly !== null ? "admin" : envAllowlistOnly.set ? "env" : "default";

  const reviewsPolicySyncEnabled =
    stored.reviewsPolicySyncEnabled !== null
      ? stored.reviewsPolicySyncEnabled
      : envReviewsSync.value;
  const reviewsPolicySyncEnabledSource: RuntimeSettingSource =
    stored.reviewsPolicySyncEnabled !== null ? "admin" : envReviewsSync.set ? "env" : "default";

  return {
    ideNativeWorkerPool,
    ideNativeWorkerPoolSource,
    ideNativeWorkerPoolOverride: stored.ideNativeWorkerPool,
    allowlistOnly,
    allowlistOnlySource,
    allowlistOnlyOverride: stored.allowlistOnly,
    reviewsPolicySyncEnabled,
    reviewsPolicySyncEnabledSource,
    reviewsPolicySyncEnabledOverride: stored.reviewsPolicySyncEnabled,
    updatedAt: stored.updatedAt ?? null,
    updatedBy: stored.updatedBy ?? null,
  };
}
