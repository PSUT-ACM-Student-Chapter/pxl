"use server";

import { revalidatePath } from "next/cache";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import { saveIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import { ICPC_SCALING_BOUNDS } from "@/lib/icpc-scaling-settings-core";
import { requireCapability, requireSuperAdmin } from "@/lib/policy";
import {
  saveEncryptedIntegrationCredentials,
  saveRuntimeKnobs,
} from "@/lib/runtime-settings";
import { runIntegrationLivePing, type PingServiceId } from "@/lib/system-health";
import { type ReactionKind, recordTestReaction, type TestActor } from "@/lib/test-accounts";

export type SetupActionState = { ok?: string; error?: string } | undefined;

const PING_COOLDOWN_MS = 8_000;
const lastPingByService = new Map<PingServiceId, number>();

async function testIntercept(
  actor: TestActor,
  kind: ReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
): Promise<SetupActionState | null> {
  if (!isTestUser(actor)) return null;
  await recordTestReaction(actor, kind, action, summary, payload);
  revalidatePath("/admin");
  return { ok: `[TEST MODE] Simulated: ${summary}` };
}

function parseTriState(raw: FormDataEntryValue | null): boolean | null | "invalid" {
  if (typeof raw !== "string") return "invalid";
  const v = raw.trim();
  if (v === "inherit" || v === "") return null;
  if (v === "on") return true;
  if (v === "off") return false;
  return "invalid";
}

function readOptionalInt(raw: FormDataEntryValue | null, min: number, max: number): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

/** Save live runtime knobs (KV overrides + Contest IDE hourly quotas) without restarting containers. */
export async function saveRuntimeKnobsAction(
  _prev: SetupActionState,
  form: FormData,
): Promise<SetupActionState> {
  const { user: admin } = await requireSuperAdmin();

  const ideNativeWorkerPool = parseTriState(form.get("ideNativeWorkerPool"));
  const allowlistOnly = parseTriState(form.get("allowlistOnly"));
  const reviewsPolicySyncEnabled = parseTriState(form.get("reviewsPolicySyncEnabled"));

  if (
    ideNativeWorkerPool === "invalid" ||
    allowlistOnly === "invalid" ||
    reviewsPolicySyncEnabled === "invalid"
  ) {
    return { error: "Invalid toggle value." };
  }

  const teamBounds = ICPC_SCALING_BOUNDS.ideTeamRunsPerHour;
  const globalBounds = ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour;
  const ideTeamRunsPerHour = readOptionalInt(
    form.get("ideTeamRunsPerHour"),
    teamBounds.min,
    teamBounds.max,
  );
  const ideGlobalRunsPerHour = readOptionalInt(
    form.get("ideGlobalRunsPerHour"),
    globalBounds.min,
    globalBounds.max,
  );

  if (ideTeamRunsPerHour === null) {
    return {
      error: `Per-team Contest IDE runs/hour must be a whole number between ${teamBounds.min} and ${teamBounds.max.toLocaleString()}.`,
    };
  }
  if (ideGlobalRunsPerHour === null) {
    return {
      error: `Global Contest IDE runs/hour must be a whole number between ${globalBounds.min} and ${globalBounds.max.toLocaleString()}.`,
    };
  }

  const sim = await testIntercept(
    admin,
    "admin",
    "system.runtime_knobs",
    `Update runtime knobs (team=${ideTeamRunsPerHour}, global=${ideGlobalRunsPerHour})`,
    { ideNativeWorkerPool, allowlistOnly, reviewsPolicySyncEnabled, ideTeamRunsPerHour, ideGlobalRunsPerHour },
  );
  if (sim) return sim;

  const actor = admin.cfHandle ?? admin.email;
  const [savedKnobs, savedScaling] = await Promise.all([
    saveRuntimeKnobs(
      {
        ideNativeWorkerPool,
        allowlistOnly,
        reviewsPolicySyncEnabled,
      },
      actor,
    ),
    saveIcpcScalingSettings({
      ideTeamRunsPerHour,
      ideGlobalRunsPerHour,
    }),
  ]);

  await logAdmin(
    admin,
    "system.runtime_knobs",
    null,
    `nativeIdePool=${savedKnobs.ideNativeWorkerPool}(${savedKnobs.ideNativeWorkerPoolSource}) allowlistOnly=${savedKnobs.allowlistOnly}(${savedKnobs.allowlistOnlySource}) reviewsSync=${savedKnobs.reviewsPolicySyncEnabled}(${savedKnobs.reviewsPolicySyncEnabledSource}) ideTeam=${savedScaling.ideTeamRunsPerHour} ideGlobal=${savedScaling.ideGlobalRunsPerHour}`,
  );

  revalidatePath("/admin");
  return { ok: "Runtime knobs saved and active immediately (no container restart needed)." };
}

/** Save or clear APP_SECRET-encrypted integration credentials (super-admin only). */
export async function saveIntegrationSecretsAction(
  _prev: SetupActionState,
  form: FormData,
): Promise<SetupActionState> {
  const { user: admin } = await requireSuperAdmin();

  const readString = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" ? v.trim() : "";
  };

  const clearPolygon = form.get("clearPolygon") === "on";
  const clearDiscordWebhook = form.get("clearDiscordWebhook") === "on";

  const polygonApiKey = readString("polygonApiKey");
  const polygonApiSecret = readString("polygonApiSecret");
  const discordAlertWebhookUrl = readString("discordAlertWebhookUrl");

  const patch: {
    polygonApiKey?: string | null;
    polygonApiSecret?: string | null;
    discordAlertWebhookUrl?: string | null;
  } = {};
  const changedFields: string[] = [];

  if (clearPolygon) {
    patch.polygonApiKey = null;
    patch.polygonApiSecret = null;
    changedFields.push("polygon=cleared");
  } else {
    if (polygonApiKey) {
      patch.polygonApiKey = polygonApiKey;
      changedFields.push("polygonKey=updated");
    }
    if (polygonApiSecret) {
      patch.polygonApiSecret = polygonApiSecret;
      changedFields.push("polygonSecret=updated");
    }
  }

  if (clearDiscordWebhook) {
    patch.discordAlertWebhookUrl = null;
    changedFields.push("discordAlertWebhook=cleared");
  } else if (discordAlertWebhookUrl) {
    patch.discordAlertWebhookUrl = discordAlertWebhookUrl;
    changedFields.push("discordAlertWebhook=updated");
  }

  if (changedFields.length === 0) {
    return { error: "Enter a new credential value or check a clear box before saving." };
  }

  const sim = await testIntercept(
    admin,
    "admin",
    "system.integration_secrets",
    `Update encrypted integration credentials (${changedFields.join(", ")})`,
    { changedFields },
  );
  if (sim) return sim;

  const actor = admin.cfHandle ?? admin.email;
  const res = await saveEncryptedIntegrationCredentials(patch, actor);
  if (!res.ok) return { error: res.error };

  // Never log raw secrets — log only which fields changed.
  await logAdmin(admin, "system.integration_secrets", null, changedFields.join(" "));
  revalidatePath("/admin");
  return { ok: "Encrypted integration credentials updated." };
}

