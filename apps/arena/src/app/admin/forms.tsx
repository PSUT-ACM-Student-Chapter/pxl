"use client";

import { useActionState, useEffect, useState } from "react";
import { ConfirmModal } from "@/components/ConfirmButton";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { showUndoToast } from "@/components/UndoToast";
import {
  type ContestFilterConfig,
  DEFAULT_CONTEST_FILTER,
  MAX_DURATION_HOURS_MAX,
  MAX_DURATION_HOURS_MIN,
} from "@/lib/contest-filter";
import {
  DEFAULT_HOME_LAYOUT,
  HOME_BLOCK_META,
  type HomeBlockId,
  type HomeLayoutConfig,
  moveHomeBlock,
  sameHomeLayout,
  shiftHomeBlock,
  toggleHomeBlock,
} from "@/lib/home-blocks";
import {
  DEFAULT_SETUP_ORDER,
  moveSetupBlock,
  sameSetupOrder,
  SETUP_BLOCK_META,
  type SetupBlockId,
  shiftSetupBlock,
} from "@/lib/setup-blocks";
import {
  addHeadOfTraining,
  startNewSemester,
  addToAllowlist,
  assignTle,
  assignTrainers,
  autoMatchTleNow,
  type AdminState,
  awardClubBadge,
  createAllowlistInvite,
  createClubBadge,
  createKind,
  deleteKind,
  importTle,
  deleteMember,
  openFeedbackIssue,
  prepareIdeRunner,
  publishDiscordGuide,
  publishDiscordWelcome,
  registerDiscordCommands,
  rerollDaily,
  saveContestFilterAction,
  saveHomeLayout,
  syncDiscordArenaRole,
  saveSetupOrder,
  saveTrackSettings,
  saveDiscordEvents,
  sendDiscordTest,
  setAnnouncement,
  setDiscordGuild,
  setProdDeployPaused,
  setupDiscordChannels,
  setSeasonStart,
  syncNow,
  updateAllowlist,
  updateKind,
} from "./actions";

// The admin panel's forms that report back (success or what went wrong).

type Kind = { slug: string; label: string };

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label className="label block" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="mt-1">{children}</div>
      {hint && <p className="mt-1 text-xs text-ink/70">{hint}</p>}
    </div>
  );
}

/** A submit button that asks first (bans, deletes, unlinks…). Works inside any server-action <form>. */
import { ConfirmButton } from "@/components/ConfirmButton";
export { ConfirmButton };

function KindSelect({ id, kinds, defaultValue }: { id: string; kinds: Kind[]; defaultValue?: string }) {
  return (
    <select id={id} name="kind" className="field" defaultValue={defaultValue ?? kinds.find((k) => k.slug !== "student")?.slug}>
      {kinds.map((k) => (
        <option key={k.slug} value={k.slug}>
          {k.label}
        </option>
      ))}
    </select>
  );
}

/** Create a shareable invite link that allowlists non-PSUT visitors upon Google sign-in. */
export function InviteLinkForm({ kinds }: { kinds: Kind[] }) {
  const [state, action] = useActionState<AdminState, FormData>(createAllowlistInvite, {});
  return (
    <form action={action} className="space-y-3">
      <FormResult state={state} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Invite label" htmlFor="inv-label" hint="Shown on the invite page & in admin logs">
          <input id="inv-label" name="label" required maxLength={80} className="field" placeholder="ACPC 2026 Guests" />
        </Field>
        <Field label="Member type" htmlFor="inv-kind">
          <KindSelect id="inv-kind" kinds={kinds} />
        </Field>
        <Field label="Max uses (optional)" htmlFor="inv-max" hint="Blank = unlimited">
          <input id="inv-max" name="maxUses" type="number" min={1} max={10000} className="field" placeholder="e.g. 25" />
        </Field>
        <Field label="Link expires (optional)" htmlFor="inv-expires" hint="When the link stops working">
          <input id="inv-expires" name="expires" type="date" className="field" />
        </Field>
        <Field label="Member access until (optional)" htmlFor="inv-access-expires" hint="Blank = permanent access">
          <input id="inv-access-expires" name="accessExpires" type="date" className="field" />
        </Field>
        <Field label="Note (optional)" htmlFor="inv-note" hint="Shown to invited visitors & copied to allowlist">
          <input id="inv-note" name="note" maxLength={200} className="field" placeholder="Visiting coaches from JU" />
        </Field>
      </div>
      <SubmitButton pendingText="CREATING…">+ CREATE INVITE LINK</SubmitButton>
    </form>
  );
}

