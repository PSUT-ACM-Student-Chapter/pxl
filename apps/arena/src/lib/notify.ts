import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  coaches,
  dailyProblems,
  db,
  hiitDays,
  hiitEditions,
  kv,
  notificationBatches,
  notificationEvents,
  notifications,
  semesterHeads,
  semesters,
  tracks,
  trackStudents,
  trackTrainers,
  users,
} from "@/db";
import { discordConfigured, sendDmResult } from "./discord";
import {
  absoluteUrl,
  emailConfigured,
  emailReplyTo,
  type EmailTemplateId,
  type NotificationEmailInput,
  sendEmail,
  sendEmailBatch,
} from "./email";
import { getKv, setKv } from "./kv";
import { dayKey } from "./scoring";
import {
  type AudienceReach,
  defaultGlobalConfig,
  effectiveCategoryPrefs,
  type NotifyCategory,
  type NotifyChannel,
  type NotifyGlobalConfig,
  type NotifyPrefs,
  resolveChannels,
  sanitizeDiscordInviteUrl,
  sanitizeEmailFooterNote,
  sanitizeNotificationUrl,
  sanitizeReplyToEmail,
  sanitizeSocialLinks,
} from "./notify-rules";
import { SENDER_RATE_LIMIT } from "./reminder-messages";
import { sendWebPushToUsers } from "./web-push";

const CONFIG_KEY = "notify:config";
const EMAIL_ERROR_KEY = "email:last-error";
const DISCORD_CONCURRENCY = 5;

/** Why the last Resend email call failed (null when the last send succeeded or none failed). */
export async function lastEmailError(): Promise<string | null> {
  return (await getKv(EMAIL_ERROR_KEY)) || null;
}

/** Record (or clear) the last Resend email error for /admin → NOTIFICATIONS. */
export async function recordEmailStatus(error: string | null) {
  await setKv(EMAIL_ERROR_KEY, error ?? "").catch(() => {});
}

export async function getNotifyConfig(): Promise<NotifyGlobalConfig> {
  const defaultReply = emailReplyTo();
  const base: NotifyGlobalConfig = { ...defaultGlobalConfig(), replyToEmail: defaultReply };
  const raw = await getKv(CONFIG_KEY);
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<NotifyGlobalConfig>;
    return {
      channels: { ...base.channels, ...parsed.channels },
      categories: { ...base.categories, ...parsed.categories },
      discordInviteUrl: sanitizeDiscordInviteUrl(parsed.discordInviteUrl),
      socialLinks: sanitizeSocialLinks(parsed.socialLinks),
      replyToEmail: sanitizeReplyToEmail(parsed.replyToEmail) ?? defaultReply,
      emailFooterNote: sanitizeEmailFooterNote(parsed.emailFooterNote),
    };
  } catch {
    return base;
  }
}

