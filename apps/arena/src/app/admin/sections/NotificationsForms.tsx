"use client";

import { startTransition, useActionState } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { NOTIFICATION_CATEGORIES, NOTIFY_CATEGORY_KEYS, type NotifyGlobalConfig } from "@/lib/notify-rules";
import { type AdminState, saveNotifySettings, sendAdminBroadcast } from "../actions";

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
            <strong>Email (Resend)</strong>
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
        <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">ENABLED CATEGORIES</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {NOTIFY_CATEGORY_KEYS.map((k) => {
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
}: {
  batches: number[];
  tracks: { slug: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<AdminState, FormData>(sendAdminBroadcast, undefined);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const isTest = submitter?.value === "test";
    const form = new FormData(e.currentTarget, submitter);
    if (!isTest) {
      const scope = String(form.get("scope") ?? "all");
      if (!confirm(`Send this broadcast to "${scope}" now?`)) return;
    }
    startTransition(() => action(form));
  };
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="bc-scope">Audience</label>
          <select id="bc-scope" name="scope" defaultValue="all" className="field mt-1">
            <option value="all">All members</option>
            <option value="verified">Verified CF handle only</option>
            <option value="unverified">Unverified handle (setup nudge)</option>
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
          <select id="bc-cat" name="category" defaultValue="events" className="field mt-1">
            {NOTIFY_CATEGORY_KEYS.map((k) => (
              <option key={k} value={k}>{NOTIFICATION_CATEGORIES[k].label}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="label block" htmlFor="bc-title">Title</label>
        <input id="bc-title" name="title" required minLength={3} maxLength={160} placeholder="PSUT Mock CPC this Friday!" className="field mt-1" />
      </div>

      <div>
        <label className="label block" htmlFor="bc-body">Message</label>
        <textarea id="bc-body" name="body" required minLength={5} maxLength={2000} rows={4} placeholder="Join us at 18:00 Amman time for a 3-hour mock contest..." className="field mt-1" />
      </div>

      <div>
        <label className="label block" htmlFor="bc-url">Link <span className="font-normal normal-case text-ink/70">(optional — relative path like /contests or full https:// URL)</span></label>
        <input id="bc-url" name="url" maxLength={300} placeholder="/contests" className="field mt-1 font-mono text-sm" />
      </div>

      <div className="flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:in_app" defaultChecked className="h-4 w-4 accent-acm" /> In-App
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:discord" defaultChecked className="h-4 w-4 accent-acm" /> Discord DM
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ch:email" defaultChecked className="h-4 w-4 accent-acm" /> Email
        </label>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="critical" className="mt-0.5 h-4 w-4 accent-signal" />
        <span>
          <strong>Critical notice (bypass user opt-outs)</strong>
          <span className="block text-xs text-ink/70">Use sparingly for essential account or club notices only.</span>
        </span>
      </label>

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
