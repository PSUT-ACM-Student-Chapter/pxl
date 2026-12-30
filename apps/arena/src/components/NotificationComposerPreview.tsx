"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  absoluteUrl,
  defaultEmailTemplateForCategory,
  EMAIL_TEMPLATE_IDS,
  EMAIL_TEMPLATES,
  type EmailTemplateId,
  renderNotificationEmailTemplate,
} from "@/lib/email-templates";
import {
  type AudienceReach,
  type ClubSocialLinks,
  NOTIFICATION_CATEGORIES,
  type NotifyCategory,
} from "@/lib/notify-rules";

export type NotificationComposerPreviewProps = {
  category: NotifyCategory;
  /** Live or precomputed reach breakdown (Discord DMs vs Backup Emails vs In-App). */
  reach?: AudienceReach | null;
  /** Optional loading indicator when reach is being recalculated (e.g. Admin Broadcast scope change). */
  loadingReach?: boolean;
  /** Auto-generated title shown in the preview when the sender doesn't override it. */
  defaultTitle: string;
  /** Auto-generated body shown in the preview when the sender doesn't override it. */
  defaultBody: string;
  /** Link shown in the preview CTA. */
  previewUrl?: string;
  /** Global Discord server invite URL (shown in the Email preview). */
  discordInviteUrl?: string | null;
  /** Club social links included in the shared email footer preview. */
  socialLinks?: ClubSocialLinks | null;
  /** Global Reply-To email shown in the shared email footer preview. */
  replyToEmail?: string | null;
  /** Optional global custom footer tagline shown in the shared email footer preview. */
  emailFooterNote?: string | null;
  /**
   * When set, displays a highlighted badge noting that this will also post as a
   * Discord channel announcement (e.g. "Will also post on Discord as an announcement for @beginner").
   */
  discordAnnouncementNote?: string | null;
  /** Show editable title/body/Discord override inputs (default true). Set false if parent form already owns title/body. */
  editableTitleBody?: boolean;
  /** True when admin/committee forces Email in addition to Discord DM. */
  forceEmail?: boolean;
  /** Open the preview & template editor by default. */
  defaultOpen?: boolean;
  /** Default preview tab (`"email"` or `"discord"`). */
  defaultTab?: "in_app" | "discord" | "email";
  /** Override the category-default email banner template used when "Auto" is selected. */
  defaultEmailTemplate?: EmailTemplateId;
  /** Optional controlled email template selection (`"auto"` or an `EmailTemplateId`). */
  emailTemplate?: "auto" | EmailTemplateId;
  onEmailTemplateChange?: (next: "auto" | EmailTemplateId) => void;
  /** Optional controlled banner headline override. */
  emailBannerLabel?: string;
  onEmailBannerLabelChange?: (next: string) => void;
  /** Optional controlled CTA button label override. */
  emailCtaLabel?: string;
  onEmailCtaLabelChange?: (next: string) => void;
  /** Hide the template dropdown inside this widget when the parent form renders it at the top. */
  hideTemplatePicker?: boolean;
};