export async function saveNotifyConfig(patch: Partial<NotifyGlobalConfig>): Promise<NotifyGlobalConfig> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${CONFIG_KEY}))`);
    const defaultReply = emailReplyTo();
    const base: NotifyGlobalConfig = { ...defaultGlobalConfig(), replyToEmail: defaultReply };
    const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, CONFIG_KEY)).limit(1);
    let current: NotifyGlobalConfig = base;
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value) as Partial<NotifyGlobalConfig>;
        current = {
          channels: { ...base.channels, ...parsed.channels },
          categories: { ...base.categories, ...parsed.categories },
          discordInviteUrl: sanitizeDiscordInviteUrl(parsed.discordInviteUrl),
          socialLinks: sanitizeSocialLinks(parsed.socialLinks),
          replyToEmail: sanitizeReplyToEmail(parsed.replyToEmail) ?? defaultReply,
          emailFooterNote: sanitizeEmailFooterNote(parsed.emailFooterNote),
        };
      } catch {
        current = base;
      }
    }
    const next: NotifyGlobalConfig = {
      channels: { ...current.channels, ...patch.channels },
      categories: { ...current.categories, ...patch.categories },
      discordInviteUrl:
        patch.discordInviteUrl !== undefined
          ? sanitizeDiscordInviteUrl(patch.discordInviteUrl)
          : (current.discordInviteUrl ?? null),
      socialLinks:
        patch.socialLinks !== undefined
          ? sanitizeSocialLinks({ ...current.socialLinks, ...patch.socialLinks })
          : sanitizeSocialLinks(current.socialLinks),
      replyToEmail:
        patch.replyToEmail !== undefined
          ? (sanitizeReplyToEmail(patch.replyToEmail) ?? defaultReply)
          : (current.replyToEmail ?? defaultReply),
      emailFooterNote:
        patch.emailFooterNote !== undefined
          ? sanitizeEmailFooterNote(patch.emailFooterNote)
          : (current.emailFooterNote ?? null),
    };
    const serialized = JSON.stringify(next);
    await tx
      .insert(kv)
      .values({ key: CONFIG_KEY, value: serialized, updatedAt: new Date() })
      .onConflictDoUpdate({ target: kv.key, set: { value: serialized, updatedAt: new Date() } });
    return next;
  });
}

export type NotifyInput = {
  category: NotifyCategory;
  title: string;
  body: string;
  /** Relative path (e.g. "/coach") or full https URL. */
  url?: string | null;
  /** Optional per-user URL overrides (e.g. personalized signed links); sanitized and falling back to `url`. */
  urlByUserId?: ReadonlyMap<string, string>;
  actorId?: string | null;
  /** Optional track slug for per-track mute filtering when category === "training". */
  trackSlug?: string | null;
  /** Optional idempotency key; prevents duplicate sends to the same user. */
  dedupeKey?: string | null;
  /** Optional custom Discord message (defaults to `**title**\nbody\nurl`). */
  discordText?: string;
  /** Optional themed email template preset (defaults to category match). */
  emailTemplate?: EmailTemplateId | null;
  /** Optional custom email banner headline. */
  emailBannerLabel?: string | null;
  /** Optional custom email CTA button label. */
  emailCtaLabel?: string | null;
  /** Admin-only override: bypasses user opt-outs (still respects admin global channel switches). */
  critical?: boolean;
  /** Admin/committee override: send Email even when Discord DM is active. */
  forceEmail?: boolean;
  /** Skip per-actor rolling rate limit (for lifecycle events like bracket lock/cancel). */
  skipRateLimit?: boolean;
  /** Optional channel restriction from the sender. */
  onlyChannels?: NotifyChannel[];
  /** Optional Web Push tag override (defaults to category). */
  pushTag?: string;
  /** Keep OS Web Push notification on screen until interacted with (for urgent judge/runner alerts). */
  pushRequireInteraction?: boolean;
};

export type NotifyResult = {
  total: number;
  reached: number;
  inApp: number;
  discord: number;
  email: number;
  failed: number;
  throttled?: number;
  emailError?: string;
};

async function claimOnceBatch(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const now = new Date().toISOString();
  const rows = await db
    .insert(kv)
    .values(keys.map((key) => ({ key, value: now })))
    .onConflictDoNothing()
    .returning({ key: kv.key });
  return new Set(rows.map((r) => r.key));
}

function defaultDiscordMessage(title: string, body: string, safeUrl: string | null): string {
  const link = safeUrl ? `\n${absoluteUrl(safeUrl)}` : "";
  const header = `**${title.slice(0, 180)}**\n`;
  const maxBody = Math.max(100, 1900 - header.length - link.length);
  const trimmedBody = body.length > maxBody ? `${body.slice(0, maxBody - 1)}…` : body;
  return `${header}${trimmedBody}${link}`;
}

/**
 * Send a notification to one or more users across In-App, Discord DM, and Email,
 * respecting admin global switches, user preferences, track mutes, and smart fallback.
 * Never throws: a delivery error must never break the calling action.
 */
export async function notifyMany(userIds: string[], input: NotifyInput): Promise<NotifyResult> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (!uniqueIds.length) return { total: 0, reached: 0, inApp: 0, discord: 0, email: 0, failed: 0 };

  try {
    const safeUrl = sanitizeNotificationUrl(input.url);
    const urlForUser = (userId: string) =>
      input.urlByUserId ? (sanitizeNotificationUrl(input.urlByUserId.get(userId)) ?? safeUrl) : safeUrl;
    const [global, targets] = await Promise.all([
      getNotifyConfig(),
      db
        .select({
          id: users.id,
          email: users.email,
          discordId: users.discordId,
          notifyPrefs: users.notifyPrefs,
          banned: users.banned,
          testExpiresAt: users.testExpiresAt,
        })
        .from(users)
        .where(inArray(users.id, uniqueIds)),
    ]);

    const active = targets.filter((u) => !u.banned);
    const hasDiscordBot = discordConfigured();
    const hasEmailProvider = emailConfigured();

    // Anti-spam guardrail: cap how many non-critical notifications one actor (coach, trainer, etc.)
    // can send to the same recipient in the same category within the rolling window.
    const throttledUsers = new Set<string>();
    if (input.actorId && !input.critical && !input.skipRateLimit && active.length > 0) {
      const since = new Date(Date.now() - SENDER_RATE_LIMIT.windowMinutes * 60_000);
      const recentCounts = await db
        .select({ userId: notifications.userId, n: count() })
        .from(notifications)
        .where(
          and(
            inArray(notifications.userId, active.map((u) => u.id)),
            eq(notifications.actorId, input.actorId),
            eq(notifications.category, input.category),
            gte(notifications.createdAt, since),
          ),
        )
        .groupBy(notifications.userId);
      for (const r of recentCounts) {
        if (r.n >= SENDER_RATE_LIMIT.maxPerRecipientPerCategory) throttledUsers.add(r.userId);
      }
    }

    type Planned = {
      user: (typeof active)[number];
      plan: ReturnType<typeof resolveChannels>;
      notifId?: string;
      delivered: Set<NotifyChannel>;
    };

    const planned: Planned[] = [];
    for (const user of active) {
      if (throttledUsers.has(user.id)) continue;
      const plan = resolveChannels({
        global,
        prefs: user.notifyPrefs,
        category: input.category,
        hasDiscord: Boolean(user.discordId) && hasDiscordBot,
        hasEmail: Boolean(user.email) && !user.testExpiresAt && hasEmailProvider,
        trackSlug: input.trackSlug,
        critical: input.critical,
        forceEmail: input.forceEmail,
        onlyChannels: input.onlyChannels,
      });
      if (plan.inApp || plan.discord || plan.email) {
        planned.push({ user, plan, delivered: new Set() });
      }
    }

    if (!planned.length) {
      return { total: active.length, reached: 0, inApp: 0, discord: 0, email: 0, failed: 0, throttled: throttledUsers.size };
    }

    // 1. Bulk-insert In-App notifications (and dedupe on (userId, dedupeKey))
    const inAppTargets = planned.filter((p) => p.plan.inApp);
    const insertedByUser = new Map<string, string>();
    if (inAppTargets.length) {
      const rows = await db
        .insert(notifications)
        .values(
          inAppTargets.map((p) => ({
            userId: p.user.id,
            category: input.category,
            title: input.title.slice(0, 200),
            body: input.body.slice(0, 2000),
            url: urlForUser(p.user.id),
            actorId: input.actorId ?? null,
            dedupeKey: input.dedupeKey ?? null,
            channels: ["in_app"],
          })),
        )
        .onConflictDoNothing()
        .returning({ id: notifications.id, userId: notifications.userId });
      for (const r of rows) insertedByUser.set(r.userId, r.id);
    }

    // For non-inApp recipients with a dedupeKey, claim once in kv in a single batch.
    const nonInAppTargets = planned.filter((p) => !p.plan.inApp);
    const claimedKeys =
      input.dedupeKey && nonInAppTargets.length
        ? await claimOnceBatch(nonInAppTargets.map((p) => `notify:once:${p.user.id}:${input.dedupeKey}`))
        : null;

    // Filter out dedupe-conflicted users.
    const eligible: Planned[] = [];
    for (const p of planned) {
      if (p.plan.inApp) {
        const id = insertedByUser.get(p.user.id);
        if (!id) continue; // dedupe conflict
        p.notifId = id;
        p.delivered.add("in_app");
        eligible.push(p);
      } else {
        if (claimedKeys && !claimedKeys.has(`notify:once:${p.user.id}:${input.dedupeKey}`)) continue;
        eligible.push(p);
      }
    }

    const inAppCount = insertedByUser.size;
    let discordCount = 0;
    let emailCount = 0;
    let failedCount = 0;

    // 1b. Mirror in-app notifications to subscribed Web Push devices concurrently (never blocks Discord/Email).
    if (insertedByUser.size > 0) {
      void sendWebPushToUsers([...insertedByUser.keys()], {
        title: input.title,
        body: input.body,
        url: safeUrl ?? "/notifications",
        tag: input.pushTag ?? input.category,
        requireInteraction: input.pushRequireInteraction,
        notificationIdsByUser: insertedByUser,
      });
    }

    // 2. Send Discord DMs with bounded concurrency; fall back to Email whenever Discord fails.
    const sharedDiscordText =
      input.discordText ?? (input.urlByUserId ? null : defaultDiscordMessage(input.title, input.body, safeUrl));
    const dmTargets = eligible.filter((p) => p.plan.discord && p.user.discordId);
    const emailFallbackUsers = new Set<string>();

    for (let i = 0; i < dmTargets.length; i += DISCORD_CONCURRENCY) {
      const chunk = dmTargets.slice(i, i + DISCORD_CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (p) => {
          const dmText = sharedDiscordText ?? defaultDiscordMessage(input.title, input.body, urlForUser(p.user.id));
          return { p, res: await sendDmResult(p.user.discordId!, dmText) };
        }),
      );
      for (const { p, res } of results) {
        if (res.ok) {
          discordCount++;
          p.delivered.add("discord");
        } else {
          failedCount++;
          if (p.plan.fallbackToEmailOnDiscordFailure) {
            emailFallbackUsers.add(p.user.id);
          }
        }
      }
    }

    // 3. Flush Email queue (single vs batch)
    const emailTargets = eligible.filter(
      (p) => !p.user.testExpiresAt && p.user.email && (p.plan.email || emailFallbackUsers.has(p.user.id)),
    );
    const emailQueue: NotificationEmailInput[] = emailTargets.map((p) => ({
      to: p.user.email,
      userId: p.user.id,
      category: input.category,
      title: input.title,
      body: input.body,
      url: urlForUser(p.user.id),
      discordInviteUrl: global.discordInviteUrl ?? null,
      socialLinks: global.socialLinks,
      replyTo: global.replyToEmail ?? null,
      footerNote: global.emailFooterNote ?? null,
      forced: Boolean(input.forceEmail),
      emailTemplate: input.emailTemplate ?? null,
      emailBannerLabel: input.emailBannerLabel ?? null,
      emailCtaLabel: input.emailCtaLabel ?? null,
    }));

    let emailError: string | undefined;
    if (emailQueue.length === 1) {
      const res = await sendEmail(emailQueue[0]);
      if (res.ok) {
        emailCount++;
        emailTargets[0].delivered.add("email");
        await setKv(EMAIL_ERROR_KEY, "").catch(() => {});
      } else {
        failedCount++;
        emailError = res.error ?? "Email delivery failed.";
        await setKv(EMAIL_ERROR_KEY, emailError).catch(() => {});
      }
    } else if (emailQueue.length > 1) {
      const res = await sendEmailBatch(emailQueue);
      emailCount += res.sent;
      failedCount += res.failed;
      if (res.error) {
        emailError = res.error;
        await setKv(EMAIL_ERROR_KEY, emailError).catch(() => {});
      } else if (res.sent > 0) {
        await setKv(EMAIL_ERROR_KEY, "").catch(() => {});
      }
      const deliveredSet = new Set(res.deliveredUserIds);
      for (const p of emailTargets) {
        if (deliveredSet.has(p.user.id)) p.delivered.add("email");
      }
    }

    // 4. Update `notifications.channels` accurately (non-fatal: never overwrite delivery counts on a DB blip).
    const toUpdate = eligible.filter((p) => p.notifId && p.delivered.size > 1);
    if (toUpdate.length) {
      try {
        const byCombo = new Map<string, { channels: NotifyChannel[]; ids: string[] }>();
        for (const p of toUpdate) {
          const channels = [...p.delivered].sort() as NotifyChannel[];
          const key = channels.join(",");
          const entry = byCombo.get(key) ?? { channels, ids: [] };
          entry.ids.push(p.notifId!);
          byCombo.set(key, entry);
        }
        await Promise.all(
          [...byCombo.values()].map(({ channels, ids }) =>
            db.update(notifications).set({ channels }).where(inArray(notifications.id, ids)),
          ),
        );
      } catch (e) {
        console.error("[notify] channels metadata update failed", (e as Error).message);
      }
    }

    const reached = eligible.filter((p) => p.delivered.size > 0).length;
    return {
      total: active.length,
      reached,
      inApp: inAppCount,
      discord: discordCount,
      email: emailCount,
      failed: failedCount,
      throttled: throttledUsers.size,
      ...(emailError ? { emailError } : {}),
    };
  } catch (e) {
    console.error("[notify] notifyMany failed", (e as Error).message);
    return { total: uniqueIds.length, reached: 0, inApp: 0, discord: 0, email: 0, failed: uniqueIds.length };
  }
}

export async function notifyUser(userId: string | null | undefined, input: NotifyInput): Promise<NotifyResult> {
  if (!userId) return { total: 0, reached: 0, inApp: 0, discord: 0, email: 0, failed: 0 };
  return notifyMany([userId], input);
}

/** Notify all admins (and optionally developers) under `admin_ops`. */
export async function notifyAdmins(input: Omit<NotifyInput, "category"> & { includeDevelopers?: boolean }) {
  const where = input.includeDevelopers
    ? and(eq(users.banned, false), isNull(users.testExpiresAt), or(eq(users.isAdmin, true), eq(users.isDeveloper, true)))
    : and(eq(users.banned, false), isNull(users.testExpiresAt), eq(users.isAdmin, true));
  const rows = await db.select({ id: users.id }).from(users).where(where);
  const ids = rows.map((r) => r.id).filter((id) => id !== input.actorId);
  return notifyMany(ids, { ...input, category: "admin_ops" });
}

// ---------------------------------------------------------------------------
// Inbox queries & actions
// ---------------------------------------------------------------------------

/** Request-memoized so layout + page don't query Postgres twice for the same count. */
export const unreadNotificationCount = cache(async (userId: string): Promise<number> => {
  const [{ n }] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return n;
});

export async function listNotifications(
  userId: string,
  opts: { unreadOnly?: boolean; category?: NotifyCategory; limit?: number } = {},
) {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        opts.unreadOnly ? isNull(notifications.readAt) : undefined,
        opts.category ? eq(notifications.category, opts.category) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(opts.limit ?? 60);
}

export async function markNotificationRead(userId: string, id: string) {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId), isNull(notifications.readAt)));
}

/** Mark a notification as both read and clicked (preserves first timestamps). Returns true if updated. */
export async function markNotificationClicked(userId: string, id: string): Promise<boolean> {
  const now = new Date().toISOString();
  const rows = await db
    .update(notifications)
    .set({
      readAt: sql`coalesce(${notifications.readAt}, ${now}::timestamptz)`,
      clickedAt: sql`coalesce(${notifications.clickedAt}, ${now}::timestamptz)`,
    })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId), or(isNull(notifications.readAt), isNull(notifications.clickedAt))))
    .returning({ id: notifications.id });
  return rows.length > 0;
}

export async function markAllNotificationsRead(userId: string) {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}

export type NotifyEventKind = "discord_nudge_click" | "discord_linked" | "prefs_updated";
const VALID_SOURCES = new Set(["nudge", "bell", "inbox", "email", "me", "bot", "onboarding"] as const);
export type NotifyEventSource = "nudge" | "bell" | "inbox" | "email" | "me" | "bot" | "onboarding";

export function sanitizeNotifySource(raw: string | null | undefined, fallback: NotifyEventSource = "me"): NotifyEventSource {
  const s = (raw ?? "").trim().toLowerCase();
  return VALID_SOURCES.has(s as NotifyEventSource) ? (s as NotifyEventSource) : fallback;
}

/** Record a notification/Discord funnel event for the Growth dashboard. Never throws. */
export async function recordNotificationEvent(userId: string, kind: NotifyEventKind, source: NotifyEventSource) {
  try {
    await db.insert(notificationEvents).values({ userId, kind, source });
  } catch (e) {
    console.error("[notify] event log failed", (e as Error).message);
  }
}

// ---------------------------------------------------------------------------
// User preferences & roles
// ---------------------------------------------------------------------------

export async function getUserNotifyContext(user: { id: string; isAdmin: boolean; isDeveloper: boolean }) {
  const [coachRows, currentSem] = await Promise.all([
    db
      .select({ id: coaches.userId })
      .from(coaches)
      .where(and(eq(coaches.userId, user.id), isNotNull(coaches.approvedAt), isNull(coaches.leftAt)))
      .limit(1),
    db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1),
  ]);

  const semId = currentSem[0]?.id;
  const [trainerRows, headRows, enrolledTracks] = semId
    ? await Promise.all([
        db
          .select({ trackSlug: trackTrainers.trackSlug })
          .from(trackTrainers)
          .where(and(eq(trackTrainers.userId, user.id), eq(trackTrainers.semesterId, semId)))
          .limit(1),
        db
          .select({ userId: semesterHeads.userId })
          .from(semesterHeads)
          .where(and(eq(semesterHeads.userId, user.id), eq(semesterHeads.semesterId, semId)))
          .limit(1),
        db
          .select({ slug: tracks.slug, name: tracks.name })
          .from(trackStudents)
          .innerJoin(tracks, eq(tracks.slug, trackStudents.trackSlug))
          .where(and(eq(trackStudents.userId, user.id), eq(trackStudents.semesterId, semId))),
      ])
    : [[], [], []];

  return {
    roles: {
      isCoach: coachRows.length > 0,
      isTrainer: trainerRows.length > 0 || headRows.length > 0,
      isAdmin: user.isAdmin,
      isDeveloper: user.isDeveloper,
    },
    enrolledTracks,
  };
}

export async function updateUserNotifyPrefs(
  userId: string,
  patch: {
    categories: Partial<Record<NotifyCategory, { inApp: boolean; discord: boolean; email: boolean }>>;
    mutedTracks: string[];
    discordFallbackToEmail: boolean;
  },
) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ notifyPrefs: users.notifyPrefs })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!row) return;
    const current = row.notifyPrefs ?? {};
    const unsubSet = new Set<NotifyCategory>(current.emailUnsubscribed ?? []);
    const mergedCategories = { ...current.categories };
    for (const [k, v] of Object.entries(patch.categories) as [NotifyCategory, { inApp: boolean; discord: boolean; email: boolean }][]) {
      mergedCategories[k] = v;
      // Re-enabling email clears any previous email unsubscribe for that category.
      if (v.email) unsubSet.delete(k);
    }
    const next: NotifyPrefs = {
      ...current,
      categories: mergedCategories,
      emailUnsubscribed: [...unsubSet],
      mutedTracks: patch.mutedTracks,
      discordFallbackToEmail: patch.discordFallbackToEmail,
    };
    await tx.update(users).set({ notifyPrefs: next }).where(eq(users.id, userId));
  });
}

export async function unsubscribeEmailCategory(userId: string, category: NotifyCategory): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return false;
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ notifyPrefs: users.notifyPrefs })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!row) return false;
    const current = row.notifyPrefs ?? {};
    const cat = effectiveCategoryPrefs(current, category);
    const unsubSet = new Set<NotifyCategory>(current.emailUnsubscribed ?? []);
    unsubSet.add(category);
    const next: NotifyPrefs = {
      ...current,
      categories: {
        ...current.categories,
        [category]: { ...cat, email: false },
      },
      emailUnsubscribed: [...unsubSet],
    };
    await tx.update(users).set({ notifyPrefs: next }).where(eq(users.id, userId));
    return true;
  });
}

// ---------------------------------------------------------------------------
// Broadcasts & Audience Targeting (Admins, Heads, Trainers)
// ---------------------------------------------------------------------------

export async function resolveAudienceIds(scope: string): Promise<string[]> {
  const realActiveUser = and(eq(users.banned, false), isNull(users.testExpiresAt));
  if (scope === "all") {
    const rows = await db.select({ id: users.id }).from(users).where(realActiveUser);
    return rows.map((r) => r.id);
  }
  if (scope === "verified") {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(realActiveUser, isNotNull(users.cfHandle)));
    return rows.map((r) => r.id);
  }
  if (scope === "unverified") {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(realActiveUser, isNull(users.cfHandle)));
    return rows.map((r) => r.id);
  }
  if (scope === "unlinked_discord") {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(realActiveUser, isNull(users.discordId)));
    return rows.map((r) => r.id);
  }
  if (scope === "coaches") {
    const rows = await db
      .select({ id: coaches.userId })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(realActiveUser, isNotNull(coaches.approvedAt), isNull(coaches.leftAt)));
    return rows.map((r) => r.id);
  }
  if (scope === "trainers") {
    const [current] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1);
    if (!current) return [];
    const [tRows, hRows] = await Promise.all([
      db
        .select({ id: trackTrainers.userId })
        .from(trackTrainers)
        .innerJoin(users, eq(users.id, trackTrainers.userId))
        .where(and(eq(trackTrainers.semesterId, current.id), realActiveUser)),
      db
        .select({ id: semesterHeads.userId })
        .from(semesterHeads)
        .innerJoin(users, eq(users.id, semesterHeads.userId))
        .where(and(eq(semesterHeads.semesterId, current.id), realActiveUser)),
    ]);
    return [...new Set([...tRows.map((r) => r.id), ...hRows.map((r) => r.id)])];
  }
  if (scope === "admins") {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(realActiveUser, or(eq(users.isAdmin, true), eq(users.isDeveloper, true))));
    return rows.map((r) => r.id);
  }
  if (scope.startsWith("batch:")) {
    const year = Number(scope.slice(6));
    if (!Number.isInteger(year)) return [];
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(realActiveUser, eq(users.batch, year)));
    return rows.map((r) => r.id);
  }
  if (scope.startsWith("track:")) {
    const slug = scope.slice(6);
    const [current] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1);
    if (!current) return [];
    const rows = await db
      .select({ id: trackStudents.userId })
      .from(trackStudents)
      .innerJoin(users, eq(users.id, trackStudents.userId))
      .where(and(eq(trackStudents.semesterId, current.id), eq(trackStudents.trackSlug, slug), realActiveUser));
    return rows.map((r) => r.id);
  }
  return [];
}

export async function sendBroadcast(
  actorId: string,
  opts: {
    scope: string;
    category: NotifyCategory;
    title: string;
    body: string;
    url?: string | null;
    discordText?: string;
    emailTemplate?: EmailTemplateId | null;
    emailBannerLabel?: string | null;
    emailCtaLabel?: string | null;
    critical?: boolean;
    forceEmail?: boolean;
    onlyChannels?: NotifyChannel[];
    testOnly?: boolean;
  },
): Promise<NotifyResult> {
  const targetIds = opts.testOnly ? [actorId] : await resolveAudienceIds(opts.scope);
  const trackSlug = opts.scope.startsWith("track:") ? opts.scope.slice(6) : null;
  // 5-minute idempotency window prevents accidental double-sends from retries or double-clicks.
  const bucket = Math.floor(Date.now() / 300_000);
  const channelsKey = [...(opts.onlyChannels ?? [])].sort().join(",");
  const hash = createHash("sha256")
    .update(
      `${actorId}:${opts.scope}:${opts.category}:${opts.title}:${opts.body}:${opts.discordText ?? ""}:${opts.emailTemplate ?? ""}:${opts.emailBannerLabel ?? ""}:${opts.emailCtaLabel ?? ""}:${opts.url ?? ""}:${channelsKey}:${Boolean(opts.critical)}:${Boolean(opts.forceEmail)}:${bucket}`,
    )
    .digest("hex")
    .slice(0, 16);
  const dedupeKey = opts.testOnly ? null : `broadcast:${hash}`;

  const result = await notifyMany(targetIds, {
    category: opts.category,
    title: opts.testOnly ? `[TEST] ${opts.title}` : opts.title,
    body: opts.body,
    url: opts.url,
    discordText: opts.discordText,
    emailTemplate: opts.emailTemplate,
    emailBannerLabel: opts.emailBannerLabel,
    emailCtaLabel: opts.emailCtaLabel,
    actorId,
    trackSlug,
    dedupeKey,
    critical: opts.critical,
    forceEmail: opts.forceEmail,
    skipRateLimit: true,
    onlyChannels: opts.onlyChannels,
  });

  if (!opts.testOnly && result.reached > 0) {
    await db.insert(notificationBatches).values({
      actorId,
      scope: opts.scope,
      category: opts.category,
      title: opts.title.slice(0, 200),
      body: opts.body.slice(0, 2000),
      url: sanitizeNotificationUrl(opts.url),
      totalTargets: result.total,
      inAppSent: result.inApp,
      discordSent: result.discord,
      emailSent: result.email,
      failedCount: result.failed,
    });
  }
  return result;
}

export async function recentNotificationBatches(limit = 25) {
  return db
    .select({
      batch: notificationBatches,
      actorHandle: users.cfHandle,
      actorEmail: users.email,
    })
    .from(notificationBatches)
    .leftJoin(users, eq(users.id, notificationBatches.actorId))
    .orderBy(desc(notificationBatches.createdAt))
    .limit(limit);
}

/**
 * From the sync cron: once per Amman day, notify users subscribed to `daily`
 * when today's Daily Gud problems and/or today's active HIIT question drop.
 */
export async function notifyDailyDrops() {
  const today = dayKey(new Date());
  const [todaysDaily, todaysHiit] = await Promise.all([
    db.select({ problemName: dailyProblems.problemName, tier: dailyProblems.tier }).from(dailyProblems).where(eq(dailyProblems.day, today)),
    db
      .select({
        id: hiitDays.id,
        dayNumber: hiitDays.dayNumber,
        title: hiitDays.title,
        editionName: hiitEditions.name,
      })
      .from(hiitDays)
      .innerJoin(hiitEditions, eq(hiitEditions.id, hiitDays.editionId))
      .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt), isNull(hiitDays.deletedAt), eq(hiitDays.day, today))),
  ]);

  if (!todaysDaily.length && !todaysHiit.length) return;
  let allIds: string[] | null = null;
  const getAllIds = async () => (allIds ??= await resolveAudienceIds("all"));

  if (todaysDaily.length) {
    const key = `notify:daily-gud:${today}`;
    const [done] = await db.select({ key: kv.key }).from(kv).where(eq(kv.key, key));
    if (!done) {
      const ids = await getAllIds();
      const res = await notifyMany(ids, {
        category: "daily",
        title: `Daily Gud is live (${today})`,
        body: `Today's ${todaysDaily.length} Daily Gud problems are ready on PXL Arena. Race for first blood!`,
        url: "/daily",
        dedupeKey: `daily-gud:${today}`,
      });
      if (res.failed === 0) await claimOnceBatch([key]);
    }
  }

  for (const h of todaysHiit) {
    const key = `notify:hiit-day:${h.id}`;
    const [done] = await db.select({ key: kv.key }).from(kv).where(eq(kv.key, key));
    if (done) continue;
    const ids = await getAllIds();
    const res = await notifyMany(ids, {
      category: "daily",
      title: `${h.editionName} · Day ${h.dayNumber}: ${h.title}`,
      body: `Today's HIIT question just unlocked! Solve it before Amman midnight to keep your streak alive.`,
      url: "/hiit",
      dedupeKey: `hiit-day:${h.id}`,
    });
    if (res.failed === 0) await claimOnceBatch([key]);
  }
}

