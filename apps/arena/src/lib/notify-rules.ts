// Pure notification categories, preferences and precedence rules.
// Shared by server dispatchers, client settings forms, and unit tests (no DB or server-only imports).

export type NotifyChannel = "in_app" | "discord" | "email";

export type NotifyRoleGroup = "member" | "coach" | "trainer" | "admin";

export type ChannelPrefs = {
  inApp: boolean;
  discord: boolean;
  email: boolean;
};

export type CategoryMeta = {
  label: string;
  hint: string;
  group: NotifyRoleGroup;
  defaults: ChannelPrefs;
  /** False for categories that don't have an automatic sender wired up yet (hidden from user settings). */
  active?: boolean;
};

export const NOTIFICATION_CATEGORIES = {
  // Member-facing categories
  coaching: {
    label: "Coaching",
    hint: "Offers, new problem blocks, assignments, hints, feedback and renewals",
    group: "member",
    defaults: { inApp: true, discord: true, email: true },
  },
  training: {
    label: "Training tracks & sheets",
    hint: "New lectures, resources, problem sets and announcements in your tracks",
    group: "member",
    defaults: { inApp: true, discord: true, email: true },
  },
  duels: {
    label: "Duels",
    hint: "Incoming duel challenges and when opponents accept or decline",
    group: "member",
    defaults: { inApp: true, discord: true, email: false },
  },
  daily: {
    label: "Daily challenges (Daily Gud & HIIT)",
    hint: "When new daily problems drop (Amman midnight)",
    group: "member",
    defaults: { inApp: true, discord: false, email: false },
  },
  reminders: {
    label: "Smart reminders",
    hint: "Nudges for unfinished blocks, lecture problem sets, open tournaments and HIIT streaks",
    group: "member",
    defaults: { inApp: true, discord: true, email: false },
  },
  minidivs: {
    label: "Mini Divs",
    hint: "New Mini Divs and 1-hour reminders",
    group: "member",
    defaults: { inApp: true, discord: true, email: false },
    active: false,
  },
  quests: {
    label: "Git Gud quests",
    hint: "Reminders before an active quest expires and breaks your combo",
    group: "member",
    defaults: { inApp: true, discord: true, email: false },
    active: false,
  },
  todo: {
    label: "To-do list",
    hint: "The day before an exam on your to-do list, if tasks are still open",
    group: "member",
    defaults: { inApp: true, discord: true, email: false },
  },
  requests: {
    label: "Help & requests",
    hint: "When the committee replies to your /help idea or bug report",
    group: "member",
    defaults: { inApp: true, discord: true, email: true },
  },
  events: {
    label: "Tournaments, events & announcements",
    hint: "Tournaments, contests, workshops, event invites and club-wide updates",
    group: "member",
    defaults: { inApp: true, discord: true, email: true },
  },
  digest: {
    label: "Weekly digest & suggested",
    hint: "Weekly recap, upcoming rounds and suggested problems for your rating",
    group: "member",
    defaults: { inApp: false, discord: false, email: true },
    active: false,
  },

  // Role-specific operational alerts (only shown to users who hold that role)
  coach_ops: {
    label: "Coach alerts",
    hint: "Trainee completions, rule misses, notes, pool requests and renewals",
    group: "coach",
    defaults: { inApp: true, discord: true, email: true },
  },
  trainer_ops: {
    label: "Trainer & head alerts",
    hint: "Track enrollment updates, lecture prep reminders and sheet summaries",
    group: "trainer",
    defaults: { inApp: true, discord: true, email: true },
    active: false,
  },
  admin_ops: {
    label: "Admin & developer alerts",
    hint: "New /help reports, approvals, allowlist expiries and system health",
    group: "admin",
    defaults: { inApp: true, discord: true, email: true },
  },
} as const satisfies Record<string, CategoryMeta>;

export type NotifyCategory = keyof typeof NOTIFICATION_CATEGORIES;

export const NOTIFY_CATEGORY_KEYS = Object.keys(NOTIFICATION_CATEGORIES) as NotifyCategory[];

