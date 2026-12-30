"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import {
  EXPERIMENT_CATALOG,
  activeExperiments,
  getExperimentDefinition,
  isExperimentApp,
  isExperimentArchived,
  isExperimentControlSource,
  isExperimentStatus,
  isExperimentSyncable,
  isVariantOfExperiment,
  normalizeAudienceRule,
  normalizeWeights,
  sanitizePostHogUrl,
  type ExperimentAudienceRule,
} from "@pxl/experiments";
import { EXP_OVERRIDE_COOKIE, parseOverrideMap, serializeOverrideMap } from "@pxl/experiments/server";
import { logAdmin } from "@/lib/admin";
import { isTestUser } from "@/lib/auth";
import {
  archiveExperimentConfig,
  deleteStoredExperimentConfig,
  getExperimentsStore,
  nextExperimentSalt,
  pruneOrphanedStoredExperiments,
  resetExperimentConfig,
  restoreExperimentConfig,
  saveExperimentConfig,
} from "@/lib/experiments";
import { requireCapability } from "@/lib/policy";
import { listPostHogExperiments, syncExperimentToPostHog } from "@/lib/posthog-experiments";

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function int(form: FormData, key: string, fallback: number): number {
  const raw = str(form, key);
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

async function clearPreviewOverrideForKey(key: string) {
  const cookieStore = await cookies();
  const raw = cookieStore.get(EXP_OVERRIDE_COOKIE)?.value;
  if (!raw) return;
  const existing = parseOverrideMap(raw, activeExperiments());
  if (!Object.hasOwn(existing, key)) return;
  delete existing[key];
  const serialized = serializeOverrideMap(existing, activeExperiments());
  if (!serialized) {
    cookieStore.delete(EXP_OVERRIDE_COOKIE);
  } else {
    const dev = process.env.NODE_ENV === "development";
    cookieStore.set(EXP_OVERRIDE_COOKIE, serialized, {
      httpOnly: true,
      sameSite: "lax",
      secure: !dev,
      path: "/",
      maxAge: 24 * 60 * 60,
    });
  }
}

export type ExperimentActionResult = { ok: true; message: string } | { ok: false; error: string };

/** Save full rollout, weights, status, targeting, and PostHog settings for an experiment. */
export async function saveExperimentAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify experiments." };

  const key = str(form, "key");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "This experiment has been retired in code and is read-only." };

  const statusRaw = str(form, "status");
  if (!isExperimentStatus(statusRaw)) return { ok: false, error: "Invalid status." };

  const sourceRaw = str(form, "controlSource");
  const controlSource = isExperimentControlSource(sourceRaw) ? sourceRaw : "arena";

  const rolloutPercent = Math.max(0, Math.min(100, int(form, "rolloutPercent", def.defaultRolloutPercent)));

  const rawWeights: Record<string, number> = {};
  for (const v of def.variants) {
    rawWeights[v.key] = Math.max(0, Math.min(100, int(form, `weight_${v.key}`, 0)));
  }
  const weights = normalizeWeights(def, rawWeights);

  const winnerRaw = str(form, "winnerVariant");
  const winnerVariant =
    statusRaw === "concluded" || statusRaw === "archived"
      ? winnerRaw && isVariantOfExperiment(def, winnerRaw)
        ? winnerRaw
        : def.defaultVariant
      : null;

  const rolesList = form
    .getAll("roles")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const kindsList = form
    .getAll("memberKinds")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const batchesRaw = str(form, "batches");
  const batches = batchesRaw
    .split(/[,\s]+/)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100);

  const audience: ExperimentAudienceRule = normalizeAudienceRule({
    ...(form.get("signedInOnly") === "on" ? { signedInOnly: true } : {}),
    ...(form.get("verifiedOnly") === "on" ? { verifiedOnly: true } : {}),
    ...(form.get("staffOnly") === "on" ? { staffOnly: true } : {}),
    ...(rolesList.length ? { roles: rolesList } : {}),
    ...(kindsList.length ? { memberKinds: kindsList } : {}),
    ...(batches.length ? { batches } : {}),
  });

  const enforcePrerequisite = form.get("enforcePrerequisite") === "on";
  const prerequisite = enforcePrerequisite && def.defaultPrerequisite ? def.defaultPrerequisite : null;

  const posthogFlagKey = str(form, "posthogFlagKey") || def.posthogFlagKey || def.key;
  const posthogDashboardUrl = sanitizePostHogUrl(str(form, "posthogDashboardUrl"));

  const saved = await saveExperimentConfig(key, (current) => ({
    ...current,
    status: statusRaw,
    controlSource,
    rolloutPercent,
    weights,
    winnerVariant,
    audience,
    prerequisite,
    posthogFlagKey,
    posthogDashboardUrl,
  }));

  if (!saved) return { ok: false, error: "Could not save experiment." };
  if (statusRaw === "archived") {
    await clearPreviewOverrideForKey(key);
  }

  const splitSummary = def.variants
    .filter((v) => (saved.config.weights[v.key] ?? 0) > 0)
    .map((v) => `${v.key}:${saved.config.weights[v.key]}%`)
    .join("/");
  await logAdmin(
    admin,
    "experiment.save",
    key,
    `${saved.config.status} · ${saved.config.controlSource} · rollout ${saved.config.rolloutPercent}% (${splitSummary})`,
  );
  revalidatePath("/", "layout");
  return { ok: true, message: statusRaw === "archived" ? `Archived ${def.label}.` : `Saved ${def.label}.` };
}

