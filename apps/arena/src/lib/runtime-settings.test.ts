import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decrypt, encrypt } from "./crypto";
import {
  emptyIntegrationSecretsStored,
  emptyRuntimeSettingsStored,
  maskSecretHint,
  parseEnvBool,
  parseIntegrationSecretsStored,
  parseRuntimeSettingsStored,
  resolveRuntimeSettings,
  sanitizeDiscordWebhookUrl,
} from "./runtime-settings-core";
import { evaluateSystemHealth, type SystemHealthFacts } from "./system-health-core";

process.env.APP_SECRET = "0123456789abcdef0123456789abcdef";

describe("runtime-settings-core", () => {
  it("resolves admin overrides over env vars over defaults", () => {
    const empty = emptyRuntimeSettingsStored();

    const fromDefaults = resolveRuntimeSettings(empty, {});
    assert.equal(fromDefaults.ideNativeWorkerPool, true);
    assert.equal(fromDefaults.ideNativeWorkerPoolSource, "default");
    assert.equal(fromDefaults.allowlistOnly, false);
    assert.equal(fromDefaults.allowlistOnlySource, "default");
    assert.equal(fromDefaults.reviewsPolicySyncEnabled, true);
    assert.equal(fromDefaults.reviewsPolicySyncEnabledSource, "default");

    const fromEnv = resolveRuntimeSettings(empty, {
      IDE_NATIVE_WORKER_POOL: "0",
      ALLOWLIST_ONLY: "1",
      REVIEWS_POLICY_SYNC_ENABLED: "0",
    });
    assert.equal(fromEnv.ideNativeWorkerPool, false);
    assert.equal(fromEnv.ideNativeWorkerPoolSource, "env");
    assert.equal(fromEnv.allowlistOnly, true);
    assert.equal(fromEnv.allowlistOnlySource, "env");
    assert.equal(fromEnv.reviewsPolicySyncEnabled, false);
    assert.equal(fromEnv.reviewsPolicySyncEnabledSource, "env");

    const fromAdmin = resolveRuntimeSettings(
      {
        ...empty,
        ideNativeWorkerPool: true,
        allowlistOnly: false,
        reviewsPolicySyncEnabled: true,
      },
      {
        IDE_NATIVE_WORKER_POOL: "0",
        ALLOWLIST_ONLY: "1",
        REVIEWS_POLICY_SYNC_ENABLED: "0",
      },
    );
    assert.equal(fromAdmin.ideNativeWorkerPool, true);
    assert.equal(fromAdmin.ideNativeWorkerPoolSource, "admin");
    assert.equal(fromAdmin.allowlistOnly, false);
    assert.equal(fromAdmin.allowlistOnlySource, "admin");
    assert.equal(fromAdmin.reviewsPolicySyncEnabled, true);
    assert.equal(fromAdmin.reviewsPolicySyncEnabledSource, "admin");
  });

  it("handles malformed KV JSON and parses separate runtime knobs & integration secrets cleanly", () => {
    assert.deepEqual(parseRuntimeSettingsStored("not-json"), emptyRuntimeSettingsStored());
    assert.deepEqual(parseRuntimeSettingsStored("[]"), emptyRuntimeSettingsStored());
    assert.deepEqual(parseIntegrationSecretsStored("not-json"), emptyIntegrationSecretsStored());

    const parsedKnobs = parseRuntimeSettingsStored(
      JSON.stringify({
        ideNativeWorkerPool: false,
        allowlistOnly: "invalid",
        reviewsPolicySyncEnabled: true,
      }),
    );
    assert.equal(parsedKnobs.ideNativeWorkerPool, false);
    assert.equal(parsedKnobs.allowlistOnly, null);
    assert.equal(parsedKnobs.reviewsPolicySyncEnabled, true);

    const parsedSecrets = parseIntegrationSecretsStored(
      JSON.stringify({
        polygonApiKeyEnc: "iv.tag.key",
        polygonApiSecretEnc: "iv.tag.sec",
        discordAlertWebhookUrlEnc: "",
      }),
    );
    assert.equal(parsedSecrets.polygonApiKeyEnc, "iv.tag.key");
    assert.equal(parsedSecrets.polygonApiSecretEnc, "iv.tag.sec");
    assert.equal(parsedSecrets.discordAlertWebhookUrlEnc, null);
  });

  it("strictly validates Discord webhook URLs and rejects SSRF origins", () => {
    const ok = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456";
    assert.equal(sanitizeDiscordWebhookUrl(`  ${ok}  `), ok);
    assert.equal(
      sanitizeDiscordWebhookUrl(
        "https://canary.discord.com/api/v10/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456",
      ),
      "https://canary.discord.com/api/v10/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456",
    );
    assert.equal(sanitizeDiscordWebhookUrl("http://discord.com/api/webhooks/123456789012345678/abcdef0123456789012345"), null);
    assert.equal(sanitizeDiscordWebhookUrl("https://evil.example.com/api/webhooks/123456789012345678/abcdef0123456789012345"), null);
    assert.equal(sanitizeDiscordWebhookUrl("https://discord.com/api/webhooks/short/bad"), null);
    assert.equal(sanitizeDiscordWebhookUrl("https://user:pass@discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456"), null);
    assert.equal(sanitizeDiscordWebhookUrl("https://127.0.0.1/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456"), null);
  });

  it("masks secrets safely and round-trips AES-256-GCM encryption via APP_SECRET", () => {
    assert.equal(maskSecretHint(""), null);
    assert.equal(maskSecretHint("short"), "••••••••");
    assert.equal(maskSecretHint("poly_key_1234567890"), "••••••7890");
    assert.equal(parseEnvBool("off", true).value, false);
    assert.equal(parseEnvBool("true", false).value, true);

    const enc = encrypt("secret-polygon-value");
    assert.ok(!enc.includes("secret-polygon-value"));
    assert.equal(decrypt(enc), "secret-polygon-value");
  });
});

