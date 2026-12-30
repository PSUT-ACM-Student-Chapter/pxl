import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { clusterNodes, db, getDatabasePoolMax, judgeWorkers } from "@/db";
import { discordConfigured } from "./discord";
import { emailConfigured, emailFrom } from "./email";
import { googleConfigured } from "./google";
import { getIcpcScalingSettings } from "./icpc-scaling-settings";
import { WORKER_OFFLINE_AFTER_MS } from "./icpc-worker-policy";
import { getKv } from "./kv";
import { getNotifyConfig } from "./notify";
import {
  analyticsPolicySecret,
  isReviewsPolicyTargetConfigured,
  pushPolicyToReviewsBestEffort,
  reviewsPolicySecret,
} from "./policy-sync";
import {
  getMaskedIntegrationSecrets,
  getRuntimeSettings,
  resolveServerDiscordAlertWebhook,
} from "./runtime-settings";
import { lastSyncAt } from "./sync";
import {
  evaluateSystemHealth,
  type PingServiceId,
  type SystemHealthSnapshot,
} from "./system-health-core";
import { pushConfigured } from "./web-push";

export * from "./system-health-core";

/** Collect live facts from Postgres, KV, worker heartbeats, and env vars for the health checklist. */
export async function collectSystemHealthSnapshot(): Promise<SystemHealthSnapshot> {
  const dbStart = Date.now();
  const freshCutoffIso = new Date(Date.now() - WORKER_OFFLINE_AFTER_MS).toISOString();

  const [
    dbRes,
    workerRows,
    runtimeSettings,
    scalingSettings,
    secrets,
    notifyCfg,
    lastSync,
    lastEmailError,
  ] = await Promise.all([
    db
      .execute(sql`select 1`)
      .then(() => ({ ok: true as const, latencyMs: Date.now() - dbStart }))
      .catch(() => ({ ok: false as const, latencyMs: null })),
    // Mirror countEligibleOnlineWorkers(["ide", "official", "reference"], null) exactly:
    // only active global (unscoped) worker nodes currently online within WORKER_OFFLINE_AFTER_MS.
    db
      .select({ pool: judgeWorkers.pool })
      .from(judgeWorkers)
      .innerJoin(clusterNodes, eq(judgeWorkers.nodeId, clusterNodes.nodeId))
      .where(
        and(
          eq(clusterNodes.role, "worker"),
          eq(clusterNodes.status, "active"),
          eq(judgeWorkers.status, "online"),
          inArray(judgeWorkers.pool, ["ide", "official", "reference"]),
          sql`${judgeWorkers.lastSeenAt} >= ${freshCutoffIso}::timestamptz`,
          isNull(clusterNodes.scopedContestId),
        ),
      )
      .catch(() => []),
    getRuntimeSettings().catch(() => null),
    getIcpcScalingSettings().catch(() => null),
    getMaskedIntegrationSecrets().catch(() => null),
    getNotifyConfig().catch(() => null),
    lastSyncAt().catch(() => null),
    getKv("email:last-error").catch(() => null),
  ]);

  let ide = 0;
  let official = 0;
  let reference = 0;
  for (const row of workerRows) {
    if (row.pool === "ide") ide++;
    else if (row.pool === "reference") reference++;
    else if (row.pool === "official") official++;
  }

  const googleId = Boolean(process.env.GOOGLE_CLIENT_ID?.trim());
  const googleSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
  const discordClientId = Boolean(process.env.DISCORD_CLIENT_ID?.trim());
  const discordClientSecret = Boolean(process.env.DISCORD_CLIENT_SECRET?.trim());
  const vapidPub = Boolean(
    (process.env.VAPID_PUBLIC_KEY || process.env["NEXT_PUBLIC_VAPID_PUBLIC_KEY"])?.trim(),
  );
  const vapidPriv = Boolean(process.env.VAPID_PRIVATE_KEY?.trim());
  const appSecretOk = (process.env.APP_SECRET?.trim().length ?? 0) >= 32;
  const lastSyncAgeMinutes = lastSync ? Math.max(0, Math.round((Date.now() - lastSync.getTime()) / 60_000)) : null;

  return evaluateSystemHealth({
    isProd: process.env.NODE_ENV === "production",
    dbOk: dbRes.ok,
    dbLatencyMs: dbRes.latencyMs,
    dbPoolMax: getDatabasePoolMax(),
    appSecretOk,
    googleConfigured: googleConfigured(),
    googlePartial: googleId !== googleSecret,
    nativePoolEnabled: runtimeSettings?.ideNativeWorkerPool ?? true,
    onlineWorkers: { total: ide + official + reference, ide, official, reference },
    pistonConfigured: Boolean(process.env.IDE_RUNNER_URL?.trim()),
    ideTeamRunsPerHour: scalingSettings?.ideTeamRunsPerHour ?? 90,
    ideGlobalRunsPerHour: scalingSettings?.ideGlobalRunsPerHour ?? 3600,
    discordBotConfigured: discordConfigured(),
    discordOAuthConfigured: discordClientId && discordClientSecret,
    discordOAuthPartial: discordClientId !== discordClientSecret,
    discordWebhookConfigured: Boolean(secrets?.discordAlertWebhook.configured),
    discordWebhookDecryptError: Boolean(secrets?.discordAlertWebhook.decryptError),
    emailProviderConfigured: emailConfigured(),
    emailChannelEnabled: notifyCfg?.channels.email ?? true,
    emailFromAddr: emailFrom(),
    emailLastError: lastEmailError?.trim() || null,
    polygonKeyConfigured: Boolean(secrets?.polygonKey.configured),
    polygonSecretConfigured: Boolean(secrets?.polygonSecret.configured),
    polygonSource:
      secrets?.polygonKey.source === "admin" || secrets?.polygonSecret.source === "admin"
        ? "admin"
        : secrets?.polygonKey.source === "env"
          ? "env"
          : "none",
    polygonDecryptError: Boolean(secrets?.polygonKey.decryptError || secrets?.polygonSecret.decryptError),
    ssoSecretOk: Boolean(reviewsPolicySecret()),
    analyticsSsoSecretOk: Boolean(analyticsPolicySecret()),
    reviewsSyncEnabled: runtimeSettings?.reviewsPolicySyncEnabled ?? true,
    reviewsSyncConfigured: isReviewsPolicyTargetConfigured(),
    vapidConfigured: pushConfigured(),
    vapidPartial: vapidPub !== vapidPriv,
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    lastSyncAtIso: lastSync ? lastSync.toISOString() : null,
    lastSyncAgeMinutes,
  });
}