export function isNotifyCategory(v: unknown): v is NotifyCategory {
  return typeof v === "string" && v in NOTIFICATION_CATEGORIES;
}

/** Stored per user in `users.notifyPrefs` (sparse: missing keys fall back to category defaults). */
export type NotifyPrefs = {
  categories?: Partial<Record<NotifyCategory, Partial<ChannelPrefs>>>;
  /** Categories where the user explicitly opted out of email (blocks Discord→Email fallback). */
  emailUnsubscribed?: NotifyCategory[];
  /** Track slugs the user muted for `training` notifications. */
  mutedTracks?: string[];
  /** When true, if Discord DM is enabled for a category but unlinked or fails, fall back to Email. */
  discordFallbackToEmail?: boolean;
};

export type ClubSocialLinks = {
  instagram?: string | null;
  linkedin?: string | null;
  website?: string | null;
};

/** Default Reply-To address for all outbound Arena emails when no custom override is configured. */
export const DEFAULT_REPLY_TO_EMAIL = "acm-club@std.psut.edu.jo";

/** Stored globally by admins in `kv` under `notify:config`. */
export type NotifyGlobalConfig = {
  channels: ChannelPrefs;
  categories: Record<NotifyCategory, boolean>;
  /** Global Discord server invite URL included in fallback emails & profile prompts. */
  discordInviteUrl?: string | null;
  /** Optional club social links (Instagram, LinkedIn, Website) shown in emails & community prompts. */
  socialLinks?: ClubSocialLinks;
  /** Reply-To email address configured in admin settings for outbound emails (defaults to acm-club@std.psut.edu.jo). */
  replyToEmail?: string | null;
  /** Optional custom tagline included in the shared footer of all outbound emails. */
  emailFooterNote?: string | null;
};

export function defaultGlobalConfig(): NotifyGlobalConfig {
  const categories = {} as Record<NotifyCategory, boolean>;
  for (const k of NOTIFY_CATEGORY_KEYS) categories[k] = true;
  return {
    channels: { inApp: true, discord: true, email: true },
    categories,
    discordInviteUrl: null,
    socialLinks: { instagram: null, linkedin: null, website: null },
    replyToEmail: DEFAULT_REPLY_TO_EMAIL,
    emailFooterNote: null,
  };
}

/** Effective per-category preference for a user, merging sparse overrides onto defaults. */
export function effectiveCategoryPrefs(prefs: NotifyPrefs | null | undefined, category: NotifyCategory): ChannelPrefs {
  const base = NOTIFICATION_CATEGORIES[category].defaults;
  const over = prefs?.categories?.[category];
  return {
    inApp: over?.inApp ?? base.inApp,
    discord: over?.discord ?? base.discord,
    email: over?.email ?? base.email,
  };
}

export function isTrackMuted(prefs: NotifyPrefs | null | undefined, trackSlug: string | null | undefined): boolean {
  if (!trackSlug || !prefs?.mutedTracks?.length) return false;
  return prefs.mutedTracks.includes(trackSlug);
}

export type ResolveInput = {
  global: NotifyGlobalConfig;
  prefs: NotifyPrefs | null | undefined;
  category: NotifyCategory;
  /** User has a linked Discord account. */
  hasDiscord: boolean;
  /** User has an email address. */
  hasEmail: boolean;
  /** Optional track slug for per-track muting. */
  trackSlug?: string | null;
  /** Admin-only mandatory notice: bypasses user opt-outs (still respects admin global channel switches). */
  critical?: boolean;
  /** Admin/committee override: send Email in addition to Discord DM (bypasses Discord-first email holdback). */
  forceEmail?: boolean;
  /** Optional channel restriction from sender (e.g. "email only" or "in-app + email"). */
  onlyChannels?: NotifyChannel[];
};

export type ResolvedDelivery = {
  inApp: boolean;
  discord: boolean;
  email: boolean;
  /** If Discord DM is attempted and fails at runtime, fall back to email. */
  fallbackToEmailOnDiscordFailure: boolean;
};