export function AllowForm({ kinds }: { kinds: Kind[] }) {
  const [state, action] = useActionState<AdminState, FormData>(addToAllowlist, undefined);
  return (
    <form action={action} className="space-y-3">
      <Field label="Emails" htmlFor="allow-emails" hint="One or many: separate with spaces, commas or new lines (up to 200).">
        <textarea id="allow-emails" name="emails" required rows={3} placeholder={"graduate@gmail.com\nvisiting.trainer@uni.edu"} className="field font-mono text-sm" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Type" htmlFor="allow-kind" hint="Add more under MEMBER TYPES.">
          <KindSelect id="allow-kind" kinds={kinds} />
        </Field>
        <Field label="Access ends" htmlFor="allow-expires" hint="Optional. Empty = no end.">
          <input id="allow-expires" name="expires" type="date" className="field" />
        </Field>
        <Field label="Note" htmlFor="allow-note" hint="Optional, only admins see it.">
          <input id="allow-note" name="note" maxLength={200} placeholder="e.g. JUST ICPC team" className="field" />
        </Field>
      </div>
      <SubmitButton>+ ALLOW</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function AllowEditForm({ entry, kinds }: { entry: { email: string; kind: string; note: string | null; expires: string }; kinds: Kind[] }) {
  const [state, action] = useActionState<AdminState, FormData>(updateAllowlist, undefined);
  const id = entry.email.replace(/[^a-z0-9]/gi, "-");
  return (
    <form action={action} className="mt-2 grid gap-3 border-2 border-ink/20 bg-surface p-3 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end">
      <input type="hidden" name="email" value={entry.email} />
      <Field label="Type" htmlFor={`k-${id}`}>
        <KindSelect id={`k-${id}`} kinds={kinds} defaultValue={entry.kind} />
      </Field>
      <Field label="Access ends" htmlFor={`e-${id}`}>
        <input id={`e-${id}`} name="expires" type="date" defaultValue={entry.expires} className="field" />
      </Field>
      <Field label="Note" htmlFor={`n-${id}`}>
        <input id={`n-${id}`} name="note" defaultValue={entry.note ?? ""} maxLength={200} className="field" />
      </Field>
      <SubmitButton>SAVE</SubmitButton>
      <div className="sm:col-span-4">
        <FormResult state={state} />
      </div>
    </form>
  );
}

export function KindForm() {
  const [state, action] = useActionState<AdminState, FormData>(createKind, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
        <Field label="Name" htmlFor="kind-label">
          <input id="kind-label" name="label" required maxLength={30} placeholder="Guest" className="field" />
        </Field>
        <Field label="What it means" htmlFor="kind-desc" hint="Optional, shown to admins.">
          <input id="kind-desc" name="description" maxLength={140} placeholder="Students from other universities joining our trainings" className="field" />
        </Field>
      </div>
      <SubmitButton>+ CREATE TYPE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function KindEditForm({ kind }: { kind: { slug: string; label: string; description: string | null; builtIn: boolean } }) {
  const [state, action] = useActionState<AdminState, FormData>(updateKind, undefined);
  const [delState, del] = useActionState<AdminState, FormData>(deleteKind, undefined);
  return (
    <div className="space-y-2">
      <form action={action} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
        <input type="hidden" name="slug" value={kind.slug} />
        <Field label="Name" htmlFor={`kl-${kind.slug}`}>
          <input id={`kl-${kind.slug}`} name="label" required maxLength={30} defaultValue={kind.label} className="field" />
        </Field>
        <Field label="What it means" htmlFor={`kd-${kind.slug}`}>
          <input id={`kd-${kind.slug}`} name="description" maxLength={140} defaultValue={kind.description ?? ""} className="field" />
        </Field>
        <SubmitButton>SAVE</SubmitButton>
      </form>
      {!kind.builtIn && (
        <form action={del}>
          <input type="hidden" name="slug" value={kind.slug} />
          <ConfirmButton message={`Delete the "${kind.label}" type?`}>DELETE TYPE</ConfirmButton>
        </form>
      )}
      <FormResult state={state} />
      <FormResult state={delState} />
    </div>
  );
}

export function DeleteMemberForm({ id, email }: { id: string; email: string }) {
  const [state, action] = useActionState<AdminState, FormData>(deleteMember, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <p className="text-xs text-ink/80">
        Deletes the account, solves, quests, badges and duels for good. Use it for data-deletion requests. To keep someone out, ban instead.
      </p>
      <label className="label block" htmlFor={`del-${id}`}>
        Type {email} to confirm
      </label>
      <div className="flex flex-wrap gap-2">
        <input id={`del-${id}`} name="confirm" autoComplete="off" className="field max-w-xs" />
        <button className="chip chip-danger">DELETE FOREVER</button>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function SeasonForm({ current }: { current: string }) {
  const [state, action] = useActionState<AdminState, FormData>(setSeasonStart, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <Field label="Season starts" htmlFor="season-date">
        <input id="season-date" name="date" type="date" defaultValue={current} className="field" />
      </Field>
      <SubmitButton>SAVE</SubmitButton>
      <div className="w-full">
        <FormResult state={state} />
      </div>
    </form>
  );
}

export function SyncForm() {
  const [state, action] = useActionState<AdminState, FormData>(syncNow, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="SYNCING (UP TO A MINUTE)…">↻ SYNC WITH CODEFORCES NOW</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function AnnouncementForm({ current }: { current: { text: string; tone: string; until: string; link: string } | null }) {
  const [state, action] = useActionState<AdminState, FormData>(setAnnouncement, undefined);
  const [confirmRemove, setConfirmRemove] = useState(false);

  return (
    <form action={action} className="space-y-3">
      <Field label="Message" htmlFor="ann-text" hint="Up to 280 characters. Shown at the top of every page.">
        <textarea id="ann-text" name="text" rows={2} maxLength={280} defaultValue={current?.text} placeholder="Marathon 2027 registration is open!" className="field" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Style" htmlFor="ann-tone">
          <select id="ann-tone" name="tone" defaultValue={current?.tone ?? "info"} className="field">
            <option value="info">Info (blue)</option>
            <option value="celebrate">Celebrate (green)</option>
            <option value="warning">Warning (amber)</option>
          </select>
        </Field>
        <Field label="Link" htmlFor="ann-link" hint="Optional https:// link.">
          <input id="ann-link" name="link" type="url" defaultValue={current?.link} placeholder="https://forms.gle/…" className="field" />
        </Field>
        <Field label="Show until" htmlFor="ann-until" hint="Optional. Empty = until removed.">
          <input id="ann-until" name="until" type="date" defaultValue={current?.until} className="field" />
        </Field>
      </div>
      <fieldset className="space-y-1.5">
        <legend className="sr-only">Discord</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="discord" value="1" className="h-5 w-5 accent-[var(--color-acm)]" />
          Also post in #arena-announcements on Discord
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="ping" value="1" defaultChecked className="h-5 w-5 accent-[var(--color-acm)]" />
          …and ping @Arena
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <SubmitButton>{current ? "UPDATE" : "▶ PUBLISH"}</SubmitButton>
        {current && (
          <button type="button" onClick={() => setConfirmRemove(true)} className="btn btn-ghost">
            REMOVE
          </button>
        )}
      </div>
      <ConfirmModal
        open={confirmRemove}
        title="REMOVE ANNOUNCEMENT"
        message="Remove the current site-wide announcement banner from the top of every page?"
        confirmLabel="REMOVE BANNER"
        onCancel={() => setConfirmRemove(false)}
        onConfirm={async () => {
          setConfirmRemove(false);
          const prev = current;
          const fd = new FormData();
          fd.set("clear", "1");
          const res = await setAnnouncement(undefined, fd);
          if (res?.error) return;
          if (prev) {
            showUndoToast({
              message: "Announcement banner removed.",
              onUndo: async () => {
                const restore = new FormData();
                restore.set("text", prev.text);
                restore.set("tone", prev.tone);
                restore.set("link", prev.link);
                restore.set("until", prev.until);
                const undoRes = await setAnnouncement(undefined, restore);
                if (undoRes?.error) throw new Error(undoRes.error);
              },
            });
          }
        }}
      />
      <FormResult state={state} />
    </form>
  );
}

export function RerollForm({ tier, problem }: { tier: number; problem: string }) {
  const [state, action] = useActionState<AdminState, FormData>(rerollDaily, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="tier" value={tier} />
      <ConfirmButton message={`Replace today's ${tier} problem (${problem})? Solves so far on it are removed.`} className="chip">
        ↻ REPLACE
      </ConfirmButton>
      <FormResult state={state} />
    </form>
  );
}

export function ClubBadgeForm() {
  const [state, action] = useActionState<AdminState, FormData>(createClubBadge, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
        <Field label="Name" htmlFor="badge-name" hint="Same name again = update its icon and description.">
          <input id="badge-name" name="name" required maxLength={40} placeholder="MARATHON 2K27 FINALIST" className="field" />
        </Field>
        <Field label="Icon" htmlFor="badge-icon">
          <input id="badge-icon" name="icon" required maxLength={2} placeholder="M" className="field text-center" />
        </Field>
      </div>
      <Field label="Description" htmlFor="badge-desc">
        <input id="badge-desc" name="description" required maxLength={140} placeholder="Reached the final of PSUT ACM Marathon 2027" className="field" />
      </Field>
      <SubmitButton>+ SAVE BADGE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function AwardForm({ badges }: { badges: { slug: string; name: string }[] }) {
  const [state, action] = useActionState<AdminState, FormData>(awardClubBadge, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
        <Field label="Badge" htmlFor="award-badge">
          <select id="award-badge" name="slug" className="field">
            {badges.map((b) => (
              <option key={b.slug} value={b.slug}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Codeforces handles" htmlFor="award-handles" hint="Separate with spaces or commas.">
          <input id="award-handles" name="handles" required placeholder="tourist, Barakat." className="field" />
        </Field>
      </div>
      <SubmitButton>★ AWARD</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function DiscordGuildForm({ guilds, current }: { guilds: { id: string; name: string }[]; current: string | null }) {
  const [state, action] = useActionState<AdminState, FormData>(setDiscordGuild, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <Field label="Server" htmlFor="discord-guild">
        <select id="discord-guild" name="guild" defaultValue={current ?? guilds[0]?.id} className="field w-auto">
          {guilds.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </Field>
      <SubmitButton>USE THIS SERVER</SubmitButton>
      <div className="w-full">
        <FormResult state={state} />
      </div>
    </form>
  );
}

export function DiscordSetupForm({ ready }: { ready: boolean }) {
  const [state, action] = useActionState<AdminState, FormData>(setupDiscordChannels, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="SETTING UP…">{ready ? "↻ REPAIR CHANNELS & PERMISSIONS" : "▶ CREATE THE CHANNELS"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function DiscordEventsForm({
  events,
  labels,
  pings,
  pingLabels,
}: {
  events: Record<string, boolean>;
  labels: Record<string, string>;
  pings: Record<string, boolean>;
  pingLabels: Record<string, string>;
}) {
  const [state, action] = useActionState<AdminState, FormData>(saveDiscordEvents, undefined);
  return (
    <form action={action} className="space-y-3">
      <fieldset className="space-y-2">
        <legend className="sr-only">Events posted in #arena</legend>
        {Object.entries(labels).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={key} defaultChecked={events[key]} className="h-5 w-5 accent-[var(--color-acm)]" />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="label mb-1">Ping @Arena for</legend>
        {Object.entries(pingLabels).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`ping-${key}`} defaultChecked={pings[key]} className="h-5 w-5 accent-[var(--color-acm)]" />
            {label}
          </label>
        ))}
        <p className="text-xs text-ink/70">First bloods, duels and Mini Divs never ping. Nothing ever pings @everyone.</p>
      </fieldset>
      <SubmitButton>SAVE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function DiscordArenaRoleSyncForm() {
  const [state, action] = useActionState<AdminState, FormData>(syncDiscordArenaRole, undefined);
  return (
    <form action={action} className="space-y-2">
      <SubmitButton className="btn btn-ghost" pendingText="SYNCING…">
        🔔 SYNC @ARENA ROLE
      </SubmitButton>
      <p className="text-xs text-ink/70">
        Grants @Arena to everyone with a linked Discord account (new links get it automatically). Note: re-running also re-grants @Arena to members who turned
        pings off with /pings.
      </p>
      <FormResult state={state} />
    </form>
  );
}

export function DiscordTestForm() {
  const [state, action] = useActionState<AdminState, FormData>(sendDiscordTest, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <button name="where" value="arena" className="btn btn-ghost">
          SEND A TEST TO #ARENA
        </button>
        <button name="where" value="announce" className="btn btn-ghost">
          SEND A TEST TO #ARENA-ANNOUNCEMENTS
        </button>
        <button name="where" value="contests" className="btn btn-ghost">
          SEND A TEST TO #CONTEST-ANNOUNCEMENTS
        </button>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function DiscordCommandsForm() {
  const [state, action] = useActionState<AdminState, FormData>(registerDiscordCommands, undefined);
  const [guideState, postGuide] = useActionState<AdminState, FormData>(publishDiscordGuide, undefined);
  const [welcomeState, postWelcome] = useActionState<AdminState, FormData>(publishDiscordWelcome, undefined);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <form action={action}>
          <SubmitButton pendingText="REGISTERING…">▶ REGISTER SLASH COMMANDS</SubmitButton>
        </form>
        <form action={postGuide}>
          <SubmitButton className="btn btn-ghost" pendingText="POSTING…">
            📖 PUBLISH THE COMMANDS GUIDE
          </SubmitButton>
        </form>
        <form action={postWelcome}>
          <SubmitButton className="btn btn-ghost" pendingText="POSTING…">
            🔔 POST THE WELCOME + PINGS BUTTON
          </SubmitButton>
        </form>
      </div>
      <FormResult state={state} />
      <FormResult state={guideState} />
      <FormResult state={welcomeState} />
    </div>
  );
}

export function GithubIssueForm({ id }: { id: string }) {
  const [state, action] = useActionState<AdminState, FormData>(openFeedbackIssue, undefined);
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="chip" pendingText="OPENING…">OPEN AS GITHUB ISSUE ↗</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function PrepareRunnerForm({ ready }: { ready: boolean }) {
  const [state, action] = useActionState<AdminState, FormData>(prepareIdeRunner, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="INSTALLING COMPILERS (1–2 MIN)…">{ready ? "↻ REINSTALL / REPAIR THE RUNNER" : "▶ PREPARE THE IDE RUNNER"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Make members trainers of one track. */
export function TrainerForm({ track }: { track: string }) {
  const [state, action] = useActionState<AdminState, FormData>(assignTrainers, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="track" value={track} />
      <Field label="Add trainers (Codeforces handles)" htmlFor={`trainers-${track}`} hint="They get a trainer panel for this track: lectures, resources and their students.">
        <div className="flex flex-wrap gap-2">
          <input id={`trainers-${track}`} name="handles" required placeholder="handle1, handle2" className="field min-w-0 flex-1" />
          <SubmitButton>+ ADD</SubmitButton>
        </div>
      </Field>
      <FormResult state={state} />
    </form>
  );
}

/** A track's description and Discord channel. */
export function TrackSettingsForm({ track, description, channel, channels }: { track: string; description: string; channel: string | null; channels: { id: string; name: string }[] | null }) {
  const [state, action] = useActionState<AdminState, FormData>(saveTrackSettings, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="track" value={track} />
      <Field label="Description" htmlFor={`desc-${track}`}>
        <input id={`desc-${track}`} name="description" maxLength={300} defaultValue={description} className="field" />
      </Field>
      <Field label="Discord channel for new lectures" htmlFor={`channel-${track}`} hint={channels ? "PXL needs permission to send messages there." : "Connect the Discord bot (DISCORD section) to pick a channel."}>
        <select id={`channel-${track}`} name="channel" defaultValue={channel ?? ""} className="field" disabled={!channels}>
          <option value="">Don&apos;t post</option>
          {channels?.map((c) => (
            <option key={c.id} value={c.id}>#{c.name}</option>
          ))}
          {channel && channels && !channels.some((c) => c.id === channel) && <option value={channel}>(a channel PXL can&apos;t see anymore)</option>}
        </select>
      </Field>
      <SubmitButton>✓ SAVE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Make someone head of training (every track). */
export function HeadOfTrainingForm() {
  const [state, action] = useActionState<AdminState, FormData>(addHeadOfTraining, undefined);
  return (
    <form action={action} className="space-y-2">
      <Field label="Add a head of training (Codeforces handle)" htmlFor="head-handles" hint="For this semester. They can do everything a trainer can on all three tracks (posts and students), and post the site-wide announcement.">
        <div className="flex flex-wrap gap-2">
          <input id="head-handles" name="handles" required placeholder="handle" className="field min-w-0 flex-1" />
          <SubmitButton>+ ADD</SubmitButton>
        </div>
      </Field>
      <FormResult state={state} />
    </form>
  );
}

/** Start the next semester (the current one goes to the archive). */
export function NewSemesterForm({ suggested, current }: { suggested: string; current: string }) {
  const [state, action] = useActionState<AdminState, FormData>(startNewSemester, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New semester" htmlFor="sem-name" hint="Like Spring 2027 or Summer 2027.">
          <input id="sem-name" name="name" required maxLength={40} defaultValue={suggested} className="field" />
        </Field>
        <Field label="Starts on" htmlFor="sem-starts" hint="The season on the scoreboards restarts from this day.">
          <input id="sem-starts" name="starts" type="date" required className="field" />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="copyTrainers" defaultChecked className="h-5 w-5 accent-[var(--color-acm)]" /> Keep the same trainers on each track
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="copyHeads" defaultChecked className="h-5 w-5 accent-[var(--color-acm)]" /> Keep the same head of training
      </label>
      <p className="text-xs text-ink/70">
        Students start empty: trainers add the new semester&apos;s students. {current}&apos;s lectures, resources, trainers and students stay in the archive on /training, read-only.
      </p>
      <Field label="Type the new semester's name to confirm" htmlFor="sem-confirm">
        <input id="sem-confirm" name="confirm" required autoComplete="off" className="field" />
      </Field>
      <SubmitButton>▶ START THE NEW SEMESTER</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Drag, shift, or hide/show the home-page blocks to set the global default layout. */
export function HomeLayoutForm({ current }: { current: HomeLayoutConfig }) {
  const [layout, setLayout] = useState<HomeLayoutConfig>(current);
  const [dragging, setDragging] = useState<HomeBlockId | null>(null);
  const [over, setOver] = useState<HomeBlockId | null>(null);
  const [state, action] = useActionState<AdminState, FormData>(saveHomeLayout, undefined);
  const hiddenSet = new Set(layout.hidden);
  const isBuiltIn = sameHomeLayout(layout, DEFAULT_HOME_LAYOUT);
  const hasChanges = !sameHomeLayout(layout, current);
  const visibleBlocks = layout.order.filter((id) => !hiddenSet.has(id));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="layout" value={JSON.stringify(layout)} />

      {/* Top status & actions bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-3 font-term text-lg">
          <span>
            <strong className="text-title">{visibleBlocks.length}</strong> visible
          </span>
          <span>
            <strong className={hiddenSet.size > 0 ? "text-signal" : "text-ink/70"}>{hiddenSet.size}</strong> hidden
          </span>
          {hasChanges && <span className="bg-amber px-1.5 py-0.5 font-pixel text-[7px]">UNSAVED CHANGES</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isBuiltIn && (
            <button
              type="button"
              onClick={() => setLayout({ order: [...DEFAULT_HOME_LAYOUT.order], hidden: [...DEFAULT_HOME_LAYOUT.hidden] })}
              className="chip"
            >
              ↺ RESET DEFAULT
            </button>
          )}
          <SubmitButton>SAVE GLOBAL LAYOUT</SubmitButton>
        </div>
      </div>
      <FormResult state={state} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        {/* Left: Drag-and-drop block list */}
        <ol className="space-y-2">
          {layout.order.map((id, idx) => {
            const meta = HOME_BLOCK_META[id];
            const isHidden = hiddenSet.has(id);
            const isDropTarget = dragging !== null && over === id && dragging !== id;
            return (
              <li
                key={id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", id);
                  setDragging(id);
                }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (over !== id) setOver(id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!dragging || dragging === id) return;
                  setLayout((prev) => ({ ...prev, order: moveHomeBlock(prev.order, dragging, id) }));
                  setDragging(null);
                  setOver(null);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                className={`flex cursor-grab items-center gap-2.5 border-2 border-line px-3 py-2 select-none active:cursor-grabbing ${
                  isHidden ? "bg-panel/60 opacity-60" : "bg-surface"
                } ${dragging === id ? "opacity-40" : ""} ${
                  isDropTarget ? "outline-3 outline-dashed outline-amber outline-offset-2" : ""
                }`}
              >
                <span className="font-sans text-sm text-ink/45" aria-hidden>
                  ⋮⋮
                </span>
                <span className={`grid h-6 w-6 shrink-0 place-items-center border-2 border-line font-pixel text-[8px] ${isHidden ? "bg-panel" : "bg-sky"}`}>
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`font-pixel text-[8px] text-title ${isHidden ? "line-through" : ""}`}>
                      {meta.label.toUpperCase()}
                    </span>
                    <span className="border border-line/40 px-1 font-mono text-[10px] text-ink/70">
                      {meta.span === "full" ? "full" : "half"}
                    </span>
                  </div>
                  <div className="truncate text-xs text-ink/70">{meta.hint}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, hidden: toggleHomeBlock(prev.hidden, id) }))}
                    aria-pressed={!isHidden}
                    className={`chip !px-2 !py-1 !text-xs ${isHidden ? "chip-danger" : ""}`}
                  >
                    {isHidden ? "HIDDEN" : "SHOW"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, order: shiftHomeBlock(prev.order, id, -1) }))}
                    disabled={idx === 0}
                    aria-label={`Move ${meta.label} up`}
                    className="chip !px-1.5 !py-1 !text-xs"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayout((prev) => ({ ...prev, order: shiftHomeBlock(prev.order, id, 1) }))}
                    disabled={idx === layout.order.length - 1}
                    aria-label={`Move ${meta.label} down`}
                    className="chip !px-1.5 !py-1 !text-xs"
                  >
                    ▼
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        {/* Right: Live Home Page Wireframe Preview */}
        <div className="border-[3px] border-line bg-panel p-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <div className="mb-2 flex items-center justify-between border-b-2 border-line pb-1.5">
            <span className="font-pixel text-[8px] text-title">LIVE HOME PREVIEW</span>
            <span className="font-term text-sm text-ink/70">{visibleBlocks.length} blocks</span>
          </div>
          {visibleBlocks.length === 0 ? (
            <p className="py-8 text-center font-term text-lg text-signal">&gt; all blocks are hidden!</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {visibleBlocks.map((id, i) => {
                const meta = HOME_BLOCK_META[id];
                return (
                  <div
                    key={id}
                    className={`border-2 border-line bg-surface p-2 ${meta.span === "full" ? "col-span-2" : "col-span-1"}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate font-pixel text-[7px] text-title">
                        {i + 1}. {meta.label.toUpperCase()}
                      </span>
                      <span className="shrink-0 font-mono text-[9px] text-ink/55">{meta.span === "full" ? "100%" : "50%"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </form>
  );
}

/** Drag or shift the /me setup sections to control their order for all members (admin-only). */
export function SetupOrderForm({ current }: { current: SetupBlockId[] }) {
  const [order, setOrder] = useState<SetupBlockId[]>(current);
  const [dragging, setDragging] = useState<SetupBlockId | null>(null);
  const [over, setOver] = useState<SetupBlockId | null>(null);
  const [state, action] = useActionState<AdminState, FormData>(saveSetupOrder, undefined);
  const isBuiltIn = sameSetupOrder(order, DEFAULT_SETUP_ORDER);
  const hasChanges = !sameSetupOrder(order, current);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="order" value={JSON.stringify(order)} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-3 font-term text-lg">
          <span>
            <strong className="text-title">{order.length}</strong> setup sections
          </span>
          {hasChanges && <span className="bg-amber px-1.5 py-0.5 font-pixel text-[7px]">UNSAVED CHANGES</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isBuiltIn && (
            <button
              type="button"
              onClick={() => setOrder([...DEFAULT_SETUP_ORDER])}
              className="chip"
            >
              ↺ RESET DEFAULT
            </button>
          )}
          <SubmitButton>SAVE SETUP ORDER</SubmitButton>
        </div>
      </div>
      <FormResult state={state} />

      <ol className="space-y-2">
        {order.map((id, idx) => {
          const meta = SETUP_BLOCK_META[id];
          const isDropTarget = dragging !== null && over === id && dragging !== id;
          return (
            <li
              key={id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", id);
                setDragging(id);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== id) setOver(id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!dragging || dragging === id) return;
                setOrder((prev) => moveSetupBlock(prev, dragging, id));
                setDragging(null);
                setOver(null);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              className={`flex cursor-grab items-center gap-2.5 border-2 border-line bg-surface px-3 py-2 select-none active:cursor-grabbing ${
                dragging === id ? "opacity-40" : ""
              } ${isDropTarget ? "outline-3 outline-dashed outline-amber outline-offset-2" : ""}`}
            >
              <span aria-hidden className="font-mono text-sm text-ink/55">
                ⋮⋮
              </span>
              <span className="w-5 font-pixel text-[8px] text-ink/65">{idx + 1}.</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{meta.label}</span>
                  <span className="border border-line/40 bg-panel px-1 font-pixel text-[7px] text-ink/75">{meta.title}</span>
                </div>
                <p className="text-xs text-ink/70">{meta.hint}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => setOrder((prev) => shiftSetupBlock(prev, id, -1))}
                  aria-label={`Move ${meta.label} up`}
                  className="chip disabled:opacity-35"
                >
                  ▲
                </button>
                <button
                  type="button"
                  disabled={idx === order.length - 1}
                  onClick={() => setOrder((prev) => shiftSetupBlock(prev, id, 1))}
                  aria-label={`Move ${meta.label} down`}
                  className="chip disabled:opacity-35"
                >
                  ▼
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </form>
  );
}


/** Paste the JSON exported from the old TLE bot's user.db. */
export function TleImportForm() {
  const [state, action] = useActionState<AdminState, FormData>(importTle, undefined);
  return (
    <form action={action} className="space-y-3">
      <Field label="Export JSON" htmlFor="tle-json" hint="Rows already claimed stay as they are, so uploading again is safe.">
        <textarea id="tle-json" name="json" required rows={5} className="field font-mono text-xs" placeholder='[{"discordId": "…", "handles": ["…"], "score": 0, "deltas": []}]' />
      </Field>
      <SubmitButton pendingText="IMPORTING…">⇪ IMPORT AND MATCH</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function TleMatchButton() {
  const [state, action] = useActionState<AdminState, FormData>(autoMatchTleNow, undefined);
  return (
    <form action={action} className="space-y-2">
      <SubmitButton>↻ MATCH AGAIN</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Give one unclaimed row to a member by their Codeforces handle. */
export function TleAssignForm({ discordId }: { discordId: string }) {
  const [state, action] = useActionState<AdminState, FormData>(assignTle, undefined);
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="discordId" value={discordId} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="handle" required maxLength={64} aria-label="Member's Codeforces handle" placeholder="their CF handle" className="field min-w-48 flex-1" />
        <SubmitButton>GIVE</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** Configure max duration and title patterns for hiding contests across Arena. */
export function ContestFilterForm({ current }: { current: ContestFilterConfig }) {
  const [maxHours, setMaxHours] = useState(current.maxDurationHours != null ? String(current.maxDurationHours) : "");
  const [patterns, setPatterns] = useState(current.ignorePatterns.join("\n"));
  const [state, action] = useActionState<AdminState, FormData>(saveContestFilterAction, undefined);

  const isDefault =
    maxHours.trim() === String(DEFAULT_CONTEST_FILTER.maxDurationHours) &&
    patterns.trim() === DEFAULT_CONTEST_FILTER.ignorePatterns.join("\n");

  return (
    <form action={action} className="space-y-4">
      <Field
        label="Max contest duration (hours)"
        htmlFor="cf-max-hours"
        hint={`Hide contests strictly longer than this (${MAX_DURATION_HOURS_MIN}–${MAX_DURATION_HOURS_MAX}h). Leave blank for no duration limit.`}
      >
        <input
          id="cf-max-hours"
          name="maxDurationHours"
          type="number"
          step="any"
          min={MAX_DURATION_HOURS_MIN}
          max={MAX_DURATION_HOURS_MAX}
          value={maxHours}
          onChange={(e) => setMaxHours(e.target.value)}
          placeholder="4"
          className="field max-w-xs"
        />
      </Field>
      <Field
        label="Ignored title patterns"
        htmlFor="cf-ignore-patterns"
        hint="One keyword or phrase per line (case-insensitive). Any Codeforces or AtCoder contest whose title contains a line is hidden."
      >
        <textarea
          id="cf-ignore-patterns"
          name="ignorePatterns"
          rows={6}
          value={patterns}
          onChange={(e) => setPatterns(e.target.value)}
          placeholder={"kotlin\nunrated\nmirror\ntesting\napril fools\npractice"}
          className="field font-mono text-sm"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton>SAVE FILTER</SubmitButton>
        {!isDefault && (
          <button
            type="button"
            onClick={() => {
              setMaxHours(String(DEFAULT_CONTEST_FILTER.maxDurationHours));
              setPatterns(DEFAULT_CONTEST_FILTER.ignorePatterns.join("\n"));
            }}
            className="chip"
          >
            ↺ RESET DEFAULTS
          </button>
        )}
      </div>
      <FormResult state={state} />
    </form>
  );
}

const ammanDateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Amman",
  dateStyle: "medium",
  timeStyle: "short",
});

/** Site-admin toggle to pause or resume daily scheduled Arena prod auto-deploys (contest freeze). */
export function ProdDeployPauseForm({
  paused,
  updatedAt,
  updatedBy,
  reason,
}: {
  paused: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  reason: string | null;
}) {
  const [confirming, setConfirming] = useState(false);
  const [draftReason, setDraftReason] = useState(reason ?? "");
  const [state, action, isPending] = useActionState(
    async (prev: AdminState, form: FormData) => {
      const res = await setProdDeployPaused(prev, form);
      setConfirming(false);
      if (res?.ok) setDraftReason("");
      return res;
    },
    undefined,
  );

  useEffect(() => {
    if (!confirming) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isPending) setConfirming(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirming, isPending]);

  const nextPaused = !paused;
  const formattedUpdatedAt = updatedAt ? ammanDateTimeFmt.format(new Date(updatedAt)) : null;

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="paused" value={nextPaused ? "1" : "0"} />
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <span
          className={`inline-flex items-center gap-1.5 border-2 px-2.5 py-1 font-bold uppercase ${
            paused
              ? "border-amber-600 bg-amber-400 text-slate-950"
              : "border-emerald-700 bg-emerald-700 text-white"
          }`}
        >
          <span>{paused ? "⏸ PAUSED (CONTEST FREEZE)" : "▶ ACTIVE (DAILY 15:00 AMMAN)"}</span>
        </span>
        {formattedUpdatedAt && (
          <span className="text-ink/70">
            Updated {formattedUpdatedAt} Amman
            {updatedBy ? ` by ${updatedBy}` : ""}
          </span>
        )}
      </div>

      {paused && reason && (
        <p className="border-l-4 border-amber-500 bg-amber-500/10 px-2.5 py-1.5 font-mono text-xs text-ink">
          Reason: <strong>{reason}</strong>
        </p>
      )}

      {!paused && (
        <Field
          label="Freeze reason (optional)"
          htmlFor="prod-deploy-pause-reason"
          hint="Shown in the admin panel and activity log (never exposed publicly)."
        >
          <input
            id="prod-deploy-pause-reason"
            name="reason"
            type="text"
            maxLength={120}
            disabled={isPending}
            value={draftReason}
            onChange={(e) => setDraftReason(e.target.value)}
            placeholder="ICPC Contest Freeze"
            className="field max-w-md font-mono text-xs"
          />
        </Field>
      )}

      {confirming ? (
        <div className="flex flex-wrap items-center gap-2 border-2 border-amber-600 bg-amber-500/15 px-3 py-2 font-mono text-xs">
          <span className="font-bold text-ink">
            {nextPaused
              ? "Pause scheduled daily prod auto-deploys?"
              : "Resume scheduled daily 15:00 Amman prod auto-deploys?"}
          </span>
          <SubmitButton className={nextPaused ? "btn btn-primary" : "btn"}>
            {nextPaused ? "CONFIRM PAUSE" : "CONFIRM RESUME"}
          </SubmitButton>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setConfirming(false)}
            className="btn btn-ghost text-xs disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={isPending}
          onClick={() => setConfirming(true)}
          className={paused ? "btn btn-primary" : "btn btn-ghost"}
        >
          {paused ? "▶ RESUME AUTO-DEPLOYS" : "⏸ PAUSE PROD AUTO-DEPLOYS"}
        </button>
      )}

      <FormResult state={state} />
    </form>
  );
}
