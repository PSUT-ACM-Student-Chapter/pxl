"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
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
import { type AdminState, saveNotifySettings, sendAdminBroadcast, sendTestEmailAction } from "../actions";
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
          type="url"
          name="discordInviteUrl"
          defaultValue={config.discordInviteUrl ?? ""}
          placeholder="https://discord.gg/your-invite"
          maxLength={200}
          className="field"
        />
        <p className="text-xs text-ink/70">
          Included in every backup email (and on member settings) so students can join the Discord server and switch to instant Discord DMs.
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
  const [reach, setReach] = useState<AudienceReach>(initialReach);
  const [loadingReach, setLoadingReach] = useState(false);
  const [reachError, setReachError] = useState(false);
  const lastFetchedKeyRef = useRef("all|events|0|0|in_app,discord,email");

  const hasAnyChannel = chInApp || chDiscord || chEmail;
  const effectiveReach: AudienceReach = hasAnyChannel ? reach : { total: 0, inApp: 0, discord: 0, emailBackup: 0 };

  useEffect(() => {
    if (!hasAnyChannel) {
      setLoadingReach(false);
      setReachError(false);
      return;
    }
    const onlyChannels: NotifyChannel[] = [];
    if (chInApp) onlyChannels.push("in_app");
    if (chDiscord) onlyChannels.push("discord");
    if (chEmail) onlyChannels.push("email");

    const queryKey = `${scope}|${category}|${critical ? 1 : 0}|${forceEmail ? 1 : 0}|${onlyChannels.join(",")}`;
    if (queryKey === lastFetchedKeyRef.current) {
      setLoadingReach(false);
      setReachError(false);
      return;
    }

    const controller = new AbortController();
    setLoadingReach(true);
    setReachError(false);

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          scope,
          category,
          critical: critical ? "1" : "0",
          forceEmail: forceEmail ? "1" : "0",
          channels: onlyChannels.join(","),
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
          lastFetchedKeyRef.current = queryKey;
          setReach({
            total: data.total,
            inApp: data.inApp,
            discord: data.discord,
            emailBackup: data.emailBackup,
          });
          setReachError(false);
        } else {
          setReachError(true);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setReachError(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingReach(false);
        }
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [scope, category, critical, forceEmail, chInApp, chDiscord, chEmail, hasAnyChannel]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isTest = submitter?.value === "test";
    const form = new FormData(e.currentTarget, submitter);
    if (!isTest) {
      const emailWord = forceEmail ? "emails" : "backup emails";
      if (!confirm(`Send this broadcast to "${scope}" now? (${effectiveReach.discord} Discord DMs, ${effectiveReach.emailBackup} ${emailWord})`)) {
        return;
      }
    }
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3">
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