/** 1-click lifecycle switch (Start / Pause kill-switch / Conclude / Archive). */
export async function quickSetExperimentStatusAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify experiments." };

  const key = str(form, "key");
  const statusRaw = str(form, "status");
  const winnerRaw = str(form, "winnerVariant");
  const def = getExperimentDefinition(key);
  if (!def || !isExperimentStatus(statusRaw)) return { ok: false, error: "Invalid experiment status." };
  if (def.retired) return { ok: false, error: "This experiment has been retired in code." };

  const saved = await saveExperimentConfig(key, (current) => ({
    ...current,
    status: statusRaw,
    ...(statusRaw === "concluded" || statusRaw === "archived"
      ? {
          winnerVariant:
            winnerRaw && isVariantOfExperiment(def, winnerRaw)
              ? winnerRaw
              : current.winnerVariant ?? def.defaultVariant,
        }
      : {}),
  }));

  if (!saved) return { ok: false, error: "Could not update experiment status." };
  if (statusRaw === "archived") {
    await clearPreviewOverrideForKey(key);
  }

  await logAdmin(
    admin,
    "experiment.status",
    key,
    statusRaw === "concluded" || statusRaw === "archived"
      ? `${statusRaw} → ${saved.config.winnerVariant}`
      : statusRaw,
  );
  revalidatePath("/", "layout");
  return {
    ok: true,
    message:
      statusRaw === "running"
        ? `Started ${def.label}.`
        : statusRaw === "paused"
          ? `Paused ${def.label}.`
          : statusRaw === "concluded"
            ? `Concluded ${def.label} (${saved.config.winnerVariant}).`
            : statusRaw === "archived"
              ? `Archived ${def.label}.`
              : `Updated ${def.label}.`,
  };
}

/** Archive an experiment out of the active UI (clears preview overrides and stops PostHog sync). */
export async function archiveExperimentAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot archive experiments." };

  const key = str(form, "key");
  const winnerRaw = str(form, "winnerVariant");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "This experiment is already retired in code." };

  const saved = await archiveExperimentConfig(key, winnerRaw || null);
  if (!saved) return { ok: false, error: "Could not archive experiment." };
  await clearPreviewOverrideForKey(key);

  await logAdmin(admin, "experiment.archive", key, `archived → ${saved.config.winnerVariant ?? def.defaultVariant}`);
  revalidatePath("/", "layout");
  return { ok: true, message: `Archived ${def.label}.` };
}

/** Restore a non-retired archived experiment back to `paused`. */
export async function restoreExperimentAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot restore experiments." };

  const key = str(form, "key");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "Retired experiments cannot be restored because their code was removed." };

  const saved = await restoreExperimentConfig(key);
  if (!saved) return { ok: false, error: "Could not restore experiment." };

  await logAdmin(admin, "experiment.restore", key, "restored → paused");
  revalidatePath("/", "layout");
  return { ok: true, message: `Restored ${def.label} as Paused.` };
}

/**
 * Clean up persisted KV config for a retired or orphaned experiment (`mode="single"`)
 * or prune all stale orphaned keys removed from `EXPERIMENT_CATALOG` (`mode="orphans"`).
 */
