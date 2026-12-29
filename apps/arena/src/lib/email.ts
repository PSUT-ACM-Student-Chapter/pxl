import { hmac, safeEqual } from "./crypto";
import {
  absoluteUrl,
  type AttendanceEmailInput,
  type EmailTemplateId,
  emailSiteUrl,
  escapeHtml,
  renderAttendanceEmailTemplate,
  renderNotificationEmailTemplate,
} from "./email-templates";
import {
  type ClubSocialLinks,
  DEFAULT_REPLY_TO_EMAIL,
  isNotifyCategory,
  type NotifyCategory,
  sanitizeReplyToEmail,
} from "./notify-rules";

export { absoluteUrl, escapeHtml, type AttendanceEmailInput, type EmailTemplateId };

// Outbound email via Resend's REST API (zero extra npm dependencies).
// Set RESEND_API_KEY (and optionally EMAIL_FROM / EMAIL_REPLY_TO).
// EMAIL_API_BASE exists only for local testing against a fake server.
// Sending never throws: an email outage must not break Arena actions.

const API = () => process.env.EMAIL_API_BASE?.trim() || "https://api.resend.com";
const SITE = emailSiteUrl;
export const emailFrom = () => process.env.EMAIL_FROM?.trim() || "PXL Arena <arena@psutacm.com>";
export const emailReplyTo = () => sanitizeReplyToEmail(process.env.EMAIL_REPLY_TO) ?? DEFAULT_REPLY_TO_EMAIL;
const apiKey = () => process.env.RESEND_API_KEY?.trim() || "";

export function emailConfigured(): boolean {
  return Boolean(apiKey());
}

/** Signed token for one-click email unsubscribe: `<userId>.<category>.<sig>`. */
export function makeUnsubscribeToken(userId: string, category: NotifyCategory): string {
  const sig = hmac(`unsub:${userId}:${category}`);
  return `${userId}.${category}.${sig}`;
}

/** Verify an unsubscribe token and return its payload, or null if invalid. */
export function verifyUnsubscribeToken(token: string): { userId: string; category: NotifyCategory } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, category, sig] = parts;
  if (!userId || !isNotifyCategory(category) || !sig) return null;
  try {
    const expected = hmac(`unsub:${userId}:${category}`);
    if (!safeEqual(sig, expected)) return null;
    return { userId, category };
  } catch {
    return null;
  }
}

export function unsubscribeUrl(userId: string, category: NotifyCategory): string {
  return `${SITE()}/api/notifications/unsubscribe?token=${encodeURIComponent(makeUnsubscribeToken(userId, category))}`;
}

export type NotificationEmailInput = {
  to: string;
  /** Arena user UUID when sending to an Arena member; omit for non-Arena external recipients. */
  userId?: string | null;
  category: NotifyCategory;
  title: string;
  body: string;
  url?: string | null;
  discordInviteUrl?: string | null;
  socialLinks?: ClubSocialLinks | null;
  /** Optional Reply-To email address configured in admin settings. */
  replyTo?: string | null;
  /** Optional shared club footer tagline configured in admin settings. */
  footerNote?: string | null;
  /** True when the sender explicitly forced email delivery (in addition to Discord DM). */
  forced?: boolean;
  /** Optional themed email template preset (falls back to category default). */
  emailTemplate?: EmailTemplateId | null;
  /** Optional custom banner headline overriding the template default. */
  emailBannerLabel?: string | null;
  /** Optional custom CTA button label overriding the template default. */
  emailCtaLabel?: string | null;
};

export function renderNotificationEmail(input: NotificationEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const unsubUrl = input.userId ? unsubscribeUrl(input.userId, input.category) : null;
  const rendered = renderNotificationEmailTemplate(
    {
      category: input.category,
      title: input.title,
      body: input.body,
      url: input.url,
      discordInviteUrl: input.discordInviteUrl,
      socialLinks: input.socialLinks,
      replyTo: input.replyTo,
      footerNote: input.footerNote,
      forced: input.forced,
      emailTemplate: input.emailTemplate,
      emailBannerLabel: input.emailBannerLabel,
      emailCtaLabel: input.emailCtaLabel,
      unsubscribeUrl: unsubUrl,
    },
    { fallbackReplyTo: emailReplyTo() },
  );
  return {
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: rendered.headers,
  };
}

/** Render a polished attendance confirmation email with Confirm / Decline action buttons. */
export function renderAttendanceEmail(input: AttendanceEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  return renderAttendanceEmailTemplate(input, { fallbackReplyTo: emailReplyTo() });
}

