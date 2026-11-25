"use client";

import { startTransition, useActionState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { effectiveCategoryPrefs, NOTIFICATION_CATEGORIES, type NotifyCategory, type NotifyPrefs } from "@/lib/notify-rules";
import { confirmCheck, connectApiKey, saveNotificationPrefs, saveSettings, startCheck, type FormState } from "./actions";

export function StartCheckForm({ current }: { current?: string | null }) {
  const [state, action] = useActionState<FormState, FormData>(startCheck, undefined);
  return (
    <form action={action} className="space-y-3">
      <label className="label block" htmlFor="handle">Codeforces handle</label>
      <div className="flex gap-3">
        <input id="handle" name="handle" required defaultValue={current ?? ""} className="field" placeholder="tourist" autoComplete="off" />
        <SubmitButton pendingText="…" className="btn shrink-0">NEXT ▶</SubmitButton>
      </div>
      {state?.error && <Flash>{state.error}</Flash>}
    </form>
  );
}

export function ConfirmCheckForm() {
  const [state, action] = useActionState<FormState, FormData>(confirmCheck, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="ASKING CODEFORCES…">✓ I SUBMITTED IT, CHECK NOW</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

/** Intake years to pick from, newest first. */
const YEARS = Array.from({ length: new Date().getFullYear() - 2000 + 1 }, (_, i) => new Date().getFullYear() - i);

export function SettingsForm({ batch, hidden }: { batch: number | null; hidden: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(saveSettings, undefined);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label block" htmlFor="batch">
          Batch (the year you joined PSUT)
        </label>
        <select id="batch" name="batch" required defaultValue={batch ?? ""} aria-describedby="batch-help" className="field mt-1 max-w-48">
          <option value="" disabled>
            Pick your batch
          </option>
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <p id="batch-help" className="mt-1 text-xs text-ink/75">
          Required. It puts you on your batch&apos;s scoreboard, and saving takes you there.
        </p>
      </div>
      <label className="flex items-start gap-3">
        <input type="checkbox" name="hidden" defaultChecked={hidden} className="mt-1 h-5 w-5 accent-acm" />
        <span>
          <strong>Hide me from public scoreboards and profiles.</strong>
          <span className="block text-xs text-ink/70">You still see your own stats and can still duel.</span>
        </span>
      </label>
      <SubmitButton>SAVE</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

export function ApiKeyForm() {
  const [state, action] = useActionState<FormState, FormData>(connectApiKey, undefined);
  return (
    <form action={action} className="space-y-3" autoComplete="off">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="key">Key</label>
          <input id="key" name="key" required className="field mt-1 font-mono text-sm" spellCheck={false} />
        </div>
        <div>
          <label className="label block" htmlFor="secret">Secret</label>
          <input id="secret" name="secret" type="password" required className="field mt-1 font-mono text-sm" spellCheck={false} />
        </div>
      </div>
      <SubmitButton pendingText="CHECKING WITH CODEFORCES…">🔑 CONNECT KEY</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

export function NotificationPrefsForm({
  prefs,
  categories,
  enrolledTracks,
  hasDiscord,
  emailReady,
}: {
  prefs: NotifyPrefs;
  categories: NotifyCategory[];
  enrolledTracks: { slug: string; name: string }[];
  hasDiscord: boolean;
  emailReady: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveNotificationPrefs, undefined);
  const muted = new Set(prefs.mutedTracks ?? []);
  const fallbackOn = prefs.discordFallbackToEmail ?? true;
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-left text-sm">
          <thead className="bg-beige font-pixel text-[8px]">
            <tr>
              <th className="p-2">EVENT</th>
              <th className="p-2 text-center">IN-APP</th>
              <th className="p-2 text-center">DISCORD DM</th>
              <th className="p-2 text-center">EMAIL</th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10 bg-surface">
            {categories.map((cat) => {
              const meta = NOTIFICATION_CATEGORIES[cat];
              const cur = effectiveCategoryPrefs(prefs, cat);
              return (
                <tr key={cat}>
                  <td className="p-2">
                    <span className="font-semibold">{meta.label}</span>
                    {meta.group !== "member" && (
                      <span className="ml-1.5 border border-line bg-beige px-1 font-pixel text-[7px] uppercase">
                        {meta.group}
                      </span>
                    )}
                    <span className="block text-xs text-ink/70">{meta.hint}</span>
                  </td>
                  <td className="p-2 text-center">
                    <input
                      type="checkbox"
                      name={`cat:${cat}:inApp`}
                      defaultChecked={cur.inApp}
                      aria-label={`${meta.label} in-app`}
                      className="h-4 w-4 accent-acm"
                    />
                  </td>
                  <td className="p-2 text-center">
                    <input
                      type="checkbox"
                      name={`cat:${cat}:discord`}
                      defaultChecked={cur.discord}
                      aria-label={`${meta.label} Discord DM`}
                      className="h-4 w-4 accent-acm"
                    />
                  </td>
                  <td className="p-2 text-center">
                    <input
                      type="checkbox"
                      name={`cat:${cat}:email`}
                      defaultChecked={cur.email}
                      aria-label={`${meta.label} email`}
                      className="h-4 w-4 accent-acm"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="discordFallbackToEmail" defaultChecked={fallbackOn} className="mt-0.5 h-5 w-5 accent-acm" />
        <span>
          <strong>Fall back to email if Discord DM can&apos;t reach me.</strong>
          <span className="block text-xs text-ink/70">
            If Discord isn&apos;t linked or your DMs are closed, we&apos;ll email you instead for Discord-enabled alerts.
          </span>
        </span>
      </label>

      {enrolledTracks.length > 0 && (
        <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
          <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">MUTE SPECIFIC TRACKS</legend>
          <p className="text-xs text-ink/70">Checked tracks won&apos;t send you training notifications.</p>
          <div className="flex flex-wrap gap-4">
            {enrolledTracks.map((t) => (
              <label key={t.slug} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="mutedTrack" value={t.slug} defaultChecked={muted.has(t.slug)} className="h-4 w-4 accent-acm" />
                {t.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3 text-xs text-ink/70">
        {!hasDiscord && <span>Discord not linked yet (see DISCORD.LNK below).</span>}
        {!emailReady && <span>Email delivery is currently turned off by the club admins.</span>}
      </div>

      <SubmitButton pending={pending}>SAVE NOTIFICATIONS</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

