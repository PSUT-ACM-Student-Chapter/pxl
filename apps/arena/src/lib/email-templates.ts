import {
  type ClubSocialLinks,
  DEFAULT_REPLY_TO_EMAIL,
  sanitizeDiscordInviteUrl,
  sanitizeNotificationUrl,
  sanitizeReplyToEmail,
  sanitizeSocialLinks,
} from "./notify-rules";

// Pure, client-safe email HTML/text template renderers (no Node crypto or server-only imports).
// Shared by server email delivery (`src/lib/email.ts`) and client-side live previews.

export const emailSiteUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://arena.psutacm.com").replace(/\/$/, "");

/** Escape HTML special characters so user/title text never injects markup. */
export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function absoluteUrl(pathOrUrl: string | null | undefined): string {
  const clean = sanitizeNotificationUrl(pathOrUrl);
  if (!clean) return emailSiteUrl();
  if (/^https:\/\//i.test(clean)) return clean;
  const base = emailSiteUrl().replace(/\/$/, "");
  return `${base}${clean.startsWith("/") ? clean : `/${clean}`}`;
}

function linkAttrs(href: string, preview: boolean): string {
  return preview
    ? 'role="link" aria-disabled="true" tabindex="-1"'
    : `href="${escapeHtml(href)}"`;
}

export function renderEmailFooterParts(
  discordInviteUrl?: string | null,
  socialLinks?: ClubSocialLinks | null,
  options?: { preview?: boolean },
): {
  discordCalloutHtml: string;
  discordCalloutText: string;
  socialFooterHtml: string;
  socialText: string[];
} {
  const preview = Boolean(options?.preview);
  const discordConnectUrl = `${emailSiteUrl()}/auth/discord?src=email`;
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
          <a ${linkAttrs(discordConnectUrl, preview)} style="display:inline-block;background:#5865f2;color:#ffffff;text-decoration:none;padding:7px 12px;border:2px solid #1b1b26;font-weight:700;font-size:12px;margin-right:8px;">
            CONNECT DISCORD →
          </a>${
            discordInvite
              ? `
          <a ${linkAttrs(discordInvite, preview)} style="display:inline-block;background:#fffdf8;color:#1b2447;text-decoration:none;padding:7px 12px;border:2px solid #1b1b26;font-weight:700;font-size:12px;">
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
          .map((s) => `<a ${linkAttrs(s.url, preview)} style="color:#1b2447;font-weight:700;">${escapeHtml(s.label)}</a>`)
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

export function renderEmailShell(input: {
  badge: string;
  bodyInnerHtml: string;
  footerInnerHtml: string;
  discordCalloutHtml: string;
  preview?: boolean;
}): string {
  const previewHead = input.preview
    ? "<head><style>a{pointer-events:none;cursor:default;}</style></head>\n"
    : "";
  return `<!doctype html>
<html lang="en">
${previewHead}<body style="margin:0;padding:24px;background:#f4efe6;color:#1b1b26;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#fffdf8;border:3px solid #1b1b26;">
    <tr>
      <td style="background:#1b2447;color:#fffdf8;padding:14px 20px;border-bottom:3px solid #1b1b26;font-weight:700;font-size:14px;letter-spacing:0.5px;">
        PSUT ACM // PXL ARENA
        <span style="float:right;color:#7bf1a8;font-size:12px;">${escapeHtml(input.badge)}</span>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 20px;">
        ${input.bodyInnerHtml}
      </td>
    </tr>${input.discordCalloutHtml}
    <tr>
      <td style="padding:14px 20px;border-top:2px solid #e6dfd3;font-size:12px;color:#5b5b6b;line-height:1.5;">
        ${input.footerInnerHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;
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
export function renderAttendanceEmailTemplate(
  input: AttendanceEmailInput,
  options?: {
    fallbackReplyTo?: string | null;
    /** When true, strips hrefs and disables link clicks for safe inline iframe previewing. */
    preview?: boolean;
  },
): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const preview = Boolean(options?.preview);
  const cleanFormTitle = input.formTitle.replace(/[\r\n\t]+/g, " ").trim();
  const subject = `[PXL Arena] Confirm Attendance: ${cleanFormTitle}`.slice(0, 180);
  const confirmHref = absoluteUrl(input.confirmUrl);
  const declineHref = absoluteUrl(input.declineUrl);
  const replyTo =
    sanitizeReplyToEmail(input.replyTo) ??
    sanitizeReplyToEmail(options?.fallbackReplyTo) ??
    DEFAULT_REPLY_TO_EMAIL;
  const { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText } = renderEmailFooterParts(
    input.discordInviteUrl,
    input.socialLinks,
    { preview },
  );

  const greeting = input.recipientName?.trim() ? `Hi ${input.recipientName.trim()},` : "Hi there,";
  const teamLabelClean = input.teamLabel?.trim() || null;
  const teamNoteText = input.isTeam
    ? teamLabelClean
      ? `Team: ${teamLabelClean} — Only one person from your team needs to confirm attendance.`
      : "Only one person from your team needs to confirm attendance."
    : teamLabelClean
      ? `Registration: ${teamLabelClean}`
      : null;

  // Single clean, scannable summary card matching Arena's EventMetaStrip + retro pixel theme
  const summaryRowsHtml: string[] = [];
  if (input.eventWhen) {
    summaryRowsHtml.push(
      `<div style="margin-bottom:4px;"><strong>📅 When:</strong> ${escapeHtml(input.eventWhen)}</div>`,
    );
  }
  if (input.eventLocation) {
    summaryRowsHtml.push(
      `<div style="margin-bottom:4px;"><strong>📍 Where:</strong> ${escapeHtml(input.eventLocation)}</div>`,
    );
  }
  if (input.isTeam) {
    summaryRowsHtml.push(
      `<div style="${summaryRowsHtml.length > 0 ? "margin-top:6px;padding-top:6px;border-top:1px solid #d9d0c1;" : ""}"><strong>👥 ${teamLabelClean ? `Team: ${escapeHtml(teamLabelClean)}` : "Team Registration"}</strong><br /><span style="color:#4b4b5c;font-size:12px;">Only one person from your team needs to confirm attendance.</span></div>`,
    );
  } else if (teamLabelClean) {
    summaryRowsHtml.push(
      `<div style="${summaryRowsHtml.length > 0 ? "margin-top:6px;padding-top:6px;border-top:1px solid #d9d0c1;" : ""}"><strong>Registration:</strong> ${escapeHtml(teamLabelClean)}</div>`,
    );
  }

  const summaryBoxHtml =
    summaryRowsHtml.length > 0
      ? `<div style="margin:0 0 18px;padding:12px 14px;background:#f4efe6;border:2px solid #1b1b26;font-size:13px;line-height:1.55;color:#1b1b26;">${summaryRowsHtml.join("")}</div>`
      : "";

  const customMsg = input.customMessage?.trim() || "";
  const customMsgHtml = customMsg
    ? `<div style="margin:0 0 18px;padding:10px 14px;border-left:3px solid #1b2447;background:#f9f6f0;font-size:13px;line-height:1.6;color:#2b2b38;">${escapeHtml(customMsg).replaceAll("\n", "<br />")}</div>`
    : "";

  const replyHintHtml = replyTo
    ? `<br />Have a question? Reply directly to this email (<a ${linkAttrs(`mailto:${replyTo}`, preview)} style="color:#1b2447;font-weight:700;">${escapeHtml(replyTo)}</a>).`
    : "";

  const helperLine = input.isTeam
    ? "Clicking a button opens PXL Arena to confirm. If only you can't make it, you can let us know there without cancelling your teammates — and you can change your answer anytime."
    : "Clicking a button opens PXL Arena to confirm your choice, and you can reopen either link anytime if your plans change.";

  const html = renderEmailShell({
    badge: "ATTENDANCE",
    preview,
    bodyInnerHtml: `<h1 style="margin:0 0 10px;font-size:18px;line-height:1.35;color:#1b2447;">Confirm your attendance: ${escapeHtml(cleanFormTitle)}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#2b2b38;">${escapeHtml(greeting)} please let us know if you${input.isTeam ? " and your team" : ""} will be attending <strong>${escapeHtml(cleanFormTitle)}</strong>.</p>
        ${summaryBoxHtml}${customMsgHtml}
        <div style="margin:4px 0 14px;">
          <a ${linkAttrs(confirmHref, preview)} style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;padding:11px 18px;border:2px solid #1b1b26;font-weight:700;font-size:13px;margin:0 10px 8px 0;">
            ✓ YES, ${input.isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}
          </a>
          <a ${linkAttrs(declineHref, preview)} style="display:inline-block;background:#fffdf8;color:#b91c1c;text-decoration:none;padding:11px 18px;border:2px solid #b91c1c;font-weight:700;font-size:13px;margin:0 0 8px 0;">
            ✕ CAN'T ATTEND
          </a>
        </div>
        <p style="margin:0;font-size:12px;line-height:1.55;color:#5b5b6b;">
          ${escapeHtml(helperLine)}
        </p>`,
    footerInnerHtml: `You received this attendance request because you are registered for <strong>${escapeHtml(cleanFormTitle)}</strong>.${replyHintHtml}${socialFooterHtml}`,
    discordCalloutHtml,
  });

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
    input.isTeam
      ? "Clicking a link opens PXL Arena to confirm. If only you can't make it, you can let us know there without cancelling your teammates — and you can change your answer anytime."
      : "Clicking a link opens PXL Arena to confirm your choice, and you can reopen it anytime if your plans change.",
    ...(replyTo ? [`Questions? Reply to this email (${replyTo}).`] : []),
    "",
    discordCalloutText,
    ...socialText,
  ];

  return { subject, html, text: textLines.join("\n"), headers: {} };
}