/**
 * Dry-run channel resolution for a set of recipients so composers can show
 * exact Discord DM vs Backup Email vs In-App counts before sending.
 */
export async function previewAudienceReach(
  userIds: string[],
  opts: {
    category: NotifyCategory;
    trackSlug?: string | null;
    critical?: boolean;
    forceEmail?: boolean;
    onlyChannels?: NotifyChannel[];
  },
): Promise<AudienceReach> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (!uniqueIds.length) return { total: 0, inApp: 0, discord: 0, emailBackup: 0 };

  const [global, rows] = await Promise.all([
    getNotifyConfig(),
    db
      .select({
        id: users.id,
        email: users.email,
        discordId: users.discordId,
        notifyPrefs: users.notifyPrefs,
        banned: users.banned,
        testExpiresAt: users.testExpiresAt,
      })
      .from(users)
      .where(inArray(users.id, uniqueIds)),
  ]);

  const active = rows.filter((u) => !u.banned);
  const hasDiscordBot = discordConfigured();
  const hasEmailProvider = emailConfigured();

  let inApp = 0;
  let discord = 0;
  let emailBackup = 0;
  for (const u of active) {
    const plan = resolveChannels({
      global,
      prefs: u.notifyPrefs,
      category: opts.category,
      hasDiscord: Boolean(u.discordId) && hasDiscordBot,
      hasEmail: Boolean(u.email) && !u.testExpiresAt && hasEmailProvider,
      trackSlug: opts.trackSlug,
      critical: opts.critical,
      forceEmail: opts.forceEmail,
      onlyChannels: opts.onlyChannels,
    });
    if (plan.inApp) inApp++;
    if (plan.discord) discord++;
    if (plan.email) emailBackup++;
  }

  return { total: active.length, inApp, discord, emailBackup };
}

/** Dry-run reach counts for a named broadcast/audience scope (e.g. "all", "track:beginner", "coaches"). */
export async function previewScopeReach(
  scope: string,
  opts: { category: NotifyCategory; critical?: boolean; forceEmail?: boolean; onlyChannels?: NotifyChannel[] },
): Promise<AudienceReach> {
  const ids = await resolveAudienceIds(scope);
  const trackSlug = scope.startsWith("track:") ? scope.slice(6) : null;
  return previewAudienceReach(ids, { ...opts, trackSlug });
}