export async function cleanupExperimentConfigAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot clean up experiments." };

  const mode = str(form, "mode") || "single";
  if (mode === "orphans") {
    const res = await pruneOrphanedStoredExperiments();
    if (res.removedKeys.length === 0) {
      return { ok: true, message: "No stale experiment configs to clean up." };
    }
    await logAdmin(admin, "experiment.cleanup", "orphans", `pruned ${res.removedKeys.join(", ")}`);
    revalidatePath("/admin");
    return {
      ok: true,
      message: `Cleaned up ${res.removedKeys.length} stale ${res.removedKeys.length === 1 ? "config" : "configs"}.`,
    };
  }

  const key = str(form, "key");
  if (!key) return { ok: false, error: "Missing experiment key." };
  const def = getExperimentDefinition(key);

  const res = await deleteStoredExperimentConfig(key);
  if (res.rejectedReason) {
    return { ok: false, error: res.rejectedReason };
  }
  if (!res.removed) {
    return { ok: true, message: `No saved config stored for ${def?.label ?? key}.` };
  }

  await logAdmin(admin, "experiment.cleanup", key, "removed stored config");
  revalidatePath("/admin");
  return { ok: true, message: `Cleaned up saved config for ${def?.label ?? key}.` };
}

/** Bump bucketing salt to re-randomize users for a fresh test round. */
export async function bumpExperimentSaltAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot modify experiments." };

  const key = str(form, "key");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "Retired experiments cannot be modified." };

  const saved = await saveExperimentConfig(key, (current) => ({
    ...current,
    salt: nextExperimentSalt(current.salt),
  }));

  if (!saved) return { ok: false, error: "Could not bump salt." };

  await logAdmin(admin, "experiment.salt", key, `salt → ${saved.config.salt}`);
  revalidatePath("/", "layout");
  return { ok: true, message: `Re-randomized ${def.label} (salt ${saved.config.salt}).` };
}

/** Reset an experiment back to catalog defaults (`draft`, default weights). */
export async function resetExperimentAction(form: FormData): Promise<ExperimentActionResult> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) return { ok: false, error: "Sandbox test accounts cannot reset experiments." };

  const key = str(form, "key");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "Retired experiments cannot be reset." };

  const saved = await resetExperimentConfig(key);
  if (!saved) return { ok: false, error: "Could not reset experiment." };

  await logAdmin(admin, "experiment.reset", key);
  revalidatePath("/", "layout");
  return { ok: true, message: `Reset ${def.label} to defaults.` };
}

async function applyExperimentPreview(form: FormData): Promise<ExperimentActionResult> {
  const mode = str(form, "mode");
  const cookieStore = await cookies();
  const dev = process.env.NODE_ENV === "development";

  if (mode === "clear_all") {
    const { requireUser } = await import("@/lib/auth");
    await requireUser();
    if (!cookieStore.has(EXP_OVERRIDE_COOKIE)) {
      return { ok: true, message: "No active preview overrides." };
    }
    cookieStore.delete(EXP_OVERRIDE_COOKIE);
    return { ok: true, message: "Cleared all staff experiment previews." };
  }

  await requireCapability("policy.manage");

  const key = str(form, "key");
  const variant = str(form, "variant");
  const def = getExperimentDefinition(key);
  if (!def) return { ok: false, error: "Unknown experiment." };
  if (def.retired) return { ok: false, error: "Retired experiments cannot be previewed." };

  const { configs } = await getExperimentsStore();
  if (variant && mode !== "clear" && isExperimentArchived(def, configs[def.key])) {
    return { ok: false, error: "Archived experiments cannot be previewed." };
  }

  const activeCatalog = activeExperiments();
  const existing = parseOverrideMap(cookieStore.get(EXP_OVERRIDE_COOKIE)?.value, activeCatalog);
  if (!variant || mode === "clear") {
    delete existing[key];
  } else if (isVariantOfExperiment(def, variant)) {
    existing[key] = variant;
  } else {
    return { ok: false, error: "Invalid variant." };
  }

  const serialized = serializeOverrideMap(existing, activeCatalog);
  if (!serialized) {
    cookieStore.delete(EXP_OVERRIDE_COOKIE);
  } else {
    cookieStore.set(EXP_OVERRIDE_COOKIE, serialized, {
      httpOnly: true,
      sameSite: "lax",
      secure: !dev,
      path: "/",
      maxAge: 24 * 60 * 60,
    });
  }

  return {
    ok: true,
    message:
      !variant || mode === "clear"
        ? `Cleared preview for ${def.label}.`
        : `Previewing ${def.label} as “${variant}”.`,
  };
}

