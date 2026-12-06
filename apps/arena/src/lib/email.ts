import { hmac, safeEqual } from "./crypto";
import {
  type ClubSocialLinks,
  isNotifyCategory,
  NOTIFICATION_CATEGORIES,
  type NotifyCategory,
  sanitizeDiscordInviteUrl,
  sanitizeNotificationUrl,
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
  userId: string;
  category: NotifyCategory;
  title: string;
  body: string;
  url?: string | null;
  discordInviteUrl?: string | null;
  socialLinks?: ClubSocialLinks | null;
  /** True when the sender explicitly forced email delivery (in addition to Discord DM). */
  forced?: boolean;
};

export function renderNotificationEmail(input: NotificationEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const meta = NOTIFICATION_CATEGORIES[input.category];
  const ctaUrl = absoluteUrl(input.url);
  const unsubUrl = unsubscribeUrl(input.userId, input.category);
  const settingsUrl = `${SITE()}/me?src=email#notifications`;
  const discordInvite = sanitizeDiscordInviteUrl(input.discordInviteUrl);
  const socials = sanitizeSocialLinks(input.socialLinks);
  const socialEntries = [
    socials.instagram ? { label: "Instagram", url: socials.instagram } : null,
    socials.linkedin ? { label: "LinkedIn", url: socials.linkedin } : null,
    socials.website ? { label: "Website", url: socials.website } : null,
  ].filter((x): x is { label: string; url: string } => Boolean(x));

  const cleanTitle = input.title.replace(/[\r\n\t]+/g, " ").trim();
  const subject = `[PXL Arena] ${cleanTitle}`.slice(0, 180);

  const discordCalloutHtml = discordInvite
    ? `
    <tr>
      <td style="padding:16px 20px;background:#eef2ff;border-top:2px solid #c7d2fe;font-size:12px;color:#1b2447;line-height:1.6;">
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">
          ⚡ Get faster alerts &amp; push notifications on Discord
        </div>
        Join the PSUT ACM Discord server and link your account with PXL Arena (run <code>/link</code> in the server or connect from your profile) to get prompt notifications and mobile/desktop push alerts for teammate matches, contests, and club updates.<br />
        <div style="margin-top:10px;">
          <a href="${escapeHtml(discordInvite)}" style="display:inline-block;background:#5865f2;color:#ffffff;text-decoration:none;padding:7px 12px;border:2px solid #1b1b26;font-weight:700;font-size:12px;margin-right:8px;">
            JOIN DISCORD SERVER →
          </a>
          <a href="${escapeHtml(settingsUrl)}" style="color:#1b2447;font-weight:700;">Link with PXL Arena</a>
        </div>
      </td>
    </tr>`
    : `
    <tr>
      <td style="padding:14px 20px;background:#eef2ff;border-top:2px solid #c7d2fe;font-size:12px;color:#1b2447;line-height:1.6;">
        <div style="font-weight:700;font-size:13px;margin-bottom:4px;">
          ⚡ Get faster alerts &amp; push notifications on Discord
        </div>
        Join the PSUT ACM Discord server and link it with PXL Arena (run <code>/link</code> in the server or visit <a href="${escapeHtml(settingsUrl)}" style="color:#1b2447;font-weight:700;">your PXL Arena profile</a>) to receive prompt notifications and push alerts on your phone &amp; desktop.
      </td>
    </tr>`;

  const socialFooterHtml =
    socialEntries.length > 0
      ? `<div style="margin-top:8px;">Follow PSUT ACM: ${socialEntries
          .map((s) => `<a href="${escapeHtml(s.url)}" style="color:#1b2447;font-weight:700;">${escapeHtml(s.label)}</a>`)
          .join(" · ")}</div>`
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
        You received ${emailReasonLabel} for <strong>${escapeHtml(meta.label)}</strong>.<br />
        <a href="${escapeHtml(settingsUrl)}" style="color:#1b2447;">Manage notification settings</a> ·
        <a href="${escapeHtml(unsubUrl)}" style="color:#1b2447;">Unsubscribe from ${escapeHtml(meta.label)}</a>${socialFooterHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;

  const discordCalloutText = discordInvite
    ? `Get faster alerts & push notifications: join the PSUT ACM Discord server (${discordInvite}) and run /link to connect with PXL Arena (${settingsUrl}).`
    : `Get faster alerts & push notifications: join the PSUT ACM Discord server and run /link to connect with PXL Arena (${settingsUrl}).`;

  const socialText =
    socialEntries.length > 0
      ? [`Follow PSUT ACM: ${socialEntries.map((s) => `${s.label} (${s.url})`).join(" · ")}`]
      : [];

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
    "",
    "---",
    `Manage settings: ${settingsUrl}`,
    `Unsubscribe from ${meta.label}: ${unsubUrl}`,
  ].join("\n");

  const headers: Record<string, string> = {
    "List-Unsubscribe": `<${unsubUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };

  return { subject, html, text, headers };
}

export async function sendEmail(input: NotificationEmailInput): Promise<{ ok: boolean; error?: string }> {
  const key = apiKey();
  if (!key) return { ok: false, error: "RESEND_API_KEY is not set." };
  try {
    const rendered = renderNotificationEmail(input);
    const res = await fetch(`${API()}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: emailFrom(),
        to: [input.to],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: rendered.headers,
      }),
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
      const payload = chunk.map((item) => {
        const rendered = renderNotificationEmail(item);
        return {
          from: emailFrom(),
          to: [item.to],
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: rendered.headers,
        };
      });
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
        for (const item of chunk) deliveredUserIds.push(item.userId);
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
