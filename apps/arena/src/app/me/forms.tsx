"use client";

import { startTransition, useActionState, useState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { BATCH_MIN_YEAR } from "@/lib/batch";
import {
  effectiveCategoryPrefs,
  NOTIFICATION_CATEGORIES,
  type ChannelPrefs,
  type NotifyCategory,
  type NotifyPrefs,
} from "@/lib/notify-rules";
import { confirmCheck, connectApiKey, saveBatch, saveNotificationPrefs, savePrivacy, startCheck, type FormState } from "./actions";

export function StartCheckForm({ current }: { current?: string | null }) {
  const [state, action] = useActionState<FormState, FormData>(startCheck, undefined);
  return (
    <form action={action} className="space-y-3">
      <label className="label block" htmlFor="cf-handle">Codeforces handle</label>
      <div className="flex gap-3">
        <input id="cf-handle" name="handle" required defaultValue={current ?? ""} className="field" placeholder="tourist" autoComplete="off" />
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
const YEARS = Array.from({ length: new Date().getFullYear() - BATCH_MIN_YEAR + 1 }, (_, i) => new Date().getFullYear() - i);

export function BatchForm({
  batch,
  batchInferred = false,
}: {
  batch: number | null;
  batchInferred?: boolean;
}) {
  const [state, action] = useActionState<FormState, FormData>(saveBatch, undefined);
  return (
    <form action={action} className="space-y-3">
      <div>
        <label className="label block" htmlFor="batch-select">
          University batch (year you joined PSUT)
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <select id="batch-select" name="batch" required defaultValue={batch ?? ""} aria-describedby="batch-help" className="field max-w-48 scroll-mt-28">
            <option value="" disabled>
              Pick your batch
            </option>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <SubmitButton pendingText="SAVING…">SAVE BATCH</SubmitButton>
        </div>
        <p id="batch-help" className="mt-1.5 text-xs text-ink/75">
          {batchInferred
            ? "Detected from your PSUT email — confirm or change it to join your batch's scoreboard."
            : "Places you on your batch's scoreboard so you can compare progress with your year."}
        </p>
      </div>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

export function PrivacyForm({ hidden }: { hidden: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(savePrivacy, undefined);
  return (
    <form action={action} className="space-y-3">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" name="hidden" defaultChecked={hidden} className="mt-0.5 h-5 w-5 accent-acm" />
        <span>
          <strong className="text-sm text-title">Hide me from public scoreboards and profiles</strong>
          <span className="block text-xs text-ink/70">
            You still see your own stats, practice normally, and can still challenge friends to duels.
          </span>
        </span>
      </label>
      <SubmitButton pendingText="SAVING…">SAVE PRIVACY</SubmitButton>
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

type ChannelKey = keyof ChannelPrefs;

function buildInitialMatrix(prefs: NotifyPrefs, categories: NotifyCategory[]): Record<NotifyCategory, ChannelPrefs> {
  const out = {} as Record<NotifyCategory, ChannelPrefs>;
  for (const cat of categories) out[cat] = effectiveCategoryPrefs(prefs, cat);
  return out;
}

function serializePrefs(
  categories: NotifyCategory[],
  matrix: Record<NotifyCategory, ChannelPrefs>,
  fallbackOn: boolean,
  mutedTracks: string[],
): string {
  const cats = categories.map((cat) => {
    const c = matrix[cat];
    return `${cat}:${Number(Boolean(c?.inApp))}${Number(Boolean(c?.discord))}${Number(Boolean(c?.email))}`;
  });
  return `${cats.join("|")};fb=${Number(fallbackOn)};mt=${[...mutedTracks].sort().join(",")}`;
}

export function NotificationPrefsForm({
  prefs,
  categories,
  enrolledTracks,
  hasDiscord,
  emailReady,
  discordInviteUrl,
  source = "me",
}: {
  prefs: NotifyPrefs;
  categories: NotifyCategory[];
  enrolledTracks: { slug: string; name: string }[];
  hasDiscord: boolean;
  emailReady: boolean;
  discordInviteUrl?: string | null;
  source?: string;
}) {
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [matrix, setMatrix] = useState<Record<NotifyCategory, ChannelPrefs>>(() => buildInitialMatrix(prefs, categories));
  const [fallbackOn, setFallbackOn] = useState<boolean>(prefs.discordFallbackToEmail ?? true);
  const [mutedTracks, setMutedTracks] = useState<string[]>(() => prefs.mutedTracks ?? []);
  const [savedSnap, setSavedSnap] = useState<string>(() =>
    serializePrefs(categories, buildInitialMatrix(prefs, categories), prefs.discordFallbackToEmail ?? true, prefs.mutedTracks ?? []),
  );
  const [state, action, pending] = useActionState<FormState, FormData>(async (prev, form) => {
    const snap = String(form.get("_snap") ?? "");
    const res = await saveNotificationPrefs(prev, form);
    if (res?.ok) setSavedSnap(snap);
    return res;
  }, undefined);
  const currentSnap = serializePrefs(categories, matrix, fallbackOn, mutedTracks);
  const isDirty = currentSnap !== savedSnap;

  const isTopicOn = (cat: NotifyCategory) => {
    const c = matrix[cat];
    return Boolean(c?.inApp || c?.discord || c?.email);
  };

  const isChannelOn = (ch: ChannelKey) => categories.some((cat) => matrix[cat]?.[ch]);

  const toggleChannel = (ch: ChannelKey) => {
    const next = !isChannelOn(ch);
    if (ch === "email") setFallbackOn(next);
    setMatrix((prev) => {
      const copy = { ...prev };
      const anyTopicOn = categories.some((cat) => prev[cat].inApp || prev[cat].discord || prev[cat].email);
      for (const cat of categories) {
        const cur = prev[cat];
        if (!next) {
          copy[cat] = { ...cur, [ch]: false };
        } else if (cur.inApp || cur.discord || cur.email) {
          copy[cat] = { ...cur, [ch]: true };
        } else if (!anyTopicOn && NOTIFICATION_CATEGORIES[cat].defaults[ch]) {
          copy[cat] = { ...cur, [ch]: true };
        }
      }
      if (next && !anyTopicOn && !categories.some((cat) => copy[cat][ch])) {
        for (const cat of categories) copy[cat] = { ...copy[cat], [ch]: true };
      }
      return copy;
    });
  };

  const toggleTopic = (cat: NotifyCategory) => {
    const on = isTopicOn(cat);
    const activeInApp = isChannelOn("inApp");
    const activeDiscord = isChannelOn("discord");
    const activeEmail = isChannelOn("email");
    const anyChannel = activeInApp || activeDiscord || activeEmail;
    setMatrix((prev) => ({
      ...prev,
      [cat]: on
        ? { inApp: false, discord: false, email: false }
        : anyChannel
          ? { inApp: activeInApp, discord: activeDiscord, email: activeEmail }
          : { inApp: true, discord: false, email: false },
    }));
  };

  const setCell = (cat: NotifyCategory, ch: ChannelKey, checked: boolean) => {
    setMatrix((prev) => ({ ...prev, [cat]: { ...prev[cat], [ch]: checked } }));
  };

  const toggleMutedTrack = (slug: string) => {
    setMutedTracks((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));
  };

  const applyPreset = (preset: "recommended" | "all" | "quiet") => {
    const next = {} as Record<NotifyCategory, ChannelPrefs>;
    for (const cat of categories) {
      if (preset === "recommended") {
        next[cat] = { ...NOTIFICATION_CATEGORIES[cat].defaults };
      } else if (preset === "all") {
        next[cat] = { inApp: true, discord: true, email: emailReady };
      } else {
        next[cat] = { inApp: isTopicOn(cat) || NOTIFICATION_CATEGORIES[cat].defaults.inApp, discord: false, email: false };
      }
    }
    setMatrix(next);
    if (preset === "recommended" || preset === "all") setFallbackOn(true);
    if (preset === "quiet") setFallbackOn(false);
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData();
    for (const cat of categories) {
      const c = matrix[cat];
      if (c?.inApp) form.set(`cat:${cat}:inApp`, "on");
      if (c?.discord) form.set(`cat:${cat}:discord`, "on");
      if (c?.email) form.set(`cat:${cat}:email`, "on");
    }
    if (fallbackOn) form.set("discordFallbackToEmail", "on");
    for (const slug of mutedTracks) form.append("mutedTrack", slug);
    form.set("_snap", currentSnap);
    form.set("source", source);
    startTransition(() => action(form));
  };

  const memberCats = categories.filter((c) => NOTIFICATION_CATEGORIES[c].group === "member");
  const roleCats = categories.filter((c) => NOTIFICATION_CATEGORIES[c].group !== "member");

  const channels: { key: ChannelKey; label: string; desc: string; note?: string }[] = [
    { key: "inApp", label: "In-App Inbox", desc: "Bell icon & homepage updates" },
    {
      key: "discord",
      label: "Discord DM",
      desc: "Primary alert channel via PXL Bot",
      note: !hasDiscord ? "Not linked yet (connect in Accounts tab)" : undefined,
    },
    {
      key: "email",
      label: "Email (Backup)",
      desc: "Only sent if Discord isn't linked or a DM fails",
      note: !emailReady ? "Paused by admins" : undefined,
    },
  ];

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {/* Mode switcher + 1-click presets */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink/15 pb-3">
        <div className="inline-flex border-2 border-line bg-beige p-0.5">
          <button
            type="button"
            onClick={() => setMode("simple")}
            className={`px-3 py-1 font-pixel text-[8px] uppercase transition-colors ${
              mode === "simple" ? "bg-acm text-white" : "text-ink/75 hover:text-ink"
            }`}
          >
            SIMPLE
          </button>
          <button
            type="button"
            onClick={() => setMode("advanced")}
            className={`px-3 py-1 font-pixel text-[8px] uppercase transition-colors ${
              mode === "advanced" ? "bg-acm text-white" : "text-ink/75 hover:text-ink"
            }`}
          >
            ADVANCED
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-pixel text-[8px] text-ink/60">PRESETS:</span>
          <button type="button" onClick={() => applyPreset("recommended")} className="chip text-xs">
            Recommended
          </button>
          <button type="button" onClick={() => applyPreset("all")} className="chip text-xs">
            All On
          </button>
          <button type="button" onClick={() => applyPreset("quiet")} className="chip text-xs">
            Quiet (In-App)
          </button>
        </div>
      </div>

      {mode === "simple" ? (
        <div className="space-y-5">
          {/* Step 1: Channels */}
          <div className="space-y-2">
            <p className="font-pixel text-[9px] uppercase text-acm-dark">1. WHERE SHOULD WE REACH YOU?</p>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {channels.map((ch) => {
                const on = isChannelOn(ch.key);
                return (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => toggleChannel(ch.key)}
                    aria-pressed={on}
                    className={`flex flex-col items-start gap-1 border-2 p-3 text-left transition-colors ${
                      on ? "border-acm bg-acm/10" : "border-ink/20 bg-surface opacity-75 hover:opacity-100"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{ch.label}</span>
                      <span
                        className={`border px-1.5 py-0.5 font-pixel text-[7px] ${
                          on ? "border-acm bg-acm text-white" : "border-ink/30 bg-beige text-ink/70"
                        }`}
                      >
                        {on ? "ON" : "OFF"}
                      </span>
                    </div>
                    <span className="text-xs text-ink/70">{ch.desc}</span>
                    {ch.note && <span className="text-[11px] font-medium text-acm-dark">{ch.note}</span>}
                  </button>
                );
              })}
            </div>
            {!hasDiscord && discordInviteUrl && (
              <p className="border-2 border-ink/15 bg-beige/60 px-3 py-2 text-xs text-ink/80">
                Not on Discord yet?{" "}
                <a
                  href={discordInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-acm-dark underline"
                >
                  Join the PSUT ACM Discord server ↗
                </a>{" "}
                and connect Discord under the <strong>Accounts</strong> tab to get instant DMs instead of backup emails.
              </p>
            )}
          </div>

          {/* Step 2: Topics */}
          <div className="space-y-2">
            <p className="font-pixel text-[9px] uppercase text-acm-dark">2. WHAT DO YOU WANT UPDATES ABOUT?</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {memberCats.map((cat) => {
                const meta = NOTIFICATION_CATEGORIES[cat];
                const on = isTopicOn(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleTopic(cat)}
                    aria-pressed={on}
                    className={`flex items-start justify-between gap-3 border-2 p-3 text-left transition-colors ${
                      on ? "border-line bg-surface" : "border-ink/15 bg-beige/40 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{meta.label}</span>
                      <span className="block text-xs text-ink/70">{meta.hint}</span>
                    </span>
                    <span
                      className={`mt-0.5 shrink-0 border px-1.5 py-0.5 font-pixel text-[7px] ${
                        on ? "border-acm bg-acm text-white" : "border-ink/30 bg-beige text-ink/70"
                      }`}
                    >
                      {on ? "ON" : "OFF"}
                    </span>
                  </button>
                );
              })}
            </div>

            {roleCats.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="font-pixel text-[8px] uppercase text-ink/65">YOUR ROLE ALERTS</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {roleCats.map((cat) => {
                    const meta = NOTIFICATION_CATEGORIES[cat];
                    const on = isTopicOn(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleTopic(cat)}
                        aria-pressed={on}
                        className={`flex items-start justify-between gap-3 border-2 p-3 text-left transition-colors ${
                          on ? "border-line bg-surface" : "border-ink/15 bg-beige/40 opacity-70 hover:opacity-100"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                            {meta.label}
                            <span className="border border-line bg-beige px-1 font-pixel text-[7px] uppercase">
                              {meta.group}
                            </span>
                          </span>
                          <span className="block text-xs text-ink/70">{meta.hint}</span>
                        </span>
                        <span
                          className={`mt-0.5 shrink-0 border px-1.5 py-0.5 font-pixel text-[7px] ${
                            on ? "border-acm bg-acm text-white" : "border-ink/30 bg-beige text-ink/70"
                          }`}
                        >
                          {on ? "ON" : "OFF"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <p className="text-xs text-ink/70">
            Want different channels for each topic (e.g. Discord for Duels, Email for Coaching)?{" "}
            <button type="button" onClick={() => setMode("advanced")} className="font-semibold text-acm-dark underline">
              Switch to Advanced ▸
            </button>
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="border-2 border-ink/15 bg-beige/60 px-3 py-2 text-xs text-ink/80">
            <strong>Discord-first delivery:</strong> When Discord DM is on and works, no duplicate email is sent. Email is only used as a backup if Discord isn&apos;t linked, turned off for that topic, or a DM can&apos;t reach you.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-left text-sm">
              <thead className="bg-beige font-pixel text-[8px]">
                <tr>
                  <th className="p-2">EVENT</th>
                  <th className="p-2 text-center">IN-APP</th>
                  <th className="p-2 text-center">DISCORD DM</th>
                  <th className="p-2 text-center">EMAIL (BACKUP)</th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-ink/10 bg-surface">
                {categories.map((cat) => {
                  const meta = NOTIFICATION_CATEGORIES[cat];
                  const cur = matrix[cat];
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
                          checked={cur.inApp}
                          onChange={(e) => setCell(cat, "inApp", e.target.checked)}
                          aria-label={`${meta.label} in-app`}
                          className="h-4 w-4 accent-acm"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={cur.discord}
                          onChange={(e) => setCell(cat, "discord", e.target.checked)}
                          aria-label={`${meta.label} Discord DM`}
                          className="h-4 w-4 accent-acm"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="checkbox"
                          checked={cur.email}
                          onChange={(e) => setCell(cat, "email", e.target.checked)}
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
            <input
              type="checkbox"
              checked={fallbackOn}
              onChange={(e) => setFallbackOn(e.target.checked)}
              className="mt-0.5 h-5 w-5 accent-acm"
            />
            <span>
              <strong>Fall back to email if Discord DM can&apos;t reach me.</strong>
              <span className="block text-xs text-ink/70">
                If Discord isn&apos;t linked or your DMs are closed, we&apos;ll email you instead for Discord-enabled alerts.
              </span>
            </span>
          </label>
        </div>
      )}

      {enrolledTracks.length > 0 && (
        <fieldset className="space-y-2 border-2 border-ink/15 bg-surface p-3">
          <legend className="px-1 font-pixel text-[8px] uppercase text-ink/75">MUTE SPECIFIC TRACKS</legend>
          <p className="text-xs text-ink/70">Checked tracks won&apos;t send you training notifications or reminders.</p>
          <div className="flex flex-wrap gap-4">
            {enrolledTracks.map((t) => (
              <label key={t.slug} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={mutedTracks.includes(t.slug)}
                  onChange={() => toggleMutedTrack(t.slug)}
                  className="h-4 w-4 accent-acm"
                />
                {t.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {isDirty && (
        <p className="border-2 border-amber bg-amber/15 px-3 py-2 text-xs font-semibold text-title">
          ● You have unsaved changes — click <strong>SAVE NOTIFICATIONS</strong> below to apply them.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>SAVE NOTIFICATIONS</SubmitButton>
        {!hasDiscord && mode === "advanced" && (
          <span className="text-xs text-ink/70">Discord not linked yet (connect in Accounts tab).</span>
        )}
        {!emailReady && mode === "advanced" && (
          <span className="text-xs text-ink/70">Email delivery is currently turned off by the club admins.</span>
        )}
      </div>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