/**
 * Safe live connectivity ping for an integration (strict 5s timeout, redirect: "error", zero leaked secrets).
 * Reused by `/admin -> System -> Setup & Health` and the Semester Handover Wizard (#650).
 */
export async function runIntegrationLivePing(
  service: PingServiceId,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;

  try {
    if (service === "postgres") {
      await db.execute(sql`select 1`);
      return { ok: true, latencyMs: elapsed(), message: `Postgres responded in ${elapsed()} ms.` };
    }

    if (service === "discord_bot") {
      const token = process.env.DISCORD_BOT_TOKEN?.trim();
      if (!token) return { ok: false, latencyMs: elapsed(), message: "DISCORD_BOT_TOKEN is not set." };
      const res = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bot ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, latencyMs: elapsed(), message: `Discord API returned HTTP ${res.status}.` };
      }
      const bot = (await res.json().catch(() => null)) as { username?: string } | null;
      return {
        ok: true,
        latencyMs: elapsed(),
        message: `Connected as @${bot?.username ?? "PXL Bot"} (${elapsed()} ms).`,
      };
    }

    if (service === "discord_webhook") {
      const webhookUrl = await resolveServerDiscordAlertWebhook();
      if (!webhookUrl) {
        return { ok: false, latencyMs: elapsed(), message: "No valid Discord alert webhook URL configured." };
      }
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: "✅ **PXL Arena System Health Test** — Discord alert webhook is connected and working.",
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      });
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok) {
        return { ok: false, latencyMs: elapsed(), message: `Discord webhook returned HTTP ${res.status}.` };
      }
      return { ok: true, latencyMs: elapsed(), message: `Test alert delivered to Discord (${elapsed()} ms).` };
    }

    if (service === "resend") {
      const key = process.env.RESEND_API_KEY?.trim();
      if (!key) return { ok: false, latencyMs: elapsed(), message: "RESEND_API_KEY is not set." };
      const apiBase = (process.env.EMAIL_API_BASE?.trim() || "https://api.resend.com").replace(/\/+$/, "");
      const res = await fetch(`${apiBase}/domains`, {
        headers: { Authorization: `Bearer ${key}` },
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return { ok: false, latencyMs: elapsed(), message: `Resend API returned HTTP ${res.status}.` };
      }
      const body = (await res.json().catch(() => null)) as { data?: Array<{ name?: string; status?: string }> } | null;
      const verified = (body?.data ?? []).filter((d) => d.status === "verified").length;
      return {
        ok: true,
        latencyMs: elapsed(),
        message: `Resend API reachable (${verified} verified domain${verified === 1 ? "" : "s"}, ${elapsed()} ms).`,
      };
    }

    if (service === "reviews_policy") {
      const res = await pushPolicyToReviewsBestEffort();
      if (!res.ok) {
        return { ok: false, latencyMs: elapsed(), message: res.error };
      }
      return {
        ok: true,
        latencyMs: elapsed(),
        message: `Synced policy v${res.version} to Reviews (${elapsed()} ms).`,
      };
    }

    return { ok: false, latencyMs: elapsed(), message: "Unknown integration service." };
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      latencyMs: elapsed(),
      message: isTimeout ? "Live check timed out after 5s." : "Live check failed (network or service unavailable).",
    };
  }
}
