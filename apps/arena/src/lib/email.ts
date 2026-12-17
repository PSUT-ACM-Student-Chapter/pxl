import { hmac, safeEqual } from "./crypto";
import {
  type ClubSocialLinks,
  isNotifyCategory,
  NOTIFICATION_CATEGORIES,
  type NotifyCategory,
  sanitizeDiscordInviteUrl,
  sanitizeNotificationUrl,
  sanitizeReplyToEmail,
  sanitizeSocialLinks,
} from "./notify-rules";

// Outbound email via Resend's REST API (zero extra npm dependencies).
// Set RESEND_API_KEY (and optionally EMAIL_FROM, e.g. "PXL Arena <arena@psutacm.com>").
// EMAIL_API_BASE exists only for local testing against a fake server.
// Sending never throws: an email outage must not break Arena actions.

const API = () => process.env.EMAIL_API_BASE?.trim() || "https://api.resend.com";
const SITE = () => (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://arena.psutacm.com").replace(/\/$/, "");
export const emailFrom = () => process.env.EMAIL_FROM?.trim() || "PXL Arena <arena@psutacm.com>";
const apiKey = () => process.env.RESEND_API_KEY?.trim() || "";

export function emailConfigured(): boolean {
  return Boolean(apiKey());
}

/** Escape HTML special characters so user/title text never injects markup. */
export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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

export function absoluteUrl(pathOrUrl: string | null | undefined): string {
  const clean = sanitizeNotificationUrl(pathOrUrl);
  if (!clean) return SITE();
  if (/^https:\/\//i.test(clean)) return clean;
  const base = SITE().replace(/\/$/, "");
  return `${base}${clean.startsWith("/") ? clean : `/${clean}`}`;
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
  /** True when the sender explicitly forced email delivery (in addition to Discord DM). */
  forced?: boolean;
};

function renderEmailFooterParts(
  discordInviteUrl?: string | null,
  socialLinks?: ClubSocialLinks | null,
): {
  discordCalloutHtml: string;
  discordCalloutText: string;
  socialFooterHtml: string;
  socialText: string[];
} {
  const discordConnectUrl = `${SITE()}/auth/discord?src=email`;
  const discordInvite = sanitizeDiscordInviteUrl(discordInviteUrl);
  const socials = sanitizeSocialLinks(socialLinks);
  const socialEntries = [
    socials.instagram ? { label: "Instagram", url: socials.instagram } : null,
    socials.linkedin ? { label: "LinkedIn", url: socials.linkedin } : null,
    socials.website ? { label: "Website", url: socials.website } : null,
  ].filter((x): x is { label: string; url: string } => Boolean(x));

  const discordCalloutHtml = `
    <tr>
      <td style="padding:16px 20px;background:#eef2ff;border-top:2px solid #c7d2fe;font-size:12px;color:#1b2447;line-height:1.6;">
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">
          ⚡ Get faster alerts &amp; push notifications on Discord
        </div>
        Connect your Discord account with PXL Arena in one click to receive instant DMs and mobile/desktop push alerts for teammate matches, contests, and club updates.<br />
        <div style="margin-top:10px;">
          <a href="${escapeHtml(discordConnectUrl)}" style="display:inline-block;background:#5865f2;color:#ffffff;text-decoration:none;padding:7px 12px;border:2px solid #1b1b26;font-weight:700;font-size:12px;margin-right:8px;">
            CONNECT DISCORD →
          </a>${
            discordInvite
              ? `
          <a href="${escapeHtml(discordInvite)}" style="display:inline-block;background:#fffdf8;color:#1b2447;text-decoration:none;padding:7px 12px;border:2px solid #1b1b26;font-weight:700;font-size:12px;">
            JOIN DISCORD SERVER →
          </a>`
              : ""
          }
        </div>
      </td>
    </tr>`;

  const socialFooterHtml =
    socialEntries.length > 0
      ? `<div style="margin-top:8px;">Follow PSUT ACM: ${socialEntries
          .map((s) => `<a href="${escapeHtml(s.url)}" style="color:#1b2447;font-weight:700;">${escapeHtml(s.label)}</a>`)
          .join(" · ")}</div>`
      : "";

  const discordCalloutText = discordInvite
    ? `Get faster alerts & push notifications on Discord: connect your account in 1 click (${discordConnectUrl}) or join the PSUT ACM Discord server (${discordInvite}).`
    : `Get faster alerts & push notifications on Discord: connect your account in 1 click (${discordConnectUrl}).`;

  const socialText =
    socialEntries.length > 0
      ? [`Follow PSUT ACM: ${socialEntries.map((s) => `${s.label} (${s.url})`).join(" · ")}`]
      : [];

  return { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText };
}

export function renderNotificationEmail(input: NotificationEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const meta = NOTIFICATION_CATEGORIES[input.category];
  const ctaUrl = absoluteUrl(input.url);
  const unsubUrl = input.userId ? unsubscribeUrl(input.userId, input.category) : null;
  const settingsUrl = `${SITE()}/me?src=email#notifications`;
  const { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText } = renderEmailFooterParts(
    input.discordInviteUrl,
    input.socialLinks,
  );

  const cleanTitle = input.title.replace(/[\r\n\t]+/g, " ").trim();
  const subject = `[PXL Arena] ${cleanTitle}`.slice(0, 180);

  const manageLinksHtml = unsubUrl
    ? `<br />
        <a href="${escapeHtml(settingsUrl)}" style="color:#1b2447;">Manage notification settings</a> ·
        <a href="${escapeHtml(unsubUrl)}" style="color:#1b2447;">Unsubscribe from ${escapeHtml(meta.label)}</a>`
    : "";

  const bodyHtml = escapeHtml(input.body).replaceAll("\n", "<br />");
  const emailReasonLabel = input.forced ? "this email" : "this backup email";
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f4efe6;color:#1b1b26;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#fffdf8;border:3px solid #1b1b26;">
    <tr>
      <td style="background:#1b2447;color:#fffdf8;padding:14px 20px;border-bottom:3px solid #1b1b26;font-weight:700;font-size:14px;letter-spacing:0.5px;">
        PSUT ACM // PXL ARENA
        <span style="float:right;color:#7bf1a8;font-size:12px;">${escapeHtml(meta.label.toUpperCase())}</span>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 20px;">
        <h1 style="margin:0 0 12px;font-size:18px;line-height:1.35;color:#1b2447;">${escapeHtml(cleanTitle)}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#2b2b38;">${bodyHtml}</p>
        <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#1b2447;color:#fffdf8;text-decoration:none;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">
          OPEN IN PXL ARENA ▶
        </a>
      </td>
    </tr>${discordCalloutHtml}
    <tr>
      <td style="padding:14px 20px;border-top:2px solid #e6dfd3;font-size:12px;color:#5b5b6b;line-height:1.5;">
        You received ${emailReasonLabel} for <strong>${escapeHtml(meta.label)}</strong>.${manageLinksHtml}${socialFooterHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `PSUT ACM // PXL ARENA — ${meta.label}`,
    "",
    cleanTitle,
    "",
    input.body,
    "",
    `Open in PXL Arena: ${ctaUrl}`,
    "",
    discordCalloutText,
    ...socialText,
    ...(unsubUrl
      ? [
          "",
          "---",
          `Manage settings: ${settingsUrl}`,
          `Unsubscribe from ${meta.label}: ${unsubUrl}`,
        ]
      : []),
  ].join("\n");

  const headers: Record<string, string> = unsubUrl
    ? {
        "List-Unsubscribe": `<${unsubUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
    : {};

  return { subject, html, text, headers };
}

export type AttendanceEmailInput = {
  to: string;
  /** Optional recipient display name for greeting. */
  recipientName?: string | null;
  formTitle: string;
  /** Team name or registration label when applicable. */
  teamLabel?: string | null;
  /** True when multiple people share this registration (e.g. a team). */
  isTeam: boolean;
  /** Formatted event schedule ("Sat, 20 Dec, 10:00 – 15:00 (Amman)"). */
  eventWhen?: string | null;
  /** Event location / room / online venue. */
  eventLocation?: string | null;
  /** Optional organizer note included in the email body. */
  customMessage?: string | null;
  /** Relative or absolute URL to confirm attendance on the website. */
  confirmUrl: string;
  /** Relative or absolute URL to decline attendance on the website. */
  declineUrl: string;
  /** Optional Reply-To email address configured in admin settings. */
  replyTo?: string | null;
  discordInviteUrl?: string | null;
  socialLinks?: ClubSocialLinks | null;
};

/** Render a polished attendance confirmation email with Confirm / Decline action buttons. */
export function renderAttendanceEmail(input: AttendanceEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const cleanFormTitle = input.formTitle.replace(/[\r\n\t]+/g, " ").trim();
  const subject = `[PXL Arena] Confirm Attendance: ${cleanFormTitle}`.slice(0, 180);
  const confirmHref = absoluteUrl(input.confirmUrl);
  const declineHref = absoluteUrl(input.declineUrl);
  const replyTo = sanitizeReplyToEmail(input.replyTo);
  const { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText } = renderEmailFooterParts(
    input.discordInviteUrl,
    input.socialLinks,
  );

  const greeting = input.recipientName?.trim() ? `Hi ${input.recipientName.trim()},` : "Hi there,";
  const teamNoteText = input.isTeam
    ? input.teamLabel?.trim()
      ? `Registration: ${input.teamLabel.trim()} — Only one person from your team needs to confirm attendance.`
      : "Only one person from your team needs to confirm attendance."
    : input.teamLabel?.trim()
      ? `Registration: ${input.teamLabel.trim()}`
      : null;

  const scheduleRowsHtml: string[] = [];
  if (input.eventWhen) {
    scheduleRowsHtml.push(`<div><strong>When:</strong> ${escapeHtml(input.eventWhen)}</div>`);
  }
  if (input.eventLocation) {
    scheduleRowsHtml.push(`<div><strong>Where:</strong> ${escapeHtml(input.eventLocation)}</div>`);
  }
  const eventBoxHtml =
    scheduleRowsHtml.length > 0
      ? `<div style="margin:0 0 16px;padding:12px 14px;background:#f4efe6;border:2px solid #1b1b26;font-size:13px;line-height:1.6;color:#1b1b26;">${scheduleRowsHtml.join("")}</div>`
      : "";

  const teamCalloutHtml = teamNoteText
    ? `<div style="margin:0 0 16px;padding:10px 14px;background:#fef9c3;border:2px solid #1b1b26;font-size:13px;line-height:1.5;color:#1b1b26;"><strong>${input.isTeam ? "Team Notice: " : ""}</strong>${escapeHtml(teamNoteText)}</div>`
    : "";

  const customMsg = input.customMessage?.trim() || "";
  const customMsgHtml = customMsg
    ? `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#2b2b38;">${escapeHtml(customMsg).replaceAll("\n", "<br />")}</p>`
    : "";

  const replyHintHtml = replyTo
    ? `<br />Have a question? Reply directly to this email (<a href="mailto:${escapeHtml(replyTo)}" style="color:#1b2447;font-weight:700;">${escapeHtml(replyTo)}</a>).`
    : "";

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f4efe6;color:#1b1b26;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#fffdf8;border:3px solid #1b1b26;">
    <tr>
      <td style="background:#1b2447;color:#fffdf8;padding:14px 20px;border-bottom:3px solid #1b1b26;font-weight:700;font-size:14px;letter-spacing:0.5px;">
        PSUT ACM // PXL ARENA
        <span style="float:right;color:#7bf1a8;font-size:12px;">ATTENDANCE</span>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 20px;">
        <h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;color:#1b2447;">Confirm your attendance: ${escapeHtml(cleanFormTitle)}</h1>
        <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#2b2b38;">${escapeHtml(greeting)} please let us know if you${input.isTeam ? " and your team" : ""} will be attending <strong>${escapeHtml(cleanFormTitle)}</strong>.</p>
        ${eventBoxHtml}${teamCalloutHtml}${customMsgHtml}
        <table role="presentation" cellspacing="0" cellpadding="0" style="margin:4px 0 16px;">
          <tr>
            <td style="padding-right:10px;padding-bottom:8px;">
              <a href="${escapeHtml(confirmHref)}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;padding:11px 18px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">
                ✓ YES, ${input.isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}
              </a>
            </td>
            <td style="padding-bottom:8px;">
              <a href="${escapeHtml(declineHref)}" style="display:inline-block;background:#fffdf8;color:#b91c1c;text-decoration:none;padding:11px 18px;border:2px solid #b91c1c;font-weight:700;font-size:13px;">
                ✕ CAN'T ATTEND
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0;font-size:12px;line-height:1.55;color:#5b5b6b;">
          Clicking a button opens PXL Arena so you can confirm your choice. Changed your plans later? Reopen either link anytime to update your response.
        </p>
      </td>
    </tr>${discordCalloutHtml}
    <tr>
      <td style="padding:14px 20px;border-top:2px solid #e6dfd3;font-size:12px;color:#5b5b6b;line-height:1.5;">
        You received this attendance request because you are registered for <strong>${escapeHtml(cleanFormTitle)}</strong>.${replyHintHtml}${socialFooterHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    `PSUT ACM // PXL ARENA — ATTENDANCE CONFIRMATION`,
    "",
    `Confirm your attendance: ${cleanFormTitle}`,
    "",
    `${greeting} please let us know if you${input.isTeam ? " and your team" : ""} will be attending ${cleanFormTitle}.`,
    ...(input.eventWhen ? [`When: ${input.eventWhen}`] : []),
    ...(input.eventLocation ? [`Where: ${input.eventLocation}`] : []),
    ...(teamNoteText ? ["", teamNoteText] : []),
    ...(customMsg ? ["", customMsg] : []),
    "",
    `YES, ${input.isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}: ${confirmHref}`,
    `CAN'T ATTEND: ${declineHref}`,
    "",
    "Clicking a link opens PXL Arena to confirm your choice, and you can reopen it anytime if your plans change.",
    ...(replyTo ? [`Questions? Reply to this email (${replyTo}).`] : []),
    "",
    discordCalloutText,
    ...socialText,
  ];

  return { subject, html, text: textLines.join("\n"), headers: {} };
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
  const cleanReplyTo = sanitizeReplyToEmail(replyTo);
  return {
    from: emailFrom(),
    to: [to],
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: rendered.headers,
    ...(cleanReplyTo ? { reply_to: cleanReplyTo } : {}),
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

  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;
  const deliveredUserIds: string[] = [];
  const CHUNK = 100;
  for (let i = 0; i < items.length; i += CHUNK) {
    if (i > 0) await new Promise((r) => setTimeout(r, 550));
    const chunk = items.slice(i, i + CHUNK);
    try {
      const payload = chunk.map((item) => buildResendItem(item.to, renderNotificationEmail(item), item.replyTo));
      const res = await fetch(`${API()}/emails/batch`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        const msg = data.message ?? `Email provider answered ${res.status}`;
        console.error("[email] batch failed", msg);
        firstError ??= msg;
        failed += chunk.length;
      } else {
        sent += chunk.length;
        for (const item of chunk) {
          if (item.userId) deliveredUserIds.push(item.userId);
        }
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error("[email] batch failed", msg);
      firstError ??= msg;
      failed += chunk.length;
    }
  }
  return { sent, failed, deliveredUserIds, ...(firstError ? { error: firstError } : {}) };
}

/**
 * Send attendance confirmation emails via Resend (single or chunked batch up to 100/request).
 * Returns which tagged item keys were delivered so callers only mark delivered responses as pending.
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

  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;
  const CHUNK = 100;
  for (let i = 0; i < items.length; i += CHUNK) {
    if (i > 0) await new Promise((r) => setTimeout(r, 550));
    const chunk = items.slice(i, i + CHUNK);
    try {
      const payload = chunk.map((item) => buildResendItem(item.to, renderAttendanceEmail(item), item.replyTo));
      const res = await fetch(`${API()}/emails/batch`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        const msg = data.message ?? `Email provider answered ${res.status}`;
        console.error("[email] attendance batch failed", msg);
        firstError ??= msg;
        failed += chunk.length;
      } else {
        sent += chunk.length;
        for (const item of chunk) deliveredResponseIds.add(item.responseId);
      }
    } catch (e) {
      const msg = (e as Error).message;
      console.error("[email] attendance batch failed", msg);
      firstError ??= msg;
      failed += chunk.length;
    }
  }
  return { sent, failed, deliveredResponseIds, ...(firstError ? { error: firstError } : {}) };
}
