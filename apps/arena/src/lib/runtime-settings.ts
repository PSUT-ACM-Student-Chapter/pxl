import "server-only";
import { decrypt, encrypt } from "./crypto";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { getKv, setKv } from "./kv";
import {
  emptyIntegrationSecretsStored,
  emptyRuntimeSettingsStored,
  INTEGRATION_SECRETS_KV_KEY,
  maskSecretHint,
  parseIntegrationSecretsStored,
  parseRuntimeSettingsStored,
  resolveRuntimeSettings,
  RUNTIME_SETTINGS_KV_KEY,
  sanitizeDiscordWebhookUrl,
  type IntegrationSecretsStored,
  type MaskedSecretStatus,
  type RuntimeSettingsEffective,
  type RuntimeSettingsStored,
} from "./runtime-settings-core";

export * from "./runtime-settings-core";

const RUNTIME_CACHE_TTL_MS = 15_000;
const runtimeStoredCache = getGlobalTtlCache<RuntimeSettingsStored>("system:runtime-settings", 4);
const secretsStoredCache = getGlobalTtlCache<IntegrationSecretsStored>("system:integration-secrets", 4);

const globalRuntime = globalThis as typeof globalThis & {
  __pxlRuntimeStoredSnapshot?: RuntimeSettingsStored;
  __pxlRuntimeWriteSeq?: number;
  __pxlSecretsWriteSeq?: number;
};

function currentWriteSeq(): number {
  return globalRuntime.__pxlRuntimeWriteSeq ?? 0;
}

function bumpWriteSeq(): number {
  const next = currentWriteSeq() + 1;
  globalRuntime.__pxlRuntimeWriteSeq = next;
  return next;
}

function currentSecretsSeq(): number {
  return globalRuntime.__pxlSecretsWriteSeq ?? 0;
}

function bumpSecretsSeq(): number {
  const next = currentSecretsSeq() + 1;
  globalRuntime.__pxlSecretsWriteSeq = next;
  return next;
}

async function loadRuntimeSettingsStored(): Promise<RuntimeSettingsStored> {
  const seqBefore = currentWriteSeq();
  const key = `runtime:w${seqBefore}`;
  const stored = await runtimeStoredCache.getOrLoad(key, RUNTIME_CACHE_TTL_MS, async () => {
    const raw = await getKv(RUNTIME_SETTINGS_KV_KEY);
    return parseRuntimeSettingsStored(raw);
  });
  if (currentWriteSeq() === seqBefore) {
    globalRuntime.__pxlRuntimeStoredSnapshot = stored;
    return stored;
  }
  return globalRuntime.__pxlRuntimeStoredSnapshot ?? stored;
}

async function loadIntegrationSecretsStored(): Promise<IntegrationSecretsStored> {
  const seqBefore = currentSecretsSeq();
  const key = `secrets:w${seqBefore}`;
  return secretsStoredCache.getOrLoad(key, RUNTIME_CACHE_TTL_MS, async () => {
    const raw = await getKv(INTEGRATION_SECRETS_KV_KEY);
    return parseIntegrationSecretsStored(raw);
  });
}

function safeDecrypt(cipher: string | null | undefined): { value: string | null; failed: boolean } {
  if (!cipher) return { value: null, failed: false };
  try {
    const plain = decrypt(cipher).trim();
    return { value: plain || null, failed: false };
  } catch {
    return { value: null, failed: true };
  }
}

/** Load live runtime settings from KV (15s singleflight cache) with env-var fallback. */
export async function getRuntimeSettings(): Promise<RuntimeSettingsEffective> {
  const stored = await loadRuntimeSettingsStored();
  return resolveRuntimeSettings(stored, process.env);
}

/** Synchronous snapshot for hot sync paths (falls back to env/defaults before first DB load). */
export function getRuntimeSettingsSync(): RuntimeSettingsEffective {
  const stored = globalRuntime.__pxlRuntimeStoredSnapshot ?? emptyRuntimeSettingsStored();
  return resolveRuntimeSettings(stored, process.env);
}

/** Live ALLOWLIST_ONLY check (DB admin override → ALLOWLIST_ONLY env var → false). */
export async function isAllowlistOnlyEnabled(): Promise<boolean> {
  const settings = await getRuntimeSettings().catch(() => getRuntimeSettingsSync());
  return settings.allowlistOnly;
}

/** Live REVIEWS_POLICY_SYNC_ENABLED check (DB admin override → env var → true). */
export async function isReviewsPolicySyncEnabled(): Promise<boolean> {
  const settings = await getRuntimeSettings().catch(() => getRuntimeSettingsSync());
  return settings.reviewsPolicySyncEnabled;
}