const ALLOWED_PING_SERVICES = new Set<PingServiceId>([
  "postgres",
  "discord_bot",
  "discord_webhook",
  "resend",
  "reviews_policy",
]);

/** Run a safe, bounded, cooldown-protected live connectivity ping for an integration from `/admin`. */
export async function pingIntegrationAction(
  service: string,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (!ALLOWED_PING_SERVICES.has(service as PingServiceId)) {
    await requireCapability("admin.data");
    return { ok: false, latencyMs: 0, message: "Unsupported integration check." };
  }
  const pingId = service as PingServiceId;
  const { user: admin } =
    pingId === "discord_webhook"
      ? await requireSuperAdmin()
      : await requireCapability("admin.data");

  if (pingId !== "postgres") {
    const sim = await testIntercept(
      admin,
      "admin",
      "system.integration_ping",
      `Ping integration ${pingId}`,
      { service: pingId },
    );
    if (sim) {
      return { ok: true, latencyMs: 0, message: `Simulated ${pingId} ping (test account).` };
    }
  }

  const now = Date.now();
  const prevAt = lastPingByService.get(pingId) ?? 0;
  const remainingMs = PING_COOLDOWN_MS - (now - prevAt);
  if (remainingMs > 0) {
    const waitSec = Math.ceil(remainingMs / 1000);
    return {
      ok: false,
      latencyMs: 0,
      message: `Please wait ${waitSec}s before running this check again.`,
    };
  }
  lastPingByService.set(pingId, now);

  return runIntegrationLivePing(pingId);
}
