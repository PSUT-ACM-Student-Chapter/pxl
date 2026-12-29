"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { db, handleChecks, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { BATCH_MIN_YEAR } from "@/lib/batch";
import { bustTag } from "@/lib/cache";
import * as cf from "@/lib/cf";
import { encrypt } from "@/lib/crypto";
import { emailConfigured } from "@/lib/email";
import {
  getNotifyConfig,
  getUserNotifyContext,
  recordNotificationEvent,
  updateUserNotifyPrefs,
} from "@/lib/notify";
import { visibleCategoriesForRoles } from "@/lib/notify-rules";
import { markOnboardingComplete, recordOnboardingEvent } from "@/lib/onboarding";
import {
  buildPresetNotifyPrefs,
  isClientOnboardingEventKind,
  isOnboardingNotifPreset,
  welcomeHref,
} from "@/lib/onboarding-rules";
import { sanitizeNextPath } from "@/lib/safe-next";
import { importMember } from "@/lib/sync";
import { confirmHandleCheck, startHandleCheck } from "@/lib/verify";
import { onMemberWrappedProfileChanged, syncNewMemberIntoWrapped } from "@/lib/wrapped";

export type WelcomeFormState = { error?: string; ok?: string } | undefined;

export async function welcomeStartCfCheck(_prev: WelcomeFormState, form: FormData): Promise<WelcomeFormState> {
  const user = await requireUser();
  const isTestAccount = Boolean(user.testExpiresAt);
  const res = await startHandleCheck(user.id, String(form.get("handle") ?? ""), {
    isTestAccount,
    isRelink: Boolean(user.cfHandle),
  });
  if (res.ok) {
    await recordOnboardingEvent(user.id, "cf_started", 1, undefined, { isTestAccount });
  }
  revalidatePath("/welcome");
  return res.ok ? undefined : { error: res.error };
}

export async function welcomeConfirmCfCheck(): Promise<WelcomeFormState> {
  const user = await requireUser();
  const isTestAccount = Boolean(user.testExpiresAt);
  const res = await confirmHandleCheck(user.id, {
    isTestAccount,
    isRelink: Boolean(user.cfHandle),
  });
  if (!res.ok) return { error: res.error };
  if (res.claimed !== false) {
    bustTag("boards");
    await recordOnboardingEvent(user.id, "cf_verified", 1, undefined, { isTestAccount });
    after(async () => {
      try {
        await importMember(user.id);
        await evaluateBadges([user.id]);
      } catch (e) {
        console.error("[welcome] import failed", e);
      }
      try {
        await syncNewMemberIntoWrapped(user.id);
      } catch (e) {
        console.error("[welcome] wrapped sync failed", e);
      }
    });
  }
  revalidatePath("/welcome");
  revalidatePath("/", "layout");
  return { ok: "Codeforces verified! Importing your solves in the background." };
}

export async function welcomeCancelCfCheck() {
  const user = await requireUser();
  await db.delete(handleChecks).where(eq(handleChecks.userId, user.id));
  revalidatePath("/welcome");
}

export async function welcomeSaveStep2(_prev: WelcomeFormState, form: FormData): Promise<WelcomeFormState> {
  const user = await requireUser();
  const next = sanitizeNextPath(String(form.get("next") ?? ""));
  const batchRaw = String(form.get("batch") ?? "").trim();
  const hidden = form.get("hidden") === "on";
  const presetRaw = String(form.get("preset") ?? "recommended");
  const preset = isOnboardingNotifPreset(presetRaw) ? presetRaw : "recommended";

  // Allow explicitly clearing batch when the user picks "Not set / Skip".
  let nextBatch: number | null = null;
  if (batchRaw !== "") {
    const parsedBatch = Number(batchRaw);
    const maxYear = new Date().getFullYear();
    if (!Number.isInteger(parsedBatch) || parsedBatch < BATCH_MIN_YEAR || parsedBatch > maxYear) {
      return { error: "Pick a valid batch year or leave it blank." };
    }
    nextBatch = parsedBatch;
  }

  const [notifyCtx, notifyGlobal] = await Promise.all([getUserNotifyContext(user), getNotifyConfig()]);
  const visibleCats = visibleCategoriesForRoles(notifyCtx.roles);
  const emailReady = emailConfigured() && notifyGlobal.channels.email;
  const prefs = buildPresetNotifyPrefs(preset, visibleCats, emailReady, user.notifyPrefs?.mutedTracks ?? []);

  await Promise.all([
    db.update(users).set({ batch: nextBatch, hidden }).where(eq(users.id, user.id)),
    updateUserNotifyPrefs(user.id, prefs),
  ]);

  bustTag("boards");
  await Promise.all([
    recordNotificationEvent(user.id, "prefs_updated", "onboarding"),
    recordOnboardingEvent(
      user.id,
      "profile_saved",
      2,
      { batch: nextBatch, hidden, preset },
      { isTestAccount: Boolean(user.testExpiresAt) },
    ),
  ]);

  after(async () => {
    try {
      await onMemberWrappedProfileChanged(user.id);
    } catch (e) {
      console.error("[welcome] wrapped refresh failed", e);
    }
  });

  revalidatePath("/welcome");
  revalidatePath("/me");
  revalidatePath("/", "layout");
  redirect(welcomeHref(3, next));
}