/** Live IDE_NATIVE_WORKER_POOL check (DB admin override → env var → true). */
export async function isNativeIdeWorkerPoolLiveEnabled(): Promise<boolean> {
  const settings = await getRuntimeSettings().catch(() => getRuntimeSettingsSync());
  return settings.ideNativeWorkerPool;
}

/** Return masked integration credential statuses safe to render in `/admin` (never returns secrets). */
export async function getMaskedIntegrationSecrets(): Promise<{
  polygonKey: MaskedSecretStatus;
  polygonSecret: MaskedSecretStatus;
  discordAlertWebhook: MaskedSecretStatus;
}> {
  const stored = await loadIntegrationSecretsStored();

  // Keep Polygon key/secret source coherent: if either half is saved in admin KV, report both from admin DB.
  const hasAdminPolygon = Boolean(stored.polygonApiKeyEnc || stored.polygonApiSecretEnc);
  let polygonKey: MaskedSecretStatus;
  let polygonSecret: MaskedSecretStatus;
  if (hasAdminPolygon) {
    const decKey = safeDecrypt(stored.polygonApiKeyEnc);
    const decSecret = safeDecrypt(stored.polygonApiSecretEnc);
    polygonKey = decKey.value
      ? { configured: true, source: "admin", maskedHint: maskSecretHint(decKey.value) }
      : decKey.failed
        ? { configured: false, source: "admin", maskedHint: null, decryptError: true }
        : { configured: false, source: "none", maskedHint: null };
    polygonSecret = decSecret.value
      ? { configured: true, source: "admin", maskedHint: maskSecretHint(decSecret.value) }
      : decSecret.failed
        ? { configured: false, source: "admin", maskedHint: null, decryptError: true }
        : { configured: false, source: "none", maskedHint: null };
  } else {
    const envKey = process.env.POLYGON_API_KEY?.trim() || "";
    const envSecret = process.env.POLYGON_API_SECRET?.trim() || "";
    polygonKey = envKey
      ? { configured: true, source: "env", maskedHint: maskSecretHint(envKey) }
      : { configured: false, source: "none", maskedHint: null };
    polygonSecret = envSecret
      ? { configured: true, source: "env", maskedHint: maskSecretHint(envSecret) }
      : { configured: false, source: "none", maskedHint: null };
  }

  const decWebhook = safeDecrypt(stored.discordAlertWebhookUrlEnc);
  const envWebhook = sanitizeDiscordWebhookUrl(process.env.DISCORD_ALERTS_WEBHOOK);
  const discordAlertWebhook: MaskedSecretStatus = decWebhook.value
    ? { configured: true, source: "admin", maskedHint: maskSecretHint(decWebhook.value) }
    : decWebhook.failed
      ? { configured: false, source: "admin", maskedHint: null, decryptError: true }
      : envWebhook
        ? { configured: true, source: "env", maskedHint: maskSecretHint(envWebhook) }
        : { configured: false, source: "none", maskedHint: null };

  return { polygonKey, polygonSecret, discordAlertWebhook };
}

/** Resolve server-side Polygon credentials (encrypted admin KV first, then POLYGON_API_KEY/SECRET env). */
export async function resolveServerPolygonCreds(): Promise<{ apiKey: string; apiSecret: string } | null> {
  const stored = await loadIntegrationSecretsStored().catch(() => emptyIntegrationSecretsStored());
  const decKey = safeDecrypt(stored.polygonApiKeyEnc).value;
  const decSecret = safeDecrypt(stored.polygonApiSecretEnc).value;
  if (decKey && decSecret) {
    return { apiKey: decKey, apiSecret: decSecret };
  }
  const envKey = process.env.POLYGON_API_KEY?.trim() || "";
  const envSecret = process.env.POLYGON_API_SECRET?.trim() || "";
  if (envKey && envSecret) {
    return { apiKey: envKey, apiSecret: envSecret };
  }
  return null;
}

/** Resolve server-side Discord alert webhook URL (encrypted admin KV first, then DISCORD_ALERTS_WEBHOOK env). */
export async function resolveServerDiscordAlertWebhook(): Promise<string | null> {
  const stored = await loadIntegrationSecretsStored().catch(() => emptyIntegrationSecretsStored());
  const dec = safeDecrypt(stored.discordAlertWebhookUrlEnc).value;
  const cleanDec = sanitizeDiscordWebhookUrl(dec);
  if (cleanDec) return cleanDec;
  return sanitizeDiscordWebhookUrl(process.env.DISCORD_ALERTS_WEBHOOK);
}