export function NotificationComposerPreview({
  category,
  reach,
  loadingReach = false,
  defaultTitle,
  defaultBody,
  previewUrl = "/notifications",
  discordInviteUrl,
  socialLinks,
  replyToEmail,
  emailFooterNote,
  discordAnnouncementNote,
  editableTitleBody = true,
  forceEmail = false,
  defaultOpen = false,
  defaultTab = "email",
  defaultEmailTemplate,
  emailTemplate: controlledTemplate,
  onEmailTemplateChange,
  emailBannerLabel: controlledBanner,
  onEmailBannerLabelChange,
  emailCtaLabel: controlledCta,
  onEmailCtaLabelChange,
  hideTemplatePicker = false,
}: NotificationComposerPreviewProps) {
  const idPrefix = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<"in_app" | "discord" | "email">(defaultTab);
  const [customTitle, setCustomTitle] = useState("");
  const [customBody, setCustomBody] = useState("");
  const [customDiscord, setCustomDiscord] = useState("");
  const [localTemplate, setLocalTemplate] = useState<"auto" | EmailTemplateId>("auto");
  const [localBanner, setLocalBanner] = useState("");
  const [localCta, setLocalCta] = useState("");

  const activeTemplateChoice = controlledTemplate ?? localTemplate;
  const setTemplateChoice = (next: "auto" | EmailTemplateId) => {
    if (onEmailTemplateChange) onEmailTemplateChange(next);
    else setLocalTemplate(next);
  };
  const activeBanner = controlledBanner ?? localBanner;
  const setBanner = (next: string) => {
    if (onEmailBannerLabelChange) onEmailBannerLabelChange(next);
    else setLocalBanner(next);
  };
  const activeCta = controlledCta ?? localCta;
  const setCta = (next: string) => {
    if (onEmailCtaLabelChange) onEmailCtaLabelChange(next);
    else setLocalCta(next);
  };

  const meta = NOTIFICATION_CATEGORIES[category];
  const autoTemplateId = defaultEmailTemplate ?? defaultEmailTemplateForCategory(category);
  const effectiveTemplateId: EmailTemplateId =
    activeTemplateChoice === "auto" ? autoTemplateId : activeTemplateChoice;
  const activeTemplateSpec = EMAIL_TEMPLATES[effectiveTemplateId];

  const title = (customTitle.trim() || defaultTitle).trim() || "Notification title";
  const body = (customBody.trim() || defaultBody).trim() || "Notification message body…";
  const fullPreviewUrl = absoluteUrl(previewUrl);
  const discordPreview = customDiscord.trim() || `**${title}**\n${body}\n${fullPreviewUrl}`;

  // Debounce text inputs fed into the iframe while visible, and sync immediately when opening/switching to email.
  const [debouncedDraft, setDebouncedDraft] = useState({
    title,
    body,
    previewUrl,
    activeBanner,
    activeCta,
  });
  const wasEmailVisibleRef = useRef(open && tab === "email");
  useEffect(() => {
    const emailVisible = open && tab === "email";
    const justOpened = emailVisible && !wasEmailVisibleRef.current;
    wasEmailVisibleRef.current = emailVisible;
    if (!emailVisible) return;
    const timer = setTimeout(
      () => {
        setDebouncedDraft({ title, body, previewUrl, activeBanner, activeCta });
      },
      justOpened ? 0 : 180,
    );
    return () => clearTimeout(timer);
  }, [open, tab, title, body, previewUrl, activeBanner, activeCta]);

  const emailPreview = useMemo(() => {
    if (!open || tab !== "email") return null;
    return renderNotificationEmailTemplate(
      {
        category,
        title: debouncedDraft.title,
        body: debouncedDraft.body,
        url: debouncedDraft.previewUrl,
        discordInviteUrl,
        socialLinks,
        replyTo: replyToEmail,
        footerNote: emailFooterNote,
        forced: forceEmail,
        emailTemplate: effectiveTemplateId,
        emailBannerLabel: debouncedDraft.activeBanner.trim() || null,
        emailCtaLabel: debouncedDraft.activeCta.trim() || null,
      },
      { preview: true },
    );
  }, [
    open,
    tab,
    category,
    debouncedDraft,
    discordInviteUrl,
    socialLinks,
    replyToEmail,
    emailFooterNote,
    forceEmail,
    effectiveTemplateId,
  ]);

  const submittedTemplateValue = activeTemplateChoice === "auto" ? "" : activeTemplateChoice;
  const panelId = `${idPrefix}-panel`;

  return (
    <div className="space-y-2 border-2 border-ink/15 bg-beige/40 p-3 text-xs">
      {/* Reach summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {loadingReach ? (
            <span className="font-pixel text-[8px] text-ink/65">CALCULATING REACH…</span>
          ) : reach ? (
            <>
              <span className="border border-line bg-surface px-1.5 py-0.5 font-semibold">
                💬 {reach.discord} Discord DM{reach.discord === 1 ? "" : "s"}
              </span>
              <span className="border border-line bg-surface px-1.5 py-0.5 font-semibold">
                ✉ {reach.emailBackup} {forceEmail ? "Email" : "Backup Email"}
                {reach.emailBackup === 1 ? "" : "s"}
                <span className="font-normal text-ink/65">{forceEmail ? " (forced)" : " (no Discord)"}</span>
              </span>
              <span className="border border-ink/20 bg-surface px-1.5 py-0.5 text-ink/80">
                🔔 {reach.inApp} In-App
              </span>
            </>
          ) : null}
        </div>

        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="cursor-pointer font-pixel text-[8px] uppercase text-acm-dark underline"
        >
          {open ? "HIDE PREVIEW & TEMPLATES ▴" : "PREVIEW & EDIT TEMPLATES ▾"}
        </button>
      </div>

      {/* Optional Discord channel @area announcement callout */}
      {discordAnnouncementNote && (
        <p className="border border-acm/40 bg-acm/10 px-2.5 py-1.5 text-xs font-medium text-acm-dark">
          📢 {discordAnnouncementNote}
        </p>
      )}

      {/* Always keep hidden inputs when collapsed so overrides submit reliably (parent owns template input when hideTemplatePicker is true) */}
      {!open && customTitle && <input type="hidden" name="notifyTitle" value={customTitle} />}
      {!open && customBody && <input type="hidden" name="notifyBody" value={customBody} />}
      {!open && customDiscord && <input type="hidden" name="notifyDiscordText" value={customDiscord} />}
      {!open && !hideTemplatePicker && submittedTemplateValue && (
        <input type="hidden" name="notifyEmailTemplate" value={submittedTemplateValue} />
      )}
      {!open && activeBanner.trim() && <input type="hidden" name="notifyEmailBanner" value={activeBanner} />}
      {!open && activeCta.trim() && <input type="hidden" name="notifyEmailCta" value={activeCta} />}

      {open && (
        <div id={panelId} className="space-y-3 border-t-2 border-ink/10 pt-3">
          {/* Editable template fields */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            {!hideTemplatePicker && (
              <div className="sm:col-span-2">
                <label htmlFor={`${idPrefix}-tpl`} className="block font-pixel text-[7px] uppercase text-ink/70">
                  EMAIL BANNER TEMPLATE
                </label>
                <select
                  id={`${idPrefix}-tpl`}
                  name="notifyEmailTemplate"
                  value={activeTemplateChoice === "auto" ? "" : activeTemplateChoice}
                  onChange={(e) =>
                    setTemplateChoice((e.target.value || "auto") as "auto" | EmailTemplateId)
                  }
                  className="field mt-1 !py-1.5 text-xs"
                >
                  <option value="">
                    Auto (match category: {EMAIL_TEMPLATES[autoTemplateId].icon} {EMAIL_TEMPLATES[autoTemplateId].label})
                  </option>
                  {EMAIL_TEMPLATE_IDS.map((id) => {
                    const spec = EMAIL_TEMPLATES[id];
                    return (
                      <option key={id} value={id}>
                        {spec.icon} {spec.label} — {spec.hint}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            <div>
              <label htmlFor={`${idPrefix}-banner`} className="block font-pixel text-[7px] uppercase text-ink/70">
                CUSTOM BANNER LABEL (OPTIONAL)
              </label>
              <input
                id={`${idPrefix}-banner`}
                name="notifyEmailBanner"
                value={activeBanner}
                onChange={(e) => setBanner(e.target.value)}
                placeholder={activeTemplateSpec.bannerTitle}
                maxLength={60}
                className="field mt-1 !py-1.5 text-xs"
              />
            </div>

            <div>
              <label htmlFor={`${idPrefix}-cta`} className="block font-pixel text-[7px] uppercase text-ink/70">
                CUSTOM BUTTON TEXT (OPTIONAL)
              </label>
              <input
                id={`${idPrefix}-cta`}
                name="notifyEmailCta"
                value={activeCta}
                onChange={(e) => setCta(e.target.value)}
                placeholder={activeTemplateSpec.ctaLabel}
                maxLength={48}
                className="field mt-1 !py-1.5 text-xs"
              />
            </div>

            {editableTitleBody && (
              <>
                <div className="sm:col-span-2">
                  <label htmlFor={`${idPrefix}-title`} className="block font-pixel text-[7px] uppercase text-ink/70">
                    CUSTOM NOTIFICATION TITLE (OPTIONAL)
                  </label>
                  <input
                    id={`${idPrefix}-title`}
                    name="notifyTitle"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={defaultTitle}
                    maxLength={200}
                    className="field mt-1 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor={`${idPrefix}-body`} className="block font-pixel text-[7px] uppercase text-ink/70">
                    CUSTOM NOTIFICATION BODY (OPTIONAL)
                  </label>
                  <textarea
                    id={`${idPrefix}-body`}
                    name="notifyBody"
                    rows={2}
                    value={customBody}
                    onChange={(e) => setCustomBody(e.target.value)}
                    placeholder={defaultBody}
                    maxLength={2000}
                    className="field mt-1 text-xs"
                  />
                </div>
              </>
            )}

            <div className="sm:col-span-2">
              <label htmlFor={`${idPrefix}-discord`} className="block font-pixel text-[7px] uppercase text-ink/70">
                CUSTOM DISCORD DM TEXT (OPTIONAL — OVERRIDES DEFAULT DISCORD TEXT)
              </label>
              <textarea
                id={`${idPrefix}-discord`}
                name="notifyDiscordText"
                rows={2}
                value={customDiscord}
                onChange={(e) => setCustomDiscord(e.target.value)}
                placeholder={`**${title}**\n${body}`}
                maxLength={1900}
                className="field mt-1 font-mono text-xs"
              />
            </div>
          </div>

          {/* Live visual preview tabs */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Notification preview channels">
              <span className="font-pixel text-[7px] uppercase text-ink/60">LIVE PREVIEW:</span>
              {(
                [
                  ["email", forceEmail ? "EMAIL" : "BACKUP EMAIL"],
                  ["discord", "DISCORD DM"],
                  ["in_app", "IN-APP"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={`cursor-pointer border px-2 py-0.5 font-pixel text-[7px] uppercase ${
                    tab === k ? "border-acm bg-acm text-white" : "border-ink/25 bg-surface text-ink/75 hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "in_app" && (
              <div className="border-2 border-line bg-surface p-3" role="tabpanel">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-words font-semibold text-ink">{title}</span>
                  <span className="shrink-0 border border-line bg-beige px-1 font-pixel text-[7px] uppercase">{meta.label}</span>
                </div>
                <p className="mt-1 whitespace-pre-line text-xs text-ink/80">{body}</p>
                <span className="mt-2 inline-block break-all font-pixel text-[7px] text-acm-dark">OPEN ▶ {previewUrl}</span>
              </div>
            )}

            {tab === "discord" && (
              <div className="border-2 border-[#5865F2]/40 bg-[#2b2d31] p-3 font-sans text-xs text-[#dbdee1]" role="tabpanel">
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="font-bold text-white">PXL Bot</span>
                  <span className="rounded bg-[#5865F2] px-1 py-0.5 text-[9px] font-bold text-white">APP</span>
                  <span className="text-[10px] text-[#949ba4]">Today · Direct Message</span>
                </div>
                <p className="whitespace-pre-line break-words leading-relaxed">{discordPreview}</p>
              </div>
            )}

            {tab === "email" && emailPreview && (
              <div className="overflow-hidden border-2 border-line bg-surface" role="tabpanel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/25 bg-panel px-3 py-1.5 text-[11px]">
                  <span className="min-w-0 break-words">
                    <span className="font-semibold text-ink/65">Subject:</span>{" "}
                    <strong className="text-title">{emailPreview.subject}</strong>
                  </span>
                  <span className="shrink-0 border border-line/35 bg-surface px-1.5 py-0.5 font-pixel text-[7px] text-ink/75">
                    {activeTemplateSpec.icon} {activeTemplateSpec.label.toUpperCase()}
                  </span>
                </div>
                <iframe
                  title="Live email preview"
                  srcDoc={emailPreview.html}
                  sandbox=""
                  className="h-[min(440px,55dvh)] w-full border-0 bg-[#f4efe6]"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
