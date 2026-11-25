"use client";

import { useState } from "react";
import { NOTIFICATION_CATEGORIES, type AudienceReach, type NotifyCategory } from "@/lib/notify-rules";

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
  /** Global Discord server invite URL (shown in the Backup Email preview). */
  discordInviteUrl?: string | null;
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
};

export function NotificationComposerPreview({
  category,
  reach,
  loadingReach = false,
  defaultTitle,
  defaultBody,
  previewUrl = "/notifications",
  discordInviteUrl,
  discordAnnouncementNote,
  editableTitleBody = true,
  forceEmail = false,
  defaultOpen = false,
}: NotificationComposerPreviewProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<"in_app" | "discord" | "email">("discord");
  const [customTitle, setCustomTitle] = useState("");
  const [customBody, setCustomBody] = useState("");
  const [customDiscord, setCustomDiscord] = useState("");

  const meta = NOTIFICATION_CATEGORIES[category];
  const title = (customTitle.trim() || defaultTitle).trim() || "Notification title";
  const body = (customBody.trim() || defaultBody).trim() || "Notification message body…";
  const fullPreviewUrl = /^https?:\/\//i.test(previewUrl)
    ? previewUrl
    : `https://arena.psutacm.com${previewUrl.startsWith("/") ? previewUrl : `/${previewUrl}`}`;
  const discordPreview = customDiscord.trim() || `**${title}**\n${body}\n${fullPreviewUrl}`;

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
          onClick={() => setOpen((v) => !v)}
          className="font-pixel text-[8px] uppercase text-acm-dark underline"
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

      {/* Always keep hidden inputs when collapsed if the user already typed overrides */}
      {!open && customTitle && <input type="hidden" name="notifyTitle" value={customTitle} />}
      {!open && customBody && <input type="hidden" name="notifyBody" value={customBody} />}
      {!open && customDiscord && <input type="hidden" name="notifyDiscordText" value={customDiscord} />}

      {open && (
        <div className="space-y-3 border-t-2 border-ink/10 pt-3">
          {/* Editable template fields */}
          <div className="grid gap-2 sm:grid-cols-2">
            {editableTitleBody && (
              <>
                <div className="sm:col-span-2">
                  <label className="block font-pixel text-[7px] uppercase text-ink/70">
                    CUSTOM NOTIFICATION TITLE (OPTIONAL)
                  </label>
                  <input
                    name="notifyTitle"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={defaultTitle}
                    maxLength={200}
                    className="field mt-1 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-pixel text-[7px] uppercase text-ink/70">
                    CUSTOM NOTIFICATION BODY (OPTIONAL)
                  </label>
                  <textarea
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
              <label className="block font-pixel text-[7px] uppercase text-ink/70">
                CUSTOM DISCORD DM TEMPLATE (OPTIONAL — OVERRIDES DEFAULT DISCORD TEXT)
              </label>
              <textarea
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
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-pixel text-[7px] uppercase text-ink/60">PREVIEW:</span>
              {(
                [
                  ["discord", "DISCORD DM"],
                  ["email", "BACKUP EMAIL"],
                  ["in_app", "IN-APP"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTab(k)}
                  className={`border px-2 py-0.5 font-pixel text-[7px] uppercase ${
                    tab === k ? "border-acm bg-acm text-white" : "border-ink/25 bg-surface text-ink/75 hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "in_app" && (
              <div className="border-2 border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{title}</span>
                  <span className="border border-line bg-beige px-1 font-pixel text-[7px] uppercase">{meta.label}</span>
                </div>
                <p className="mt-1 whitespace-pre-line text-xs text-ink/80">{body}</p>
                <span className="mt-2 inline-block font-pixel text-[7px] text-acm-dark">OPEN ▶ {previewUrl}</span>
              </div>
            )}

            {tab === "discord" && (
              <div className="border-2 border-[#5865F2]/40 bg-[#2b2d31] p-3 font-sans text-xs text-[#dbdee1]">
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="font-bold text-white">PXL Bot</span>
                  <span className="rounded bg-[#5865F2] px-1 py-0.5 text-[9px] font-bold text-white">APP</span>
                  <span className="text-[10px] text-[#949ba4]">Today · Direct Message</span>
                </div>
                <p className="whitespace-pre-line leading-relaxed">{discordPreview}</p>
              </div>
            )}

            {tab === "email" && (
              <div className="border-2 border-line bg-[#fffdf8] text-[#1b1b26]">
                <div className="flex items-center justify-between bg-[#1b2447] px-3 py-2 text-[11px] font-bold text-[#fffdf8]">
                  <span>PSUT ACM // PXL ARENA</span>
                  <span className="text-[#7bf1a8]">{meta.label.toUpperCase()}</span>
                </div>
                <div className="space-y-2 p-3">
                  <p className="text-[11px] text-ink/60">
                    Subject: <strong>[PXL Arena] {title}</strong>
                  </p>
                  <p className="text-sm font-bold text-[#1b2447]">{title}</p>
                  <p className="whitespace-pre-line text-xs text-[#2b2b38]">{body}</p>
                  <span className="inline-block border-2 border-[#1b1b26] bg-[#1b2447] px-2.5 py-1 text-[10px] font-bold text-white">
                    OPEN IN PXL ARENA ▶
                  </span>
                </div>
                <div className="border-t border-[#c7d2fe] bg-[#eef2ff] px-3 py-2 text-[11px] text-[#1b2447]">
                  <strong>Get instant alerts on Discord instead of email:</strong>{" "}
                  {discordInviteUrl ? (
                    <>
                      Join the PSUT ACM Discord server (<span className="underline">{discordInviteUrl}</span>) and link your Discord on your profile.
                    </>
                  ) : (
                    <>Link your Discord on your PXL Arena profile (set the global Discord invite link in Admin → Notifications).</>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