/** Update live runtime boolean knobs without touching encrypted integration credentials. */
export async function saveRuntimeKnobs(
  patch: {
    ideNativeWorkerPool?: boolean | null;
    allowlistOnly?: boolean | null;
    reviewsPolicySyncEnabled?: boolean | null;
  },
  updatedBy: string,
): Promise<RuntimeSettingsEffective> {
  // Always read uncached KV right before writing so concurrent saves never clobber sibling fields.
  const current = parseRuntimeSettingsStored(await getKv(RUNTIME_SETTINGS_KV_KEY));
  const next: RuntimeSettingsStored = {
    ...current,
    ...(patch.ideNativeWorkerPool !== undefined ? { ideNativeWorkerPool: patch.ideNativeWorkerPool } : {}),
    ...(patch.allowlistOnly !== undefined ? { allowlistOnly: patch.allowlistOnly } : {}),
    ...(patch.reviewsPolicySyncEnabled !== undefined
      ? { reviewsPolicySyncEnabled: patch.reviewsPolicySyncEnabled }
      : {}),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  await setKv(RUNTIME_SETTINGS_KV_KEY, JSON.stringify(next));
  bumpWriteSeq();
  globalRuntime.__pxlRuntimeStoredSnapshot = next;
  runtimeStoredCache.clear();
  return resolveRuntimeSettings(next, process.env);
}

/** Save or clear encrypted integration credentials in a dedicated KV key (encrypted at rest via APP_SECRET). */
export async function saveEncryptedIntegrationCredentials(
  patch: {
    polygonApiKey?: string | null;
    polygonApiSecret?: string | null;
    discordAlertWebhookUrl?: string | null;
  },
  updatedBy: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const current = parseIntegrationSecretsStored(await getKv(INTEGRATION_SECRETS_KV_KEY));
  const next: IntegrationSecretsStored = {
    ...current,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  // Validate inputs first before encrypting.
  const updatingPolyKey = typeof patch.polygonApiKey === "string";
  const updatingPolySecret = typeof patch.polygonApiSecret === "string";
  const hasExistingValidKey = Boolean(safeDecrypt(current.polygonApiKeyEnc).value);
  const hasExistingValidSecret = Boolean(safeDecrypt(current.polygonApiSecretEnc).value);

  if (updatingPolyKey && !updatingPolySecret && !hasExistingValidSecret) {
    return {
      ok: false,
      error: "Provide both Polygon API Key and Secret when setting an admin Polygon override.",
    };
  }
  if (updatingPolySecret && !updatingPolyKey && !hasExistingValidKey) {
    return {
      ok: false,
      error: "Provide both Polygon API Key and Secret when setting an admin Polygon override.",
    };
  }

  let cleanPolyKey: string | null | undefined = undefined;
  if (patch.polygonApiKey !== undefined) {
    if (patch.polygonApiKey === null) {
      cleanPolyKey = null;
    } else {
      const trimmed = patch.polygonApiKey.trim();
      if (trimmed.length < 8 || trimmed.length > 200) {
        return { ok: false, error: "Polygon API key must be between 8 and 200 characters." };
      }
      cleanPolyKey = trimmed;
    }
  }

  let cleanPolySecret: string | null | undefined = undefined;
  if (patch.polygonApiSecret !== undefined) {
    if (patch.polygonApiSecret === null) {
      cleanPolySecret = null;
    } else {
      const trimmed = patch.polygonApiSecret.trim();
      if (trimmed.length < 8 || trimmed.length > 200) {
        return { ok: false, error: "Polygon API secret must be between 8 and 200 characters." };
      }
      cleanPolySecret = trimmed;
    }
  }

  let cleanWebhookUrl: string | null | undefined = undefined;
  if (patch.discordAlertWebhookUrl !== undefined) {
    if (patch.discordAlertWebhookUrl === null) {
      cleanWebhookUrl = null;
    } else {
      const validated = sanitizeDiscordWebhookUrl(patch.discordAlertWebhookUrl);
      if (!validated) {
        return {
          ok: false,
          error: "Discord alert webhook URL must be a valid https://discord.com/api/webhooks/<id>/<token> URL.",
        };
      }
      cleanWebhookUrl = validated;
    }
  }

  try {
    if (cleanPolyKey !== undefined) {
      next.polygonApiKeyEnc = cleanPolyKey === null ? null : encrypt(cleanPolyKey);
    }
    if (cleanPolySecret !== undefined) {
      next.polygonApiSecretEnc = cleanPolySecret === null ? null : encrypt(cleanPolySecret);
    }
    if (cleanWebhookUrl !== undefined) {
      next.discordAlertWebhookUrlEnc = cleanWebhookUrl === null ? null : encrypt(cleanWebhookUrl);
    }
    await setKv(INTEGRATION_SECRETS_KV_KEY, JSON.stringify(next));
    bumpSecretsSeq();
    secretsStoredCache.clear();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.message.includes("APP_SECRET")
          ? "APP_SECRET must be at least 32 characters before saving encrypted credentials."
          : "Could not encrypt and save credentials.",
    };
  }
}