type ResendPayloadItem = {
  from: string;
  to: [string];
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  reply_to?: string;
};

function buildResendItem(
  to: string,
  rendered: { subject: string; html: string; text: string; headers: Record<string, string> },
  replyTo?: string | null,
): ResendPayloadItem {
  const cleanReplyTo = sanitizeReplyToEmail(replyTo) ?? emailReplyTo();
  return {
    from: emailFrom(),
    to: [to],
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: rendered.headers,
    reply_to: cleanReplyTo,
  };
}

async function postSingleResendEmail(
  key: string,
  payload: ResendPayloadItem,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${API()}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      const msg = data.message ?? `Email provider answered ${res.status}`;
      console.error("[email] send failed", msg);
      return { ok: false, error: msg };
    }
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message;
    console.error("[email] send failed", msg);
    return { ok: false, error: msg };
  }
}

async function postResendBatch<T>(
  key: string,
  items: T[],
  toPayload: (item: T) => ResendPayloadItem,
  onDelivered: (chunk: T[]) => void,
  logTag: string,
): Promise<{ sent: number; failed: number; error?: string }> {
  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;
  const CHUNK = 100;
  for (let i = 0; i < items.length; i += CHUNK) {
    if (i > 0) await new Promise((r) => setTimeout(r, 550));
    const chunk = items.slice(i, i + CHUNK);
    try {
      const res = await fetch(`${API()}/emails/batch`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(chunk.map(toPayload)),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        const msg = data.message ?? `Email provider answered ${res.status}`;
        console.error(`[email] ${logTag} failed`, msg);
        firstError ??= msg;
        failed += chunk.length;
      } else {
        sent += chunk.length;
        onDelivered(chunk);
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error(`[email] ${logTag} failed`, msg);
      firstError ??= msg;
      failed += chunk.length;
    }
  }
  return { sent, failed, ...(firstError ? { error: firstError } : {}) };
}

export async function sendEmail(input: NotificationEmailInput): Promise<{ ok: boolean; error?: string }> {
  const key = apiKey();
  if (!key) return { ok: false, error: "RESEND_API_KEY is not set." };
  const rendered = renderNotificationEmail(input);
  return postSingleResendEmail(key, buildResendItem(input.to, rendered, input.replyTo));
}

/** Send up to 100 emails per batch request via Resend's batch endpoint. Never throws. */
export async function sendEmailBatch(
  items: NotificationEmailInput[],
): Promise<{ sent: number; failed: number; deliveredUserIds: string[]; error?: string }> {
  const key = apiKey();
  if (items.length === 0) return { sent: 0, failed: 0, deliveredUserIds: [] };
  if (!key) return { sent: 0, failed: items.length, deliveredUserIds: [], error: "RESEND_API_KEY is not set." };

  const deliveredUserIds: string[] = [];
  const res = await postResendBatch(
    key,
    items,
    (item) => buildResendItem(item.to, renderNotificationEmail(item), item.replyTo),
    (chunk) => {
      for (const item of chunk) {
        if (item.userId) deliveredUserIds.push(item.userId);
      }
    },
    "batch",
  );
  return { ...res, deliveredUserIds };
}

/**
 * Send attendance confirmation emails via Resend (single or chunked batch up to 100/request).
 * Returns which tagged response IDs were delivered so callers only mark delivered responses as pending.
 */
export async function sendAttendanceEmailBatch<T extends AttendanceEmailInput & { responseId: string }>(
  items: T[],
): Promise<{ sent: number; failed: number; deliveredResponseIds: Set<string>; error?: string }> {
  const key = apiKey();
  const deliveredResponseIds = new Set<string>();
  if (items.length === 0) return { sent: 0, failed: 0, deliveredResponseIds };
  if (!key) return { sent: 0, failed: items.length, deliveredResponseIds, error: "RESEND_API_KEY is not set." };

  if (items.length === 1) {
    const item = items[0];
    const r = await postSingleResendEmail(key, buildResendItem(item.to, renderAttendanceEmail(item), item.replyTo));
    if (r.ok) {
      deliveredResponseIds.add(item.responseId);
      return { sent: 1, failed: 0, deliveredResponseIds };
    }
    return { sent: 0, failed: 1, deliveredResponseIds, error: r.error };
  }

  const res = await postResendBatch(
    key,
    items,
    (item) => buildResendItem(item.to, renderAttendanceEmail(item), item.replyTo),
    (chunk) => {
      for (const item of chunk) deliveredResponseIds.add(item.responseId);
    },
    "attendance batch",
  );
  return { ...res, deliveredResponseIds };
}