/**
 * Precedence rule:
 * 1. Admin global channel & category switches (unless critical for category).
 * 2. Sender channel filter (if provided).
 * 3. Recipient preferences & track mutes (bypassed when `critical` is true).
 * 4. Discord-first delivery: when Discord DM will be attempted, Email is held back as a
 *    fallback (only sent if Discord DM fails) unless `forceEmail` is explicitly set by
 *    an admin or committee member.
 */
export function resolveChannels(input: ResolveInput): ResolvedDelivery {
  const { global, prefs, category, hasDiscord, hasEmail, trackSlug, critical = false, forceEmail = false, onlyChannels } = input;
  const allowChannel = (ch: NotifyChannel) => !onlyChannels || onlyChannels.includes(ch);

  if (!critical && !global.categories[category]) {
    return { inApp: false, discord: false, email: false, fallbackToEmailOnDiscordFailure: false };
  }

  if (!critical && (category === "training" || category === "reminders") && isTrackMuted(prefs, trackSlug)) {
    return { inApp: false, discord: false, email: false, fallbackToEmailOnDiscordFailure: false };
  }

  const userPrefs = effectiveCategoryPrefs(prefs, category);
  const explicitEmailOff = Boolean(
    prefs?.emailUnsubscribed?.includes(category) ||
      (NOTIFICATION_CATEGORIES[category].defaults.email && prefs?.categories?.[category]?.email === false),
  );
  const fallbackOn = prefs?.discordFallbackToEmail ?? true;

  const inApp = global.channels.inApp && allowChannel("in_app") && (critical || userPrefs.inApp);
  const wantsDiscord = global.channels.discord && allowChannel("discord") && (critical || userPrefs.discord);
  const discord = wantsDiscord && hasDiscord;

  const emailAllowed = global.channels.email && allowChannel("email") && hasEmail;
  const forcedEmail = Boolean(forceEmail && emailAllowed && (critical || !explicitEmailOff));
  const wantsEmailDirectly = forcedEmail || (emailAllowed && (critical || userPrefs.email));
  const canFallbackToEmail = Boolean(
    emailAllowed && (critical || (!explicitEmailOff && (wantsEmailDirectly || (wantsDiscord && fallbackOn)))),
  );

  // Discord-first: when Discord DM will be attempted, hold Email as a backup unless forceEmail is set.
  if (discord) {
    return {
      inApp,
      discord: true,
      email: forcedEmail,
      fallbackToEmailOnDiscordFailure: !forcedEmail && canFallbackToEmail,
    };
  }

  const email = wantsEmailDirectly || Boolean(wantsDiscord && !hasDiscord && canFallbackToEmail);
  return { inApp, discord: false, email, fallbackToEmailOnDiscordFailure: false };
}

/**
 * Allow only safe same-origin relative paths (rejecting protocol-relative `//evil.com`)
 * or valid `https:` URLs. Returns null for empty or unsafe URLs.
 */
export function sanitizeNotificationUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 1024) return null;
  if (/^\/(?!\/)[\w\-./?=&%#]*$/.test(s)) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

const DISCORD_GG_PATH = /^\/([A-Za-z0-9-]{2,64})\/?$/;
const DISCORD_COM_INVITE_PATH = /^\/invite\/([A-Za-z0-9-]{2,64})\/?$/;

/** Allow only valid `https://` Discord invite URLs (discord.gg/<code> or discord.com/invite/<code>). */
export function sanitizeDiscordInviteUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 200) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "discord.gg") {
      const m = parsed.pathname.match(DISCORD_GG_PATH);
      return m ? `https://discord.gg/${m[1]}` : null;
    }
    if (host === "discord.com" || host === "www.discord.com") {
      const m = parsed.pathname.match(DISCORD_COM_INVITE_PATH);
      return m ? `https://discord.gg/${m[1]}` : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Allow only valid `https://` URLs for club social media links (Instagram, LinkedIn, Website). */
export function sanitizeSocialUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 240) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

export function sanitizeSocialLinks(raw: ClubSocialLinks | null | undefined): ClubSocialLinks {
  return {
    instagram: sanitizeSocialUrl(raw?.instagram),
    linkedin: sanitizeSocialUrl(raw?.linkedin),
    website: sanitizeSocialUrl(raw?.website),
  };
}

