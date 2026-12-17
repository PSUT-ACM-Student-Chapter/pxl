"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { ConfirmButton, ConfirmModal } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { SubmitButton } from "@/components/SubmitButton";
import {
  ACTIVE_NOTIFY_CATEGORY_KEYS,
  type AudienceReach,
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
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">CLUB SOCIAL MEDIA LINKS</legend>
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
        <p className="text-xs text-ink/70">
          Shown in notification emails so students can follow PSUT ACM on Instagram, LinkedIn, and the club site.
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
}: {
  batches: number[];
  tracks: { slug: string; name: string }[];
  initialReach: AudienceReach;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<AdminState, FormData>(sendAdminBroadcast, undefined);
  const [scope, setScope] = useState("all");
  const [category, setCategory] = useState<NotifyCategory>("events");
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

  const [pendingBroadcast, setPendingBroadcast] = useState<{ form: FormData; message: string } | null>(null);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isTest = submitter?.value === "test";
    const form = new FormData(e.currentTarget, submitter);
    if (!isTest) {
      const emailWord = forceEmail ? "emails" : "backup emails";
      setPendingBroadcast({
        form,
        message: `Send this broadcast to "${scope}" now? (${effectiveReach.discord} Discord DMs, ${effectiveReach.emailBackup} ${emailWord}). This cannot be undone.`,
      });
      return;
    }
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <ConfirmModal
        open={pendingBroadcast !== null}
        title="SEND BROADCAST"
        message={pendingBroadcast?.message ?? ""}
        confirmLabel="SEND BROADCAST"
        onCancel={() => setPendingBroadcast(null)}
        onConfirm={() => {
          if (!pendingBroadcast) return;
          const form = pendingBroadcast.form;
          setPendingBroadcast(null);
          startTransition(() => action(form));
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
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
      </div>

      <div>
        <label className="label block" htmlFor="bc-title">Title</label>
        <input
          id="bc-title"
          name="title"
          required
          minLength={3}
          maxLength={160}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="PSUT Mock CPC this Friday!"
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
          placeholder="Join us at 18:00 Amman time for a 3-hour mock contest..."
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
          placeholder="/contests"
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
        defaultTitle={title || "PSUT Mock CPC this Friday!"}
        defaultBody={body || "Join us at 18:00 Amman time for a 3-hour mock contest..."}
        previewUrl={url || "/notifications"}
        discordInviteUrl={discordInviteUrl}
        editableTitleBody={false}
        forceEmail={forceEmail}
        defaultOpen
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
        <SubmitButton pending={pending}>📣 SEND BROADCAST</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}