function healthyFacts(overrides: Partial<SystemHealthFacts> = {}): SystemHealthFacts {
  return {
    isProd: true,
    dbOk: true,
    dbLatencyMs: 12,
    dbPoolMax: 25,
    appSecretOk: true,
    googleConfigured: true,
    googlePartial: false,
    nativePoolEnabled: true,
    onlineWorkers: { total: 2, ide: 1, official: 1, reference: 0 },
    pistonConfigured: false,
    ideTeamRunsPerHour: 90,
    ideGlobalRunsPerHour: 3600,
    discordBotConfigured: true,
    discordOAuthConfigured: true,
    discordOAuthPartial: false,
    discordWebhookConfigured: true,
    discordWebhookDecryptError: false,
    emailProviderConfigured: true,
    emailChannelEnabled: true,
    emailFromAddr: "PXL Arena <arena@psutacm.com>",
    emailLastError: null,
    polygonKeyConfigured: true,
    polygonSecretConfigured: true,
    polygonSource: "admin",
    polygonDecryptError: false,
    ssoSecretOk: true,
    analyticsSsoSecretOk: true,
    reviewsSyncEnabled: true,
    reviewsSyncConfigured: true,
    vapidConfigured: true,
    vapidPartial: false,
    cronSecretConfigured: true,
    lastSyncAtIso: new Date().toISOString(),
    lastSyncAgeMinutes: 15,
    ...overrides,
  };
}

describe("evaluateSystemHealth", () => {
  it("marks all 9 pillars ready when fully configured", () => {
    const snap = evaluateSystemHealth(healthyFacts());
    assert.equal(snap.items.length, 9);
    assert.equal(snap.counts.ready, 9);
    assert.equal(snap.counts.warning, 0);
    assert.equal(snap.counts.error, 0);
  });

  it("flags misconfigured / offline / decrypt-error pillars with actionable fix guidance", () => {
    const snap = evaluateSystemHealth(
      healthyFacts({
        dbOk: false,
        googleConfigured: false,
        googlePartial: true,
        onlineWorkers: { total: 0, ide: 0, official: 0, reference: 0 },
        polygonDecryptError: true,
        vapidConfigured: false,
        vapidPartial: true,
        cronSecretConfigured: false,
      }),
    );
    assert.equal(snap.counts.error, 6);
    for (const item of snap.items.filter((i) => i.status === "error")) {
      assert.ok(item.fixAction && item.fixAction.length > 10, `expected fixAction on ${item.id}`);
    }
  });

  it("classifies Piston fallback, paused Reviews push, half-configured Polygon, and webhook decrypt error accurately", () => {
    const snap = evaluateSystemHealth(
      healthyFacts({
        onlineWorkers: { total: 0, ide: 0, official: 0, reference: 0 },
        pistonConfigured: true,
        discordWebhookDecryptError: true,
        polygonKeyConfigured: true,
        polygonSecretConfigured: false,
        reviewsSyncEnabled: false,
      }),
    );
    const byId = new Map(snap.items.map((i) => [i.id, i]));
    assert.equal(byId.get("workers")?.status, "warning");
    assert.equal(byId.get("discord")?.status, "error");
    assert.equal(byId.get("discord")?.badge, "DECRYPT ERROR");
    assert.equal(byId.get("polygon")?.status, "error");
    assert.equal(byId.get("polygon")?.badge, "HALF-CONFIGURED");
    assert.equal(byId.get("policy_sync")?.status, "warning");
    assert.equal(byId.get("policy_sync")?.badge, "PUSH PAUSED");
  });

  it("keeps Contest IDE quota bounds aligned with ICPC_SCALING_BOUNDS", async () => {
    const { ICPC_SCALING_BOUNDS, DEFAULT_ICPC_SCALING_SETTINGS } = await import(
      "./icpc-scaling-settings-core"
    );
    assert.ok(
      DEFAULT_ICPC_SCALING_SETTINGS.ideTeamRunsPerHour >= ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.min &&
        DEFAULT_ICPC_SCALING_SETTINGS.ideTeamRunsPerHour <= ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.max,
    );
    assert.ok(
      DEFAULT_ICPC_SCALING_SETTINGS.ideGlobalRunsPerHour >= ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.min &&
        DEFAULT_ICPC_SCALING_SETTINGS.ideGlobalRunsPerHour <= ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.max,
    );
  });
});
