"use client";

import { startTransition, useActionState, useEffect, useMemo, useState } from "react";
import { Dialog } from "@pxl/ui/Dialog";
import { ConfirmButton } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { SubmitButton } from "@/components/SubmitButton";
import {
  absoluteUrl,
  DEFAULT_EMAIL_FOOTER_TAGLINE,
  defaultEmailTemplateForCategory,
  EMAIL_TEMPLATE_IDS,
  EMAIL_TEMPLATES,
  type EmailTemplateId,
  renderNotificationEmailTemplate,
} from "@/lib/email-templates";
import {
  ACTIVE_NOTIFY_CATEGORY_KEYS,
  type AudienceReach,
  type ClubSocialLinks,
  NOTIFICATION_CATEGORIES,
  type NotifyCategory,
  type NotifyChannel,
  type NotifyGlobalConfig,
} from "@/lib/notify-rules";
import type { TrackedDiscordInvite } from "@/lib/discord";
import {
  type AdminState,
  deleteTrackedDiscordInviteAction,
  generateTrackedDiscordInviteAction,
  saveNotifySettings,
  sendAdminBroadcast,
  sendTestEmailAction,
  setActiveDiscordInviteAction,
  syncTrackedDiscordInvitesAction,
} from "../actions";
import { type ReminderFormState, runRemindersNowAction } from "@/app/notifications/actions";

