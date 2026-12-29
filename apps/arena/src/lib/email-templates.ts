import {
  type ClubSocialLinks,
  DEFAULT_REPLY_TO_EMAIL,
  EMAIL_TEMPLATE_IDS,
  type EmailTemplateId,
  isEmailTemplateId,
  NOTIFICATION_CATEGORIES,
  type NotifyCategory,
  sanitizeDiscordInviteUrl,
  sanitizeNotificationUrl,
  sanitizeReplyToEmail,
  sanitizeSocialLinks,
} from "./notify-rules";

export { EMAIL_TEMPLATE_IDS, isEmailTemplateId, type EmailTemplateId };

// Pure, client-safe email HTML/text template renderers (no Node crypto or server-only imports).
// Shared by server email delivery (`src/lib/email.ts`) and client-side live WYSIWYG previews.

function safeBaseUrl(raw: string | undefined, fallback: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || /[\r\n\t\x00-\x1f\x7f<>]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return fallback;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

export const emailSiteUrl = () =>
  safeBaseUrl(process.env.NEXT_PUBLIC_APP_URL, "https://arena.psutacm.com");

export const emailIdeUrl = () =>
  safeBaseUrl(process.env.NEXT_PUBLIC_IDE_URL, "https://ide.psutacm.com");

export const DEFAULT_EMAIL_FOOTER_TAGLINE =
  "PSUT ACM Student Chapter · Princess Sumaya University for Technology";

export type EmailTemplateSpec = {
  readonly id: EmailTemplateId;
  readonly label: string;
  readonly hint: string;
  readonly icon: string;
  readonly bannerTitle: string;
  readonly bannerSubtitle: string;
  readonly subjectPrefix: string;
  readonly ctaLabel: string;
  readonly headerBg: string;
  readonly bannerBg: string;
  readonly bannerBorder: string;
  readonly bannerText: string;
  readonly accentColor: string;
  readonly buttonBg: string;
  readonly buttonText: string;
  readonly starterTitle: string;
  readonly starterBody: string;
  readonly starterUrl: string;
};

export const EMAIL_TEMPLATES: Record<EmailTemplateId, EmailTemplateSpec> = {
  announcement: {
    id: "announcement",
    label: "Club Announcement",
    hint: "General chapter updates, semester news, and releases",
    icon: "📣",
    bannerTitle: "CLUB ANNOUNCEMENT",
    bannerSubtitle: "Official update from PSUT ACM Student Chapter",
    subjectPrefix: "[PXL Arena]",
    ctaLabel: "OPEN IN PXL ARENA ▶",
    headerBg: "#1b2447",
    bannerBg: "#eef2ff",
    bannerBorder: "#1b2447",
    bannerText: "#1b2447",
    accentColor: "#7bf1a8",
    buttonBg: "#1b2447",
    buttonText: "#fffdf8",
    starterTitle: "New Semester Update from PSUT ACM",
    starterBody:
      "We're kicking off a new set of activities on PXL Arena this week.\n\nOpen Arena to see the latest schedule, training tracks, and upcoming contests.",
    starterUrl: "/",
  },
  contest: {
    id: "contest",
    label: "Contest & ICPC Invite",
    hint: "Contests, Mini Divs, Tournaments, and mock ICPC rounds",
    icon: "🏆",
    bannerTitle: "CONTEST ALERT",
    bannerSubtitle: "Compete live on PXL Arena & PXL IDE",
    subjectPrefix: "[PXL Contest]",
    ctaLabel: "OPEN CONTEST HUB ▶",
    headerBg: "#0f172a",
    bannerBg: "#fef3c7",
    bannerBorder: "#b45309",
    bannerText: "#78350f",
    accentColor: "#fbbf24",
    buttonBg: "#b45309",
    buttonText: "#fffdf8",
    starterTitle: "PSUT Mock CPC — Register Your Team",
    starterBody:
      "Join us this Friday at 18:00 Amman time for a 3-hour ICPC-style contest.\n\nRegister on the Contest Hub before the start window so your team seat and PXL IDE cockpit are ready.",
    starterUrl: "/contests",
  },
  training: {
    id: "training",
    label: "Training & Lecture",
    hint: "Track lectures, practice sheets, and coaching sessions",
    icon: "📚",
    bannerTitle: "TRAINING & LECTURES",
    bannerSubtitle: "New session materials & practice problems",
    subjectPrefix: "[PXL Training]",
    ctaLabel: "OPEN TRAINING TRACK ▶",
    headerBg: "#0f4c5c",
    bannerBg: "#ecfdf5",
    bannerBorder: "#0f766e",
    bannerText: "#115e59",
    accentColor: "#7bf1a8",
    buttonBg: "#0f4c5c",
    buttonText: "#fffdf8",
    starterTitle: "This Week's Training Lecture & Practice Sheet",
    starterBody:
      "A new lecture and curated practice sheet are now live in your training track.\n\nReview the notes and check off the warm-up problems before our next session.",
    starterUrl: "/training",
  },
  event: {
    id: "event",
    label: "Workshop & Event Invite",
    hint: "Campus workshops, talks, bootcamps, and chapter meetups",
    icon: "📅",
    bannerTitle: "CHAPTER EVENT",
    bannerSubtitle: "Workshops, talks & PSUT ACM community sessions",
    subjectPrefix: "[PXL Event]",
    ctaLabel: "VIEW EVENT DETAILS ▶",
    headerBg: "#312e81",
    bannerBg: "#ede9fe",
    bannerBorder: "#4338ca",
    bannerText: "#312e81",
    accentColor: "#93c5fd",
    buttonBg: "#312e81",
    buttonText: "#fffdf8",
    starterTitle: "You're Invited: PSUT ACM Workshop",
    starterBody:
      "We're hosting an interactive workshop on campus this week.\n\nCheck the details, reserve your spot, and bring your laptop!",
    starterUrl: "/forms",
  },
  reminder: {
    id: "reminder",
    label: "Deadline & Action Reminder",
    hint: "Registration cutoffs, pending confirmations, and urgent nudges",
    icon: "⏰",
    bannerTitle: "ACTION REMINDER",
    bannerSubtitle: "Quick reminder before the deadline closes",
    subjectPrefix: "[PXL Reminder]",
    ctaLabel: "TAKE ACTION NOW ▶",
    headerBg: "#7c2d12",
    bannerBg: "#ffedd5",
    bannerBorder: "#c2410c",
    bannerText: "#7c2d12",
    accentColor: "#fde68a",
    buttonBg: "#c2410c",
    buttonText: "#fffdf8",
    starterTitle: "Reminder: Registration Closes Tonight",
    starterBody:
      "Just a quick heads-up — registration closes tonight at 23:59 Amman time.\n\nTake 30 seconds to confirm your spot on PXL Arena.",
    starterUrl: "/contests",
  },
  welcome: {
    id: "welcome",
    label: "Semester Launch / Welcome",
    hint: "Onboarding new members, handle verification, and Discord setup",
    icon: "🚀",
    bannerTitle: "WELCOME TO PXL ARENA",
    bannerSubtitle: "Get set up for competitive programming at PSUT",
    subjectPrefix: "[PXL Arena]",
    ctaLabel: "GET STARTED IN ARENA ▶",
    headerBg: "#1e3a8a",
    bannerBg: "#dbeafe",
    bannerBorder: "#1d4ed8",
    bannerText: "#1e3a8a",
    accentColor: "#7bf1a8",
    buttonBg: "#1d4ed8",
    buttonText: "#fffdf8",
    starterTitle: "Welcome to PSUT ACM & PXL Arena!",
    starterBody:
      "Ready for a great semester? Verify your Codeforces handle, link your Discord account for instant alerts, and try your first Daily Gud or Gitgud problem.",
    starterUrl: "/welcome",
  },
  custom: {
    id: "custom",
    label: "Custom Email Banner",
    hint: "Write your own banner headline and CTA button label",
    icon: "✉",
    bannerTitle: "PSUT ACM NOTICE",
    bannerSubtitle: "Message from the PSUT ACM committee",
    subjectPrefix: "[PXL Arena]",
    ctaLabel: "OPEN IN PXL ARENA ▶",
    headerBg: "#1b2447",
    bannerBg: "#f4efe6",
    bannerBorder: "#1b1b26",
    bannerText: "#1b1b26",
    accentColor: "#7bf1a8",
    buttonBg: "#1b2447",
    buttonText: "#fffdf8",
    starterTitle: "",
    starterBody: "",
    starterUrl: "/",
  },
};

/** Pick the best themed email banner automatically for any notification category. */
export function defaultEmailTemplateForCategory(category: NotifyCategory): EmailTemplateId {
  switch (category) {
    case "training":
    case "coaching":
    case "coach_ops":
    case "trainer_ops":
      return "training";
    case "duels":
    case "minidivs":
      return "contest";
    case "events":
      return "event";
    case "reminders":
    case "quests":
    case "todo":
      return "reminder";
    default:
      return "announcement";
  }
}

export function resolveEmailTemplate(
  templateId: EmailTemplateId | null | undefined,
  category: NotifyCategory,
): EmailTemplateSpec {
  if (templateId && isEmailTemplateId(templateId)) return EMAIL_TEMPLATES[templateId];
  return EMAIL_TEMPLATES[defaultEmailTemplateForCategory(category)];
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

function cleanSingleLine(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? "")
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function safeHexColor(raw: string | null | undefined, fallback: string): string {
  const s = (raw ?? "").trim();
  return HEX_COLOR_RE.test(s) ? s : fallback;
}

function sanitizeUnsubscribeUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || /[\r\n\t\x00-\x1f\x7f<>]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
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
  options?: { preview?: boolean; footerNote?: string | null },
): {
  discordCalloutHtml: string;
  discordCalloutText: string;
  socialFooterHtml: string;
  socialText: string[];
} {
  const preview = Boolean(options?.preview);
  const siteUrl = emailSiteUrl();
  const ideUrl = emailIdeUrl();
  const discordConnectUrl = `${siteUrl}/auth/discord?src=email`;
  const discordInvite = sanitizeDiscordInviteUrl(discordInviteUrl);
  const socials = sanitizeSocialLinks(socialLinks);
  const customTagline = cleanSingleLine(options?.footerNote, 240);
  const tagline = customTagline || DEFAULT_EMAIL_FOOTER_TAGLINE;

  const arenaLinks: Array<{ label: string; url: string }> = [
    { label: "PXL Arena", url: siteUrl },
    { label: "Contests", url: `${siteUrl}/contests` },
    { label: "PXL IDE", url: ideUrl },
  ];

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

  const arenaLinksHtml = arenaLinks
    .map((l) => `<a ${linkAttrs(l.url, preview)} style="color:#1b2447;font-weight:700;text-decoration:none;">${escapeHtml(l.label)}</a>`)
    .join(" · ");

  const socialsRowHtml =
    socialEntries.length > 0
      ? `<div style="margin-top:6px;">Follow PSUT ACM: ${socialEntries
          .map((s) => `<a ${linkAttrs(s.url, preview)} style="color:#1b2447;font-weight:700;">${escapeHtml(s.label)}</a>`)
          .join(" · ")}</div>`
      : "";

  const socialFooterHtml = `<div style="margin-top:10px;padding-top:10px;border-top:1px solid #e6dfd3;">
      <div style="font-weight:700;color:#1b2447;font-size:11px;margin-bottom:4px;">${escapeHtml(tagline)}</div>
      <div style="font-size:11px;">${arenaLinksHtml}</div>${socialsRowHtml}
    </div>`;

  const discordCalloutText = discordInvite
    ? `Get faster alerts & push notifications on Discord: connect your account in 1 click (${discordConnectUrl}) or join the PSUT ACM Discord server (${discordInvite}).`
    : `Get faster alerts & push notifications on Discord: connect your account in 1 click (${discordConnectUrl}).`;

  const socialText = [
    tagline,
    `Quick links: ${arenaLinks.map((l) => `${l.label} (${l.url})`).join(" · ")}`,
    ...(socialEntries.length > 0
      ? [`Follow PSUT ACM: ${socialEntries.map((s) => `${s.label} (${s.url})`).join(" · ")}`]
      : []),
  ];

  return { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText };
}

export type EmailBannerSpec = {
  icon: string;
  title: string;
  subtitle?: string;
  headerBg: string;
  bannerBg: string;
  bannerBorder: string;
  bannerText: string;
  accentColor: string;
};

export function renderEmailShell(input: {
  badge: string;
  bodyInnerHtml: string;
  footerInnerHtml: string;
  discordCalloutHtml: string;
  banner?: EmailBannerSpec;
  preview?: boolean;
}): string {
  const previewHead = input.preview
    ? "<head><style>a{pointer-events:none;cursor:default;}</style></head>\n"
    : "";
  const headerBg = safeHexColor(input.banner?.headerBg, "#1b2447");
  const accentColor = safeHexColor(input.banner?.accentColor, "#7bf1a8");
  const bannerRowHtml = input.banner
    ? `
    <tr>
      <td style="padding:12px 20px;background:${safeHexColor(input.banner.bannerBg, "#f4efe6")};border-bottom:2px solid ${safeHexColor(input.banner.bannerBorder, "#1b1b26")};color:${safeHexColor(input.banner.bannerText, "#1b1b26")};">
        <div style="font-weight:700;font-size:12px;letter-spacing:0.6px;text-transform:uppercase;">
          ${escapeHtml(input.banner.icon)}&nbsp;${escapeHtml(input.banner.title)}
        </div>${
          input.banner.subtitle
            ? `
        <div style="margin-top:2px;font-size:11px;opacity:0.85;">
          ${escapeHtml(input.banner.subtitle)}
        </div>`
            : ""
        }
      </td>
    </tr>`
    : "";

  return `<!doctype html>
<html lang="en">
${previewHead}<body style="margin:0;padding:20px;background:#f4efe6;color:#1b1b26;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#fffdf8;border:3px solid #1b1b26;">
    <tr>
      <td style="background:${headerBg};color:#fffdf8;padding:14px 20px;border-bottom:3px solid #1b1b26;font-weight:700;font-size:14px;letter-spacing:0.5px;">
        PSUT ACM // PXL ARENA
        <span style="float:right;color:${accentColor};font-size:12px;">${escapeHtml(input.badge)}</span>
      </td>
    </tr>${bannerRowHtml}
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

export type NotificationEmailTemplateInput = {
  category: NotifyCategory;
  title: string;
  body: string;
  url?: string | null;
  discordInviteUrl?: string | null;
  socialLinks?: ClubSocialLinks | null;
  replyTo?: string | null;
  footerNote?: string | null;
  forced?: boolean;
  emailTemplate?: EmailTemplateId | null;
  emailBannerLabel?: string | null;
  emailCtaLabel?: string | null;
  /** Optional signed one-click unsubscribe URL (supplied by server renderer when userId is present). */
  unsubscribeUrl?: string | null;
};

/** Pure WYSIWYG notification/broadcast email renderer shared by server delivery and client previews. */
export function renderNotificationEmailTemplate(
  input: NotificationEmailTemplateInput,
  options?: { preview?: boolean; fallbackReplyTo?: string | null },
): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  templateId: EmailTemplateId;
} {
  const preview = Boolean(options?.preview);
  const meta = NOTIFICATION_CATEGORIES[input.category];
  const tpl = resolveEmailTemplate(input.emailTemplate, input.category);
  const ctaUrl = absoluteUrl(input.url);
  const settingsUrl = `${emailSiteUrl()}/me?src=email#notifications`;
  const unsubUrl = sanitizeUnsubscribeUrl(input.unsubscribeUrl);
  const replyTo =
    sanitizeReplyToEmail(input.replyTo) ??
    sanitizeReplyToEmail(options?.fallbackReplyTo) ??
    DEFAULT_REPLY_TO_EMAIL;

  const { discordCalloutHtml, discordCalloutText, socialFooterHtml, socialText } = renderEmailFooterParts(
    input.discordInviteUrl,
    input.socialLinks,
    { preview, footerNote: input.footerNote },
  );

  const cleanTitle = cleanSingleLine(input.title, 160) || "PXL Arena Update";
  const bannerLabel = cleanSingleLine(input.emailBannerLabel, 60) || tpl.bannerTitle;
  const ctaLabel = cleanSingleLine(input.emailCtaLabel, 48) || tpl.ctaLabel;
  const subject = `${tpl.subjectPrefix} ${cleanTitle}`.slice(0, 180);

  const manageLinksHtml = unsubUrl
    ? `<br />
        <a ${linkAttrs(settingsUrl, preview)} style="color:#1b2447;">Manage notification settings</a> ·
        <a ${linkAttrs(unsubUrl, preview)} style="color:#1b2447;">Unsubscribe from ${escapeHtml(meta.label)}</a>`
    : preview
      ? `<br />
        <a ${linkAttrs(settingsUrl, true)} style="color:#1b2447;">Manage notification settings</a> ·
        <a ${linkAttrs(settingsUrl, true)} style="color:#1b2447;">Unsubscribe from ${escapeHtml(meta.label)}</a>`
      : "";

  const replyHintHtml = replyTo
    ? `<br />Questions? Reply directly to <a ${linkAttrs(`mailto:${replyTo}`, preview)} style="color:#1b2447;font-weight:700;">${escapeHtml(replyTo)}</a>.`
    : "";

  const normalizedBody = input.body.replace(/\r\n?/g, "\n");
  const bodyHtml = escapeHtml(normalizedBody).replaceAll("\n", "<br />");
  const emailReasonLabel = input.forced ? "this email" : "this backup email";
  const buttonBg = safeHexColor(tpl.buttonBg, "#1b2447");
  const buttonText = safeHexColor(tpl.buttonText, "#fffdf8");

  const html = renderEmailShell({
    badge: meta.label.toUpperCase(),
    preview,
    banner: {
      icon: tpl.icon,
      title: bannerLabel,
      subtitle: tpl.bannerSubtitle,
      headerBg: tpl.headerBg,
      bannerBg: tpl.bannerBg,
      bannerBorder: tpl.bannerBorder,
      bannerText: tpl.bannerText,
      accentColor: tpl.accentColor,
    },
    bodyInnerHtml: `<h1 style="margin:0 0 12px;font-size:18px;line-height:1.35;color:#1b2447;">${escapeHtml(cleanTitle)}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#2b2b38;">${bodyHtml}</p>
        <a ${linkAttrs(ctaUrl, preview)} style="display:inline-block;background:${buttonBg};color:${buttonText};text-decoration:none;padding:10px 16px;border:2px solid #1b1b26;font-weight:700;font-size:13px;">
          ${escapeHtml(ctaLabel)}
        </a>`,
    footerInnerHtml: `You received ${emailReasonLabel} for <strong>${escapeHtml(meta.label)}</strong>.${replyHintHtml}${manageLinksHtml}${socialFooterHtml}`,
    discordCalloutHtml,
  });

  const text = [
    `PSUT ACM // PXL ARENA — ${bannerLabel} (${meta.label})`,
    "",
    cleanTitle,
    "",
    normalizedBody,
    "",
    `${ctaLabel}: ${ctaUrl}`,
    "",
    discordCalloutText,
    ...(replyTo ? [`Reply to: ${replyTo}`] : []),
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

  return { subject, html, text, headers, templateId: tpl.id };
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
  footerNote?: string | null;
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
  const cleanFormTitle = cleanSingleLine(input.formTitle, 160);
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
    { preview, footerNote: input.footerNote },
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

  const customMsg = (input.customMessage?.trim() || "").replace(/\r\n?/g, "\n");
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
    banner: {
      icon: "✓",
      title: "ATTENDANCE CONFIRMATION",
      subtitle: "Quick 1-click response for your registration",
      headerBg: "#14532d",
      bannerBg: "#dcfce7",
      bannerBorder: "#15803d",
      bannerText: "#14532d",
      accentColor: "#86efac",
    },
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

  const text = [
    `PSUT ACM // PXL ARENA — ATTENDANCE CONFIRMATION`,
    "",
    greeting,
    `Please confirm whether you${input.isTeam ? " and your team" : ""} will attend ${cleanFormTitle}.`,
    ...(input.eventWhen ? [`When: ${input.eventWhen}`] : []),
    ...(input.eventLocation ? [`Where: ${input.eventLocation}`] : []),
    ...(teamNoteText ? [teamNoteText] : []),
    ...(customMsg ? ["", customMsg] : []),
    "",
    `YES, ${input.isTeam ? "WE'RE ATTENDING" : "I'M ATTENDING"}: ${confirmHref}`,
    `CAN'T ATTEND: ${declineHref}`,
    "",
    helperLine,
    ...(replyTo ? [`Questions? Reply to: ${replyTo}`] : []),
    "",
    discordCalloutText,
    ...socialText,
  ].join("\n");

  return { subject, html, text, headers: {} };
}
