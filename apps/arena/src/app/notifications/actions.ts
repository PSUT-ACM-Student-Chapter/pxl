"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { coachings, db } from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { markAllNotificationsRead, markNotificationClicked, markNotificationRead, recordNotificationEvent, sanitizeNotifySource } from "@/lib/notify";
import { currentPolicy, requireCapability } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { isReminderKind, type ReminderKind } from "@/lib/reminder-messages";
import { runReminderAutomations, upsertReminderRule } from "@/lib/reminders";
import { currentSemester } from "@/lib/semesters";
import { recordTestReaction } from "@/lib/test-accounts";
import { canManage } from "@/lib/tracks";

const uuid = z.string().uuid();

export async function markRead(form: FormData) {
  const user = await requireUser();
  const parsed = uuid.safeParse(form.get("id"));
  if (!parsed.success) return;
  await markNotificationRead(user.id, parsed.data);
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

export async function markReadById(id: string) {
  const user = await requireUser();
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return;
  await markNotificationRead(user.id, parsed.data);
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

export async function markClickedById(id: string) {
  const user = await requireUser();
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return;
  const changed = await markNotificationClicked(user.id, parsed.data);
  if (!changed) return;
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

export async function logDiscordNudgeClick(source: string) {
  const user = await requireUser();
  if (user.discordId || user.testExpiresAt) return;
  await recordNotificationEvent(user.id, "discord_nudge_click", sanitizeNotifySource(source, "nudge"));
}

export async function markAllRead() {
  const user = await requireUser();
  await markAllNotificationsRead(user.id);
  trackServer(user.id, "notifications_marked_all_read", {}, { isTestAccount: Boolean(user.testExpiresAt) });
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

export type ReminderFormState = { error?: string; ok?: string } | undefined;

const ruleInput = z
  .object({
    kind: z.string().refine(isReminderKind, "Unknown reminder type."),
    scopeId: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    threshold: z.coerce.number().int().min(0).max(168),
    cooldownHours: z.coerce.number().int().min(6).max(336),
    customNote: z.string().trim().max(300).optional(),
  })
  .refine(
    (d) => {
      const min = d.kind === "hiit_streak_risk" ? 0 : 1;
      const max = d.kind === "form_deadline_nudge" ? 168 : 90;
      return d.threshold >= min && d.threshold <= max;
    },
    { message: "Threshold is out of range for this reminder type." },
  );

const UUID_SCOPED_KINDS = new Set<ReminderKind>([
  "coach_block_unsolved",
  "coach_inactive",
  "tournament_unregistered",
  "hiit_streak_risk",
]);

async function canConfigureRule(user: Awaited<ReturnType<typeof requireUser>>, kind: ReminderKind, scopeId: string, canBroadcast: boolean): Promise<boolean> {
  if (UUID_SCOPED_KINDS.has(kind) && !uuid.safeParse(scopeId).success) return false;
  if (canBroadcast) return true;
  if (kind === "coach_block_unsolved" || kind === "coach_inactive") {
    const [pair] = await db
      .select({ coachId: coachings.coachId })
      .from(coachings)
      .where(and(eq(coachings.id, scopeId), isNull(coachings.endedAt)));
    return pair?.coachId === user.id;
  }
  if (kind === "track_lecture_incomplete") {
    const sem = await currentSemester();
    return canManage(user, scopeId, sem);
  }
  return false;
}

/** Save a smart reminder automation rule (enforcing role & scope ownership). */
export async function saveReminderRuleAction(_prev: ReminderFormState, form: FormData): Promise<ReminderFormState> {
  const user = await requireUser();
  const policy = await currentPolicy();
  const canBroadcast = policy.can("notifications.broadcast");
  const parsed = ruleInput.safeParse({
    kind: form.get("kind"),
    scopeId: form.get("scopeId"),
    enabled: form.get("enabled") === "on",
    threshold: form.get("threshold"),
    cooldownHours: form.get("cooldownHours"),
    customNote: String(form.get("customNote") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };

  const allowed = await canConfigureRule(user, parsed.data.kind, parsed.data.scopeId, canBroadcast);
  if (!allowed) return { error: "You don't have permission to configure reminders here." };

  await upsertReminderRule({
    kind: parsed.data.kind,
    scopeId: parsed.data.scopeId,
    createdBy: user.id,
    enabled: parsed.data.enabled,
    cooldownHours: parsed.data.cooldownHours,
    threshold: parsed.data.threshold,
    customNote: parsed.data.customNote,
  });

  if (canBroadcast) {
    await logAdmin(user, "reminders.save", `${parsed.data.kind}:${parsed.data.scopeId}`, `enabled=${parsed.data.enabled}`);
  }
  revalidatePath("/admin");
  revalidatePath("/coach/[handle]", "page");
  revalidatePath("/training/[track]/manage", "page");
  return { ok: parsed.data.enabled ? "Smart reminder saved & active." : "Reminder paused." };
}

/** Manual trigger for testing or running reminder automations immediately (requires notifications.broadcast). */
export async function runRemindersNowAction(): Promise<ReminderFormState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  if (isTestUser(admin)) {
    await recordTestReaction(admin, "admin", "reminders.run", "Run reminder automations now");
    revalidatePath("/admin");
    return { ok: "[TEST MODE] Simulated running reminder automations." };
  }
  const res = await runReminderAutomations();
  await logAdmin(admin, "reminders.run", null, `checked=${res.rulesChecked} notified=${res.notified}`);
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  return { ok: `Checked ${res.rulesChecked} active rule${res.rulesChecked === 1 ? "" : "s"} — notified ${res.notified} recipient${res.notified === 1 ? "" : "s"}.` };
}