/**
 * Set or clear a staff-only preview override cookie (`pxl_exp_ovr`) so committee members
 * can inspect any variant live without polluting PostHog analytics.
 * Kept void for `<form action>` callers (e.g. root layout banner).
 */
export async function setExperimentPreviewAction(form: FormData) {
  await applyExperimentPreview(form);
}

/** Same as `setExperimentPreviewAction`, returning structured feedback for client drawers/lists. */
export async function setExperimentPreviewResultAction(form: FormData): Promise<ExperimentActionResult> {
  return applyExperimentPreview(form);
}

export type PostHogSyncActionState = {
  ok?: string;
  error?: string;
};

async function persistSyncedPostHogResult(
  admin: Parameters<typeof logAdmin>[0],
  def: NonNullable<ReturnType<typeof getExperimentDefinition>>,
  currentUrl: string | null | undefined,
  result: { action: "created" | "updated"; experimentId: number; url: string },
) {
  const cleanUrl = sanitizePostHogUrl(result.url);
  if (cleanUrl && currentUrl !== cleanUrl) {
    await saveExperimentConfig(def.key, (current) => ({
      ...current,
      posthogDashboardUrl: cleanUrl,
    }));
  }
  await logAdmin(admin, "experiment.posthog_sync", def.key, `${result.action} (#${result.experimentId})`);
}

/**
 * Create or update one active experiment (or all active experiments for an app) directly in PostHog
 * via the Experiments REST API and store its direct Results link back on the experiment config.
 */
export async function syncExperimentToPostHogAction(
  _prev: PostHogSyncActionState | undefined,
  form: FormData,
): Promise<PostHogSyncActionState> {
  const { user: admin } = await requireCapability("policy.manage");
  if (isTestUser(admin)) {
    return { error: "Disabled for test accounts." };
  }

  const mode = str(form, "mode");
  const appRaw = str(form, "app");
  const { configs } = await getExperimentsStore();

  if (mode === "all") {
    const scoped = isExperimentApp(appRaw)
      ? EXPERIMENT_CATALOG.filter((d) => d.app === appRaw)
      : EXPERIMENT_CATALOG;
    const targets = scoped.filter((def) => isExperimentSyncable(def, configs[def.key]));
    if (targets.length === 0) {
      return { error: "No active experiments to sync." };
    }

    const listed = await listPostHogExperiments();
    if (!listed.ok) {
      return { error: listed.error };
    }

    const knownExperiments = [...listed.experiments];
    let created = 0;
    let updated = 0;
    const errors: string[] = [];

    for (const def of targets) {
      const cfg = configs[def.key];
      if (!cfg) continue;
      const result = await syncExperimentToPostHog(def, cfg, {
        existingExperiments: knownExperiments,
      });
      if (!result.ok) {
        errors.push(`${def.key}: ${result.error}`);
        continue;
      }
      if (result.action === "created") {
        created++;
        knownExperiments.push({
          id: result.experimentId,
          feature_flag_key: (cfg.posthogFlagKey || def.posthogFlagKey || def.key).trim(),
        });
      } else {
        updated++;
      }
      await persistSyncedPostHogResult(admin, def, cfg.posthogDashboardUrl, result);
    }

    if (created + updated > 0) {
      revalidatePath("/admin");
    }
    if (errors.length > 0) {
      const partial = created + updated > 0 ? `Synced ${created + updated}; ` : "";
      const more = errors.length > 1 ? ` (+${errors.length - 1} more)` : "";
      return { error: `${partial}${errors[0]}${more}` };
    }
    return { ok: `Synced ${created + updated} to PostHog (${created} created, ${updated} updated).` };
  }

  const key = str(form, "key");
  const def = getExperimentDefinition(key);
  const cfg = def ? configs[def.key] : undefined;
  if (!def || !cfg) {
    return { error: "Unknown experiment." };
  }
  if (!isExperimentSyncable(def, cfg)) {
    return { error: "Archived or retired experiments are not synced to PostHog." };
  }

  const result = await syncExperimentToPostHog(def, cfg);
  if (!result.ok) {
    return { error: result.error };
  }

  await persistSyncedPostHogResult(admin, def, cfg.posthogDashboardUrl, result);
  revalidatePath("/admin");

  return {
    ok:
      result.action === "created"
        ? `Created in PostHog (#${result.experimentId}) — Results link saved.`
        : `Updated in PostHog (#${result.experimentId}).`,
  };
}