const keySchema = z.object({
  key: z.string().trim().regex(/^[A-Za-z0-9]{20,64}$/, "That doesn't look like a Codeforces API key."),
  secret: z.string().trim().regex(/^[A-Za-z0-9]{20,64}$/, "That doesn't look like a Codeforces API secret."),
});

export async function welcomeConnectApiKey(_prev: WelcomeFormState, form: FormData): Promise<WelcomeFormState> {
  const user = await requireUser();
  if (!user.cfHandle) return { error: "Link your Codeforces handle on Step 1 first." };
  const parsed = keySchema.safeParse({ key: form.get("key"), secret: form.get("secret") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const auth = { key: parsed.data.key, secret: parsed.data.secret };
  try {
    await cf.userStatus(user.cfHandle, 1, 1, auth);
  } catch (e) {
    const msg = e instanceof cf.CfError ? e.message : "";
    return {
      error: /apiKey|apiSig|Incorrect/i.test(msg)
        ? "Codeforces rejected that key/secret pair. Copy both again."
        : "Codeforces didn't answer. Try again in a minute.",
    };
  }
  await db.update(users).set({ cfApiKeyEnc: encrypt(JSON.stringify(auth)) }).where(eq(users.id, user.id));
  await recordOnboardingEvent(user.id, "apikey_connected", 3, undefined, { isTestAccount: Boolean(user.testExpiresAt) });
  after(async () => {
    try {
      await importMember(user.id);
      await evaluateBadges([user.id]);
    } catch (e) {
      console.error("[welcome] key re-import failed", e);
    }
  });
  revalidatePath("/welcome");
  revalidatePath("/me");
  return { ok: "API key connected! Private group solves are syncing in the background." };
}

export async function welcomeSkipStep(form: FormData) {
  const user = await requireUser();
  const stepRaw = Number(form.get("step"));
  const step: 1 | 2 | 3 = stepRaw === 2 ? 2 : stepRaw === 3 ? 3 : 1;
  const next = sanitizeNextPath(String(form.get("next") ?? ""));

  await recordOnboardingEvent(
    user.id,
    "step_skipped",
    step,
    { hasCf: Boolean(user.cfHandle), hasDiscord: Boolean(user.discordId) },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );

  if (step === 1) redirect(welcomeHref(2, next));
  if (step === 2) redirect(welcomeHref(3, next));

  await markOnboardingComplete(user.id);
  await recordOnboardingEvent(
    user.id,
    "completed",
    3,
    { skippedApiKey: !user.cfApiKeyEnc, hasCf: Boolean(user.cfHandle), hasDiscord: Boolean(user.discordId) },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );
  revalidatePath("/", "layout");
  redirect(next ?? "/");
}

export async function welcomeFinish(form: FormData) {
  const user = await requireUser();
  const next = sanitizeNextPath(String(form.get("next") ?? ""));

  await markOnboardingComplete(user.id);
  await recordOnboardingEvent(
    user.id,
    "completed",
    3,
    {
      hasCf: Boolean(user.cfHandle),
      hasDiscord: Boolean(user.discordId),
      hasApiKey: Boolean(user.cfApiKeyEnc),
      hasBatch: Boolean(user.batch),
    },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );
  revalidatePath("/", "layout");
  redirect(next ?? "/");
}

const clientEventSchema = z.object({
  step: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  meta: z.object({ hasNext: z.boolean().optional() }).strict().optional(),
});

export async function logOnboardingClientEvent(
  eventRaw: string,
  step?: 1 | 2 | 3,
  meta?: { hasNext?: boolean },
) {
  if (!isClientOnboardingEventKind(eventRaw)) return;
  const parsed = clientEventSchema.safeParse({ step, meta });
  if (!parsed.success) return;
  const user = await requireUser();
  await recordOnboardingEvent(user.id, eventRaw, parsed.data.step ?? null, parsed.data.meta, {
    isTestAccount: Boolean(user.testExpiresAt),
  });
}