const PRINTABLE_ASCII_RE = /^[\x21-\x7e]+$/;
const UNSAFE_REPLY_TO_CHARS = /[\x00-\x1f\x7f\s,;"<>\\]/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALPHA_TLD_RE = /^[a-z]{2,}$/;

/** Validate and normalize a Reply-To / outbound email address (ASCII-only, header-injection safe, non-.local). */
export function sanitizeReplyToEmail(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s || s.length > 160 || !PRINTABLE_ASCII_RE.test(s) || UNSAFE_REPLY_TO_CHARS.test(s)) return null;
  const at = s.indexOf("@");
  if (at <= 0 || s.indexOf("@", at + 1) !== -1) return null;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  const labels = domain.split(".");
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (!DOMAIN_LABEL_RE.test(label)) return null;
  }
  const tld = labels[labels.length - 1];
  if (!ALPHA_TLD_RE.test(tld) || tld === "local") return null;
  return s;
}

/** Categories that currently have active triggers wired up. */
export const ACTIVE_NOTIFY_CATEGORY_KEYS = NOTIFY_CATEGORY_KEYS.filter(
  (k) => (NOTIFICATION_CATEGORIES[k] as CategoryMeta).active !== false,
);

/** Categories visible to a user based on their active roles on the platform. */
export function visibleCategoriesForRoles(roles: {
  isCoach?: boolean;
  isTrainer?: boolean;
  isAdmin?: boolean;
  isDeveloper?: boolean;
}): NotifyCategory[] {
  return ACTIVE_NOTIFY_CATEGORY_KEYS.filter((k) => {
    const g = NOTIFICATION_CATEGORIES[k].group;
    if (g === "member") return true;
    if (g === "coach") return Boolean(roles.isCoach);
    if (g === "trainer") return Boolean(roles.isTrainer);
    if (g === "admin") return Boolean(roles.isAdmin || roles.isDeveloper);
    return false;
  });
}

export type AudienceReach = {
  total: number;
  inApp: number;
  discord: number;
  emailBackup: number;
};

/** Sanitize optional global email footer tagline (single line, max 240 chars). */
export function sanitizeEmailFooterNote(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.slice(0, 240);
}

export const EMAIL_TEMPLATE_IDS = [
  "announcement",
  "contest",
  "training",
  "event",
  "reminder",
  "welcome",
  "custom",
] as const;

export type EmailTemplateId = (typeof EMAIL_TEMPLATE_IDS)[number];

const EMAIL_TEMPLATE_SET = new Set<string>(EMAIL_TEMPLATE_IDS);

export function isEmailTemplateId(v: unknown): v is EmailTemplateId {
  return typeof v === "string" && EMAIL_TEMPLATE_SET.has(v);
}

function stringFormField(form: FormData, key: string): string {
  const raw = form.get(key);
  return typeof raw === "string" ? raw : "";
}

/** Read optional sender-edited notification overrides submitted from NotificationComposerPreview. */
export function readNotifyOverrides(form: FormData): {
  title?: string;
  body?: string;
  discordText?: string;
  emailTemplate?: EmailTemplateId;
  emailBannerLabel?: string;
  emailCtaLabel?: string;
} {
  const title = stringFormField(form, "notifyTitle").trim().slice(0, 200) || undefined;
  const body = stringFormField(form, "notifyBody").trim().slice(0, 2000) || undefined;
  const discordText = stringFormField(form, "notifyDiscordText").trim().slice(0, 1900) || undefined;
  const rawTemplate = stringFormField(form, "notifyEmailTemplate").trim().slice(0, 32);
  const emailTemplate = isEmailTemplateId(rawTemplate) ? rawTemplate : undefined;
  const emailBannerLabel =
    stringFormField(form, "notifyEmailBanner").replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 60) || undefined;
  const emailCtaLabel =
    stringFormField(form, "notifyEmailCta").replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim().slice(0, 48) || undefined;
  return { title, body, discordText, emailTemplate, emailBannerLabel, emailCtaLabel };
}