export function TestEmailButton() {
  const [state, action, pending] = useActionState<AdminState, FormData>(sendTestEmailAction, undefined);
  return (
    <form action={action} className="mt-2 space-y-2">
      <SubmitButton pending={pending} pendingText="SENDING TEST EMAIL…" className="btn btn-ghost">
        ✉ SEND TEST EMAIL TO ME
      </SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function RunRemindersButton() {
  const [state, action, pending] = useActionState<ReminderFormState, FormData>(runRemindersNowAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <SubmitButton pending={pending} pendingText="CHECKING RULES…" className="btn btn-ghost">
        ▶ RUN REMINDER CHECK NOW
      </SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function NotifyConfigForm({ config }: { config: NotifyGlobalConfig }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveNotifySettings, undefined);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">GLOBAL CHANNELS</legend>
        <div className="flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="ch:inApp" defaultChecked={config.channels.inApp} className="h-4 w-4 accent-acm" />
            <strong>In-App Inbox</strong>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="ch:discord" defaultChecked={config.channels.discord} className="h-4 w-4 accent-acm" />
            <strong>Discord DMs</strong>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="ch:email" defaultChecked={config.channels.email} className="h-4 w-4 accent-acm" />
            <strong>Email Backup (Resend)</strong>
          </label>
        </div>
        <p className="text-xs text-ink/70">
          Emails are only sent as a backup when Discord isn&apos;t linked or a Discord DM fails to deliver.
        </p>
      </fieldset>

      <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">DISCORD SERVER INVITE LINK (GLOBAL)</legend>
        <input
          key={config.discordInviteUrl ?? ""}
          type="url"
          name="discordInviteUrl"
          defaultValue={config.discordInviteUrl ?? ""}
          placeholder="https://discord.gg/your-invite"
          maxLength={200}
          className="field"
        />
        <p className="text-xs text-ink/70">
          Included alongside the 1-click Connect Discord button in notification emails so students can join the server and get instant DMs &amp; push alerts.
        </p>
      </fieldset>

      <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">EMAIL REPLY-TO ADDRESS (GLOBAL)</legend>
        <input
          key={config.replyToEmail ?? ""}
          type="email"
          name="replyToEmail"
          defaultValue={config.replyToEmail ?? ""}
          placeholder="acm-club@std.psut.edu.jo"
          maxLength={160}
          className="field"
        />
        <p className="text-xs text-ink/70">
          When students reply to form attendance confirmations or Arena notification emails, their replies will be routed to this address. Leave blank to use the default (acm-club@std.psut.edu.jo).
        </p>
      </fieldset>

      <fieldset className="space-y-2.5 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">SHARED EMAIL FOOTER &amp; CLUB SOCIALS</legend>
        <div className="grid gap-2.5 sm:grid-cols-3">
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-title">Instagram</span>
            <input
              type="url"
              name="social:instagram"
              defaultValue={config.socialLinks?.instagram ?? ""}
              placeholder="https://instagram.com/psutacm"
              maxLength={240}
              className="field !py-1.5 text-xs"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-title">LinkedIn</span>
            <input
              type="url"
              name="social:linkedin"
              defaultValue={config.socialLinks?.linkedin ?? ""}
              placeholder="https://linkedin.com/company/psutacm"
              maxLength={240}
              className="field !py-1.5 text-xs"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-title">Website / Linktree</span>
            <input
              type="url"
              name="social:website"
              defaultValue={config.socialLinks?.website ?? ""}
              placeholder="https://psutacm.com"
              maxLength={240}
              className="field !py-1.5 text-xs"
            />
          </label>
        </div>
        <label className="block space-y-1 text-xs">
          <span className="font-semibold text-title">Shared Footer Tagline (optional)</span>
          <input
            key={config.emailFooterNote ?? ""}
            type="text"
            name="emailFooterNote"
            defaultValue={config.emailFooterNote ?? ""}
            placeholder={DEFAULT_EMAIL_FOOTER_TAGLINE}
            maxLength={240}
            className="field !py-1.5 text-xs"
          />
        </label>
        <p className="text-xs text-ink/70">
          Every Arena &amp; attendance email automatically includes a unified footer with PXL Arena, Contests, PXL IDE, Discord invite, Reply-To, and these club social links.
        </p>
      </fieldset>

      <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">ENABLED CATEGORIES</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ACTIVE_NOTIFY_CATEGORY_KEYS.map((k) => {
            const meta = NOTIFICATION_CATEGORIES[k];
            return (
              <label key={k} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name={`cat:${k}`} defaultChecked={config.categories[k]} className="mt-0.5 h-4 w-4 accent-acm" />
                <span>
                  <strong>{meta.label}</strong>
                  <span className="block text-xs text-ink/70">{meta.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <SubmitButton pending={pending}>SAVE GLOBAL SETTINGS</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function TrackedDiscordInvitesManager({
  invites,
  activeInviteUrl,
  botReady,
}: {
  invites: TrackedDiscordInvite[];
  activeInviteUrl: string | null;
  botReady: boolean;
}) {
  const [genState, genAction, genPending] = useActionState<AdminState, FormData>(
    generateTrackedDiscordInviteAction,
    undefined,
  );
  const [syncState, syncAction, syncPending] = useActionState<AdminState, FormData>(
    syncTrackedDiscordInvitesAction,
    undefined,
  );
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const totalJoins = invites.reduce((sum, i) => sum + (i.uses ?? 0), 0);

  async function copyUrl(code: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode((c) => (c === code ? null : c)), 2000);
    } catch {
      window.prompt("Copy Discord invite link:", url);
    }
  }

  return (
    <div className="space-y-4">
      {!botReady && (
        <div className="border-2 border-amber bg-amber/20 px-3 py-2 text-xs text-ink">
          <strong>Discord bot not connected locally:</strong> Set <code>DISCORD_BOT_TOKEN</code> and link a server under
          Admin → Discord to generate &amp; track live Discord invite links. You can still paste a manual invite URL in
          Global Settings below.
        </div>
      )}

      {/* Generate New Tracked Invite */}
      <form
        action={genAction}
        className="space-y-3 border-2 border-line bg-surface p-3.5 shadow-[2px_2px_0_0_var(--color-shadow)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-pixel text-[8px] text-title">GENERATE TRACKED DISCORD INVITE (VIA BOT)</p>
          <span className="text-xs text-ink/70">
            Total tracked joins: <strong className="text-title">{totalJoins}</strong>
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-4">
          <label className="space-y-1 text-xs sm:col-span-2">
            <span className="font-semibold text-title">Campaign / Label</span>
            <input
              type="text"
              name="label"
              required
              maxLength={80}
              placeholder="e.g. Form Nudges, Instagram Bio, Spring 2026"
              className="field !py-1.5 text-xs"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-title">Expires</span>
            <select name="maxAgeSeconds" defaultValue="0" className="field !py-1.5 text-xs">
              <option value="0">Never</option>
              <option value="604800">7 days</option>
              <option value="86400">24 hours</option>
            </select>
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-title">Max Uses</span>
            <select name="maxUses" defaultValue="0" className="field !py-1.5 text-xs">
              <option value="0">Unlimited</option>
              <option value="25">25 joins</option>
              <option value="50">50 joins</option>
              <option value="100">100 joins</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input type="checkbox" name="setAsDefault" defaultChecked className="h-4 w-4 accent-acm" />
            <span>Use this invite in all notifications, emails &amp; form nudges</span>
          </label>
          <button
            type="submit"
            disabled={genPending || !botReady}
            className="btn disabled:opacity-50"
          >
            {genPending ? "GENERATING…" : "+ GENERATE INVITE LINK"}
          </button>
        </div>
        <FormResult state={genState} />
      </form>

      {/* Tracked Invites Table + Sync */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-pixel text-[8px] text-ink/75">TRACKED INVITE LINKS ({invites.length})</p>
          <form action={syncAction}>
            <button
              type="submit"
              disabled={syncPending || !botReady || invites.length === 0}
              className="chip text-xs disabled:opacity-50"
            >
              {syncPending ? "SYNCING…" : "↻ REFRESH JOIN COUNTS"}
            </button>
          </form>
        </div>
        <FormResult state={syncState} />

        {invites.length === 0 ? (
          <p className="border-2 border-dashed border-ink/25 bg-surface p-4 text-center text-xs text-ink/70">
            No bot-generated invite links yet. Generate one above to track how many students join Discord from emails,
            form nudges, or Instagram!
          </p>
        ) : (
          <div className="overflow-x-auto border-2 border-line bg-surface">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b-2 border-line bg-navy text-paper font-pixel text-[8px]">
                <tr>
                  <th className="p-2.5">LABEL</th>
                  <th className="p-2.5">INVITE LINK</th>
                  <th className="p-2.5 text-center">JOINS</th>
                  <th className="p-2.5 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/15">
                {invites.map((inv) => {
                  const isActive = activeInviteUrl === inv.url;
                  return (
                    <tr key={inv.code} className={isActive ? "bg-sky/15" : ""}>
                      <td className="p-2.5">
                        <div className="font-semibold text-title">{inv.label}</div>
                        <div className="text-[11px] text-ink/65">
                          {inv.channelName ? `#${inv.channelName}` : "Server invite"}
                          {inv.createdBy ? ` · by ${inv.createdBy}` : ""}
                        </div>
                      </td>
                      <td className="p-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="bg-panel px-1.5 py-0.5 text-[11px]">{inv.url}</code>
                          <button
                            type="button"
                            onClick={() => copyUrl(inv.code, inv.url)}
                            className="border border-line bg-panel px-1.5 py-0.5 font-pixel text-[7px] hover:bg-sky/30"
                          >
                            {copiedCode === inv.code ? "✔ COPIED" : "COPY"}
                          </button>
                        </div>
                      </td>
                      <td className="p-2.5 text-center">
                        <span className="inline-block bg-phosphor px-2 py-0.5 font-pixel text-[9px] text-ink">
                          {inv.uses}
                          {inv.maxUses > 0 ? ` / ${inv.maxUses}` : ""}
                        </span>
                      </td>
                      <td className="p-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {inv.expired ? (
                            <span className="bg-signal/20 px-2 py-1 font-pixel text-[7px] text-signal">
                              {isActive ? "⚠ ACTIVE · EXPIRED" : "EXPIRED"}
                            </span>
                          ) : isActive ? (
                            <span className="bg-acm px-2 py-1 font-pixel text-[7px] text-white">
                              ★ ACTIVE IN EMAILS
                            </span>
                          ) : (
                            <form action={setActiveDiscordInviteAction}>
                              <input type="hidden" name="url" value={inv.url} />
                              <button
                                type="submit"
                                className="cursor-pointer border-2 border-line bg-panel px-2 py-1 font-pixel text-[7px] hover:bg-sky/30"
                              >
                                USE IN EMAILS
                              </button>
                            </form>
                          )}
                          <form action={deleteTrackedDiscordInviteAction}>
                            <input type="hidden" name="code" value={inv.code} />
                            <input type="hidden" name="revoke" value="1" />
                            <ConfirmButton
                              title="REVOKE DISCORD INVITE"
                              message={`Revoke "${inv.label}" (${inv.url}) on Discord and remove it from tracking? This cannot be undone.`}
                              confirmLabel="REVOKE INVITE"
                              className="cursor-pointer border-2 border-signal bg-surface px-2 py-1 font-pixel text-[7px] text-signal hover:bg-signal/15"
                            >
                              REVOKE
                            </ConfirmButton>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function BroadcastForm({
  batches,
  tracks,
  initialReach,
  discordInviteUrl,
  socialLinks,
  replyToEmail,
  emailFooterNote,
}: {
  batches: number[];
  tracks: { slug: string; name: string }[];
  initialReach: AudienceReach;
  discordInviteUrl?: string | null;
  socialLinks?: ClubSocialLinks | null;
  replyToEmail?: string | null;
  emailFooterNote?: string | null;
}) {
  const [state, action, pending] = useActionState<AdminState, FormData>(sendAdminBroadcast, undefined);
  const [scope, setScope] = useState("all");
  const [category, setCategory] = useState<NotifyCategory>("events");
  const [emailTemplate, setEmailTemplate] = useState<"auto" | EmailTemplateId>("auto");
  const [emailBannerLabel, setEmailBannerLabel] = useState("");
  const [emailCtaLabel, setEmailCtaLabel] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [chInApp, setChInApp] = useState(true);
  const [chDiscord, setChDiscord] = useState(true);
  const [chEmail, setChEmail] = useState(true);
  const [critical, setCritical] = useState(false);
  const [forceEmail, setForceEmail] = useState(false);
  const [reachState, setReachState] = useState<{ key: string; reach: AudienceReach; error: boolean }>({
    key: "all|events|0|0|in_app,discord,email",
    reach: initialReach,
    error: false,
  });

  const onlyChannels: NotifyChannel[] = [];
  if (chInApp) onlyChannels.push("in_app");
  if (chDiscord) onlyChannels.push("discord");
  if (chEmail) onlyChannels.push("email");
  const channelsParam = onlyChannels.join(",");
  const hasAnyChannel = onlyChannels.length > 0;
  const queryKey = `${scope}|${category}|${critical ? 1 : 0}|${forceEmail ? 1 : 0}|${channelsParam}`;

  const loadingReach = hasAnyChannel && reachState.key !== queryKey;
  const reachError = hasAnyChannel && reachState.key === queryKey && reachState.error;
  const effectiveReach: AudienceReach = hasAnyChannel
    ? reachState.reach
    : { total: 0, inApp: 0, discord: 0, emailBackup: 0 };

  const autoTemplateId = defaultEmailTemplateForCategory(category);
  const resolvedTemplateId: EmailTemplateId = emailTemplate === "auto" ? autoTemplateId : emailTemplate;
  const activeTemplate = EMAIL_TEMPLATES[resolvedTemplateId];

  useEffect(() => {
    if (!loadingReach) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          scope,
          category,
          critical: critical ? "1" : "0",
          forceEmail: forceEmail ? "1" : "0",
          channels: channelsParam,
        });
        const res = await fetch(`/api/admin/broadcast-reach?${params.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Partial<AudienceReach>;
        if (
          typeof data?.total === "number" &&
          typeof data?.inApp === "number" &&
          typeof data?.discord === "number" &&
          typeof data?.emailBackup === "number"
        ) {
          setReachState({
            key: queryKey,
            reach: {
              total: data.total,
              inApp: data.inApp,
              discord: data.discord,
              emailBackup: data.emailBackup,
            },
            error: false,
          });
        } else {
          setReachState((prev) => ({ key: queryKey, reach: prev.reach, error: true }));
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setReachState((prev) => ({ key: queryKey, reach: prev.reach, error: true }));
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadingReach, queryKey, scope, category, critical, forceEmail, channelsParam]);

  const [pendingBroadcast, setPendingBroadcast] = useState<{
    form: FormData;
    discordText: string;
  } | null>(null);
  const [confirmPreviewTab, setConfirmPreviewTab] = useState<"email" | "discord" | "in_app">("email");
  const enabledPreviewTabs = useMemo(() => {
    const tabs: Array<{ id: "email" | "discord" | "in_app"; label: string }> = [];
    if (chEmail) tabs.push({ id: "email", label: "✉ EMAIL PREVIEW" });
    if (chDiscord) tabs.push({ id: "discord", label: "💬 DISCORD DM PREVIEW" });
    if (chInApp) tabs.push({ id: "in_app", label: "🔔 IN-APP PREVIEW" });
    return tabs;
  }, [chEmail, chDiscord, chInApp]);
  const activeConfirmTab = enabledPreviewTabs.some((t) => t.id === confirmPreviewTab)
    ? confirmPreviewTab
    : (enabledPreviewTabs[0]?.id ?? "in_app");

  const confirmEmailPreview = useMemo(() => {
    if (!pendingBroadcast || !chEmail) return null;
    return renderNotificationEmailTemplate(
      {
        category,
        title: title.trim() || "PXL Arena Update",
        body: body.trim(),
        url: url.trim() || "/notifications",
        discordInviteUrl,
        socialLinks,
        replyTo: replyToEmail,
        footerNote: emailFooterNote,
        forced: forceEmail,
        emailTemplate: resolvedTemplateId,
        emailBannerLabel: emailBannerLabel.trim() || null,
        emailCtaLabel: emailCtaLabel.trim() || null,
      },
      { preview: true },
    );
  }, [
    pendingBroadcast,
    chEmail,
    category,
    title,
    body,
    url,
    discordInviteUrl,
    socialLinks,
    replyToEmail,
    emailFooterNote,
    forceEmail,
    resolvedTemplateId,
    emailBannerLabel,
    emailCtaLabel,
  ]);

  const loadStarterCopy = (templateId: EmailTemplateId) => {
    const spec = EMAIL_TEMPLATES[templateId];
    if (spec.starterTitle) setTitle(spec.starterTitle);
    if (spec.starterBody) setBody(spec.starterBody);
    if (spec.starterUrl) setUrl(spec.starterUrl);
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isTest = submitter?.value === "test";
    const form = new FormData(e.currentTarget, submitter);
    if (!isTest) {
      const rawCustomDiscord = form.get("notifyDiscordText");
      const customDiscord = typeof rawCustomDiscord === "string" ? rawCustomDiscord.trim() : "";
      const linkPreview = absoluteUrl(url.trim() || "/notifications");
      setConfirmPreviewTab(chEmail ? "email" : chDiscord ? "discord" : "in_app");
      setPendingBroadcast({
        form,
        discordText: customDiscord || `**${title.trim()}**\n${body.trim()}\n${linkPreview}`,
      });
      return;
    }
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Dialog
        open={pendingBroadcast !== null}
        onClose={() => setPendingBroadcast(null)}
        title="PREVIEW & CONFIRM BROADCAST"
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={() => setPendingBroadcast(null)} className="btn btn-ghost">
              ← EDIT MESSAGE
            </button>
            <button
              type="button"
              disabled={pending || !hasAnyChannel}
              onClick={() => {
                if (!pendingBroadcast || !hasAnyChannel) return;
                const form = pendingBroadcast.form;
                setPendingBroadcast(null);
                startTransition(() => action(form));
              }}
              className="btn disabled:opacity-50"
            >
              {pending ? "SENDING…" : "📣 CONFIRM & SEND BROADCAST"}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line/30 bg-panel px-3 py-2 text-xs">
            <span>
              Target audience: <strong className="font-mono text-title">{scope}</strong>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {chDiscord && (
                <span className="border border-line bg-surface px-1.5 py-0.5 font-semibold">
                  💬 {effectiveReach.discord} Discord DM{effectiveReach.discord === 1 ? "" : "s"}
                </span>
              )}
              {chEmail && (
                <span className="border border-line bg-surface px-1.5 py-0.5 font-semibold">
                  ✉ {effectiveReach.emailBackup} {forceEmail ? "Email" : "Backup Email"}
                  {effectiveReach.emailBackup === 1 ? "" : "s"}
                </span>
              )}
              {chInApp && (
                <span className="border border-ink/25 bg-surface px-1.5 py-0.5">
                  🔔 {effectiveReach.inApp} In-App
                </span>
              )}
              {!hasAnyChannel && (
                <span className="border border-signal bg-signal/10 px-1.5 py-0.5 font-semibold text-signal">
                  No delivery channels selected
                </span>
              )}
            </div>
          </div>

          {enabledPreviewTabs.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Broadcast preview channels">
              {enabledPreviewTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={activeConfirmTab === t.id}
                  onClick={() => setConfirmPreviewTab(t.id)}
                  className={`cursor-pointer border px-2.5 py-1 font-pixel text-[8px] uppercase ${
                    activeConfirmTab === t.id
                      ? "border-acm bg-acm text-white"
                      : "border-ink/25 bg-surface text-ink/75 hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {activeConfirmTab === "email" && chEmail && confirmEmailPreview && (
            <div className="overflow-hidden border-2 border-line bg-surface" role="tabpanel">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/25 bg-panel px-3 py-1.5 text-xs">
                <span className="min-w-0 break-words">
                  <span className="text-ink/65">Subject:</span>{" "}
                  <strong className="text-title">{confirmEmailPreview.subject}</strong>
                </span>
                <span className="shrink-0 border border-line/35 bg-surface px-1.5 py-0.5 font-pixel text-[7px] text-ink/75">
                  {activeTemplate.icon} {activeTemplate.label.toUpperCase()}
                </span>
              </div>
              <iframe
                title="Mandatory pre-send email preview"
                srcDoc={confirmEmailPreview.html}
                sandbox=""
                className="h-[min(420px,52dvh)] w-full border-0 bg-[#f4efe6]"
              />
            </div>
          )}

          {activeConfirmTab === "discord" && chDiscord && pendingBroadcast && (
            <div className="border-2 border-[#5865F2]/40 bg-[#2b2d31] p-3.5 font-sans text-xs text-[#dbdee1]" role="tabpanel">
              <div className="mb-1 flex items-center gap-1.5">
                <span className="font-bold text-white">PXL Bot</span>
                <span className="rounded bg-[#5865F2] px-1 py-0.5 text-[9px] font-bold text-white">APP</span>
                <span className="text-[10px] text-[#949ba4]">Direct Message</span>
              </div>
              <p className="whitespace-pre-line break-words leading-relaxed">{pendingBroadcast.discordText}</p>
            </div>
          )}

          {activeConfirmTab === "in_app" && chInApp && (
            <div className="border-2 border-line bg-surface p-3.5 text-xs" role="tabpanel">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words font-semibold text-title">
                  {title.trim() || "PXL Arena Update"}
                </span>
                <span className="shrink-0 border border-line bg-beige px-1.5 py-0.5 font-pixel text-[7px] uppercase">
                  {NOTIFICATION_CATEGORIES[category].label}
                </span>
              </div>
              <p className="mt-1.5 whitespace-pre-line break-words text-ink/85">{body.trim()}</p>
              <span className="mt-2 inline-block break-all font-pixel text-[7px] text-acm-dark">
                OPEN ▶ {url.trim() || "/notifications"}
              </span>
            </div>
          )}

          {!hasAnyChannel ? (
            <p className="border-2 border-signal bg-signal/10 px-3 py-2 text-xs text-signal">
              Select at least one delivery channel (In-App, Discord DM, or Email) before sending.
            </p>
          ) : (
            <p className="text-xs text-ink/70">
              Review the banner, subject, message, and shared club footer above. Once sent, broadcasts cannot be undone.
            </p>
          )}
        </div>
      </Dialog>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label block" htmlFor="bc-scope">Audience</label>
          <select id="bc-scope" name="scope" value={scope} onChange={(e) => setScope(e.target.value)} className="field mt-1">
            <option value="all">All members</option>
            <option value="verified">Verified CF handle only</option>
            <option value="unverified">Unverified handle (setup nudge)</option>
            <option value="unlinked_discord">No Discord linked (invite nudge)</option>
            <option value="coaches">Approved coaches</option>
            <option value="trainers">Current semester trainers &amp; heads</option>
            <option value="admins">Admins &amp; developers</option>
            {batches.length > 0 && (
              <optgroup label="By batch">
                {batches.map((y) => (
                  <option key={y} value={`batch:${y}`}>Batch {y}</option>
                ))}
              </optgroup>
            )}
            {tracks.length > 0 && (
              <optgroup label="By training track (current semester)">
                {tracks.map((t) => (
                  <option key={t.slug} value={`track:${t.slug}`}>Track: {t.name}</option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div>
          <label className="label block" htmlFor="bc-cat">Category</label>
          <select
            id="bc-cat"
            name="category"
            value={category}
            onChange={(e) => setCategory(e.target.value as NotifyCategory)}
            className="field mt-1"
          >
            {ACTIVE_NOTIFY_CATEGORY_KEYS.map((k) => (
              <option key={k} value={k}>{NOTIFICATION_CATEGORIES[k].label}</option>
            ))}
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label className="label block" htmlFor="bc-template">Email Template</label>
            {activeTemplate.starterBody && (
              <button
                type="button"
                onClick={() => loadStarterCopy(resolvedTemplateId)}
                className="cursor-pointer font-pixel text-[7px] uppercase text-acm-dark underline hover:text-title"
              >
                USE STARTER COPY
              </button>
            )}
          </div>
          <select
            id="bc-template"
            name="notifyEmailTemplate"
            value={emailTemplate === "auto" ? "" : emailTemplate}
            onChange={(e) => setEmailTemplate((e.target.value || "auto") as "auto" | EmailTemplateId)}
            className="field mt-1"
          >
            <option value="">
              Auto ({EMAIL_TEMPLATES[autoTemplateId].icon} {EMAIL_TEMPLATES[autoTemplateId].label})
            </option>
            {EMAIL_TEMPLATE_IDS.map((id) => {
              const spec = EMAIL_TEMPLATES[id];
              return (
                <option key={id} value={id}>
                  {spec.icon} {spec.label}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      <div>
        <label className="label block" htmlFor="bc-title">Title / Subject</label>
        <input
          id="bc-title"
          name="title"
          required
          minLength={3}
          maxLength={160}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={activeTemplate.starterTitle || "PSUT Mock CPC this Friday!"}
          className="field mt-1"
        />
      </div>

      <div>
        <label className="label block" htmlFor="bc-body">Message</label>
        <textarea
          id="bc-body"
          name="body"
          required
          minLength={5}
          maxLength={2000}
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={activeTemplate.starterBody || "Join us at 18:00 Amman time for a 3-hour mock contest..."}
          className="field mt-1"
        />
      </div>

      <div>
        <label className="label block" htmlFor="bc-url">Link <span className="font-normal normal-case text-ink/70">(optional — relative path like /contests or full https:// URL)</span></label>
        <input
          id="bc-url"
          name="url"
          maxLength={300}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={activeTemplate.starterUrl || "/contests"}
          className="field mt-1 font-mono text-sm"
        />
      </div>

      <div className="flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:in_app" checked={chInApp} onChange={(e) => setChInApp(e.target.checked)} className="h-4 w-4 accent-acm" /> In-App
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:discord" checked={chDiscord} onChange={(e) => setChDiscord(e.target.checked)} className="h-4 w-4 accent-acm" /> Discord DM
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:email" checked={chEmail} onChange={(e) => setChEmail(e.target.checked)} className="h-4 w-4 accent-acm" /> Email (Backup)
        </label>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="forceEmail"
          checked={forceEmail}
          onChange={(e) => setForceEmail(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-acm"
        />
        <span>
          <strong>Force send Email (in addition to Discord DM)</strong>
          <span className="block text-xs text-ink/70">
            By default emails are only sent if Discord isn&apos;t available. Check this for important announcements that should also land in everyone&apos;s inbox.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="critical" checked={critical} onChange={(e) => setCritical(e.target.checked)} className="mt-0.5 h-4 w-4 accent-signal" />
        <span>
          <strong>Critical notice (bypass user opt-outs)</strong>
          <span className="block text-xs text-ink/70">Use sparingly for essential account or club notices only.</span>
        </span>
      </label>

      <NotificationComposerPreview
        category={category}
        reach={effectiveReach}
        loadingReach={loadingReach}
        defaultTitle={title || activeTemplate.starterTitle || "PSUT Mock CPC this Friday!"}
        defaultBody={body || activeTemplate.starterBody || "Join us at 18:00 Amman time for a 3-hour mock contest..."}
        previewUrl={url.trim() || "/notifications"}
        discordInviteUrl={discordInviteUrl}
        socialLinks={socialLinks}
        replyToEmail={replyToEmail}
        emailFooterNote={emailFooterNote}
        editableTitleBody={false}
        forceEmail={forceEmail}
        defaultOpen
        defaultTab={chEmail ? "email" : "discord"}
        emailTemplate={emailTemplate}
        onEmailTemplateChange={setEmailTemplate}
        emailBannerLabel={emailBannerLabel}
        onEmailBannerLabelChange={setEmailBannerLabel}
        emailCtaLabel={emailCtaLabel}
        onEmailCtaLabelChange={setEmailCtaLabel}
        hideTemplatePicker
      />
      {reachError && (
        <p className="text-xs text-ink/70">
          Couldn&apos;t refresh the live reach preview just now — your options are still applied when you send.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" name="mode" value="test" disabled={pending} className="btn btn-ghost">
          TEST TO ME FIRST
        </button>
        <SubmitButton pending={pending}>👁 PREVIEW &amp; SEND BROADCAST</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}
