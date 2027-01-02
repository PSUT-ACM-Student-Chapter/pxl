"use client";

import { useRouter } from "next/navigation";
import { useActionState, useId, useState } from "react";
import { FormResult } from "@/components/Flash";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { BUSY_WAIT_MS } from "@/components/ProfileRefresher";
import { SubmitButton } from "@/components/SubmitButton";
import { ToggleCard } from "@/components/ToggleCard";
import { Button } from "@/components/ui";
import { BY_LABELS, CHART_BYS, CHART_COUNTS, CHART_FRAMES, type CoachCapacityConfig, COUNT_LABELS, FRAME_LABELS, HARD_MAX_CAPACITY, HARD_MIN_CAPACITY, MAX_HINTS } from "@/lib/coach-stats";
import type { AudienceReach } from "@/lib/notify-rules";
import { useKeptForm } from "../training/forms";
import { acceptOfferAction, addChartAction, addFeedbackAction, addNoteAction, type CoachState, joinPoolAction, pairDirectlyAction, saveCapacityConfigAction, saveHintsAction, saveTopicAction, saveTraineeNoteAction, sendOfferAction, volunteerAction } from "./actions";

// Coaching's forms (/coach).

/** Volunteer to coach, or (with `saved`) change your cap, bio, and 1:1 / team availability. */
export function VolunteerForm({
  capacity,
  bio,
  max,
  saved,
  acceptsSolo = true,
  acceptsTeams = false,
}: {
  capacity: number;
  bio: string;
  max: number;
  saved: boolean;
  acceptsSolo?: boolean;
  acceptsTeams?: boolean;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(volunteerAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="acceptsModePresent" value="1" />
      <label className="block">
        <span className="label">Coaching capacity (slots)</span>
        <select name="capacity" defaultValue={capacity} className="field mt-1 w-auto">
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-ink/65">Each solo trainee or coached team counts as 1 slot.</span>
      </label>

      <fieldset className="space-y-2">
        <legend className="label">Who can match with you</legend>
        <div className="flex flex-wrap gap-3">
          <label className="flex items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-3 py-2 text-sm text-ink cursor-pointer">
            <input type="checkbox" name="acceptsSolo" defaultChecked={acceptsSolo} className="h-4 w-4 accent-acm" />
            <span>1:1 students</span>
          </label>
          <label className="flex items-center gap-2 rounded-[2px] border border-line-soft bg-panel px-3 py-2 text-sm text-ink cursor-pointer">
            <input type="checkbox" name="acceptsTeams" defaultChecked={acceptsTeams} className="h-4 w-4 accent-acm" />
            <span>Competition teams</span>
          </label>
        </div>
        <span className="block text-xs text-ink/65">
          Any approved coach can opt into 1:1 students, teams, or both.
        </span>
      </fieldset>

      <label className="block">
        <span className="label">About you as a coach (optional)</span>
        <textarea name="bio" dir="auto" defaultValue={bio} maxLength={500} rows={3} className="field mt-1" placeholder="What you're good at, how you like to work, when you're around." />
      </label>
      <SubmitButton pending={pending}>{saved ? "SAVE" : "VOLUNTEER TO COACH"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Admin/manager form to configure global default & max coach slot capacities. */
export function CapacityConfigForm({ config }: { config: CoachCapacityConfig }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveCapacityConfigAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="label">Default capacity</span>
          <input
            type="number"
            name="defaultCapacity"
            min={HARD_MIN_CAPACITY}
            max={HARD_MAX_CAPACITY}
            defaultValue={config.defaultCapacity}
            required
            className="field mt-1"
          />
          <span className="mt-1 block text-xs text-ink/65">Pre-selected for new coaches.</span>
        </label>
        <label className="block">
          <span className="label">Coach self-serve max</span>
          <input
            type="number"
            name="maxSelfCapacity"
            min={HARD_MIN_CAPACITY}
            max={HARD_MAX_CAPACITY}
            defaultValue={config.maxSelfCapacity}
            required
            className="field mt-1"
          />
          <span className="mt-1 block text-xs text-ink/65">Max a coach can pick on their own.</span>
        </label>
        <label className="block">
          <span className="label">Manager max</span>
          <input
            type="number"
            name="maxManagerCapacity"
            min={HARD_MIN_CAPACITY}
            max={HARD_MAX_CAPACITY}
            defaultValue={config.maxManagerCapacity}
            required
            className="field mt-1"
          />
          <span className="mt-1 block text-xs text-ink/65">Max a manager can assign (up to {HARD_MAX_CAPACITY}).</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>SAVE LIMITS</SubmitButton>
        <FormResult state={state} />
      </div>
    </form>
  );
}

/** Join the pool, or (with `saved`) change your note. */
export function PoolForm({ note, saved }: { note: string; saved: boolean }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(joinPoolAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <label className="block">
        <span className="label">A note for coaches (optional)</span>
        <textarea name="note" dir="auto" defaultValue={note} maxLength={300} rows={2} className="field mt-1" placeholder="What you want to get better at, and how much time you have." />
      </label>
      <SubmitButton pending={pending}>{saved ? "SAVE" : "FIND ME A COACH"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** A coach offers to coach someone in the pool. */
export function OfferForm({ trainee, handle }: { trainee: string; handle: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(sendOfferAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="trainee" value={trainee} />
      <div className="flex flex-wrap gap-2">
        <input name="message" dir="auto" maxLength={300} aria-label={`Message to ${handle}`} placeholder="Why you'd be a good fit (optional)" className="field min-w-48 flex-1 py-1" />
        <SubmitButton pending={pending} className="chip" pendingText="SENDING…">OFFER TO COACH</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** Accept a coach's offer (shows why if it can't be accepted any more). */
export function AcceptOffer({
  offer,
  className = "inline-flex min-h-9 items-center justify-center gap-1.5 border-2 border-control bg-acm px-3.5 py-1.5 font-pixel text-[8px] text-white shadow-[2px_2px_0_0_var(--color-shadow)] cursor-pointer hover:bg-acm-dark active:translate-x-[2px] active:translate-y-[2px] active:shadow-none disabled:opacity-60",
}: {
  offer: string;
  className?: string;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(acceptOfferAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="offer" value={offer} />
      <SubmitButton pending={pending} className={className} pendingText="ACCEPTING…">
        ✓ ACCEPT
      </SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** A manager pairs two members directly (coaching panel). */
export function PairForm({ coachHandles = [], traineeHandles = [] }: { coachHandles?: string[]; traineeHandles?: string[] }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(pairDirectlyAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const coachListId = useId();
  const traineeListId = useId();
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-48 flex-1">
          <span className="label">Coach (handle)</span>
          <input name="coach" required list={coachHandles.length ? coachListId : undefined} placeholder="e.g. tourist" className="field mt-1" />
        </label>
        <label className="block min-w-48 flex-1">
          <span className="label">Trainee (handle)</span>
          <input name="trainee" required list={traineeHandles.length ? traineeListId : undefined} placeholder="e.g. student_handle" className="field mt-1" />
        </label>
        <SubmitButton pending={pending}>PAIR</SubmitButton>
      </div>
      {coachHandles.length > 0 && (
        <datalist id={coachListId}>
          {coachHandles.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
      )}
      {traineeHandles.length > 0 && (
        <datalist id={traineeListId}>
          {traineeHandles.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
      )}
      <FormResult state={state} />
    </form>
  );
}

/** The pair's blocks a new problem or goal can go into (past ones are left out), and the one picked first. */
export type BlockChoice = { blocks: { id: string; name: string }[]; picked: string | null };

/** Which block a new problem or goal goes into (nothing shown while the pair has no open block). */
function BlockPicker({ blocks, picked }: BlockChoice) {
  if (!blocks.length) return null;
  return (
    <label className="block">
      <span className="label">Block</span>
      <select name="block" defaultValue={picked ?? ""} className="field mt-1 w-auto">
        <option value="">No block</option>
        {blocks.map((b) => (
          <option key={b.id} value={b.id} dir="auto">{b.name}</option>
        ))}
      </select>
    </label>
  );
}

/** The coach writes a private note on a trainee (the trainee never sees notes). */
export function NoteForm({ pair }: { pair: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(addNoteAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="pair" value={pair} />
      <label className="block">
        <span className="label">Note (only you and the head of training see it)</span>
        <textarea name="body" dir="auto" required maxLength={2000} rows={3} placeholder="What you noticed, what to try next" className="field mt-1" />
      </label>
      <SubmitButton pending={pending}>SAVE NOTE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** The coach gives feedback the trainee reads: on a solved problem (`assignment`) or on the pair. */
export function FeedbackForm({ pair, assignment }: { pair: string; assignment?: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(addFeedbackAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      {assignment && <input type="hidden" name="assignment" value={assignment} />}
      <label className="block">
        <span className="label">Feedback (they read it)</span>
        <textarea name="body" dir="auto" required maxLength={2000} rows={3} placeholder={assignment ? "What was good in their solution, what to do differently" : "How they're doing, what to work on next"} className="field mt-1" />
      </label>
      <SubmitButton pending={pending}>SEND FEEDBACK</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** The coach adds a chart to the pair's DASHBOARD: count × by × frame, from fixed menus. */
export function ChartForm({ pair }: { pair: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(addChartAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  const menu = <T extends string>(name: string, label: string, values: readonly T[], labels: Record<T, string>, first: T) => (
    <label className="block">
      <span className="label">{label}</span>
      <select name={name} defaultValue={first} className="field mt-1 w-auto">
        {values.map((v) => <option key={v} value={v}>{labels[v]}</option>)}
      </select>
    </label>
  );
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      <div className="flex flex-wrap items-end gap-3">
        {menu("count", "Count", CHART_COUNTS, COUNT_LABELS, "submissions")}
        {menu("by", "By", CHART_BYS, BY_LABELS, "verdict")}
        {menu("frame", "Time frame", CHART_FRAMES, FRAME_LABELS, "30d")}
        <SubmitButton pending={pending}>ADD CHART</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** The member writes a note in their notebook (on a problem if they name one), or (with `note`) edits one. */
export function NotebookForm({ note }: { note?: { id: string; problemKey: string | null; body: string } }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveTraineeNoteAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, Boolean(note));
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="kind" value="note" />
      {note && <input type="hidden" name="note" value={note.id} />}
      <label className="block">
        <span className="label">Problem (optional: ID, link, or &quot;Name | link&quot;)</span>
        <input name="problem" maxLength={300} defaultValue={note?.problemKey ?? ""} placeholder="1950B" className="field mt-1" />
      </label>
      <label className="block">
        <span className="label">Note</span>
        <textarea name="body" dir="auto" required maxLength={2000} rows={3} defaultValue={note?.body} placeholder="The key idea, what went wrong, what to remember" className="field mt-1" />
      </label>
      <SubmitButton pending={pending}>{note ? "SAVE" : "ADD NOTE"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** The member's one cheat sheet: saving replaces it. */
export function CheatSheetForm({ body }: { body: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveTraineeNoteAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked || picked.size > 512_000) return;
    const text = (await picked.text()).slice(0, 20000);
    const area = ref.current?.elements.namedItem("body");
    if (area instanceof HTMLTextAreaElement) area.value = text;
  };
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="kind" value="cheatsheet" />
      <label className="block">
        <span className="label">Cheat sheet</span>
        <textarea name="body" dir="auto" maxLength={20000} rows={8} defaultValue={body} placeholder="Tricks, formulas and patterns you keep needing" className="field mt-1 font-mono text-sm" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={pending}>SAVE CHEAT SHEET</SubmitButton>
        <label className="chip cursor-pointer">
          ⇧ UPLOAD FILE
          <input type="file" accept=".cpp,.cc,.cxx,.h,.hpp,.c,.java,.py,.txt" className="hidden" onChange={onUpload} />
        </label>
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** The coach adds an item to the learning plan, or (with `topic`) edits one. */
export function TopicForm({
  pair,
  topic,
  choice,
  traineeReach,
  discordInviteUrl,
}: {
  pair: string;
  topic?: { id: string; title: string; link: string | null; note: string | null; blockId?: string | null };
  choice?: BlockChoice;
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveTopicAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, Boolean(topic));
  const [notifyOn, setNotifyOn] = useState(!topic);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      {topic && <input type="hidden" name="topic" value={topic.id} />}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Topic</span>
          <input name="title" dir="auto" required maxLength={200} defaultValue={topic?.title} placeholder="Binary search on the answer" className="field mt-1" />
        </label>
        {choice && <BlockPicker blocks={choice.blocks} picked={topic ? (topic.blockId ?? null) : choice.picked} />}
      </div>
      <label className="block">
        <span className="label">Link (optional: a blog, video or lecture)</span>
        <input name="link" type="url" maxLength={500} defaultValue={topic?.link ?? ""} placeholder="https://" className="field mt-1" />
      </label>
      <label className="block">
        <span className="label">Note (optional)</span>
        <textarea name="note" dir="auto" maxLength={1000} rows={2} defaultValue={topic?.note ?? ""} placeholder="What to focus on, what to read first" className="field mt-1" />
      </label>
      <ToggleCard
        name="notifyTrainee"
        label="Notify trainee"
        hint="Send a coaching notification when this topic is saved."
        checked={notifyOn}
        onChange={setNotifyOn}
      />
      {notifyOn && (
        <NotificationComposerPreview
          category="coaching"
          reach={traineeReach}
          defaultTitle={`Coach ${topic ? "updated" : "added"} a learning topic`}
          defaultBody="Open your coaching PLAN tab on PXL Arena to view the topic and reading notes."
          previewUrl="/coach"
          discordInviteUrl={discordInviteUrl}
        />
      )}
      <SubmitButton pending={pending}>{topic ? "SAVE" : "ADD TOPIC"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/**
 * The coach writes up to 3 hints on an assignment, each unlocking some minutes
 * after the one before (the first after START). An opened hint is read-only,
 * and so are the waits up to it (they decided when it unlocked).
 */
export function HintForm({ assignment, hints }: { assignment: string; hints: { body: string | null; afterMin: number; openedAt?: Date | null }[] }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveHintsAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  const lastOpened = hints.findLastIndex((h) => h.openedAt);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="assignment" value={assignment} />
      {Array.from({ length: MAX_HINTS }, (_, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <label className="block min-w-48 flex-1">
            <span className="label">Hint {i + 1} {hints[i]?.openedAt ? "(opened: can't change)" : "(optional)"}</span>
            <textarea name={`body${i}`} dir="auto" maxLength={1000} rows={2} defaultValue={hints[i]?.body ?? ""} readOnly={Boolean(hints[i]?.openedAt)} className="field mt-1" />
          </label>
          <label className="block">
            <span className="label">Unlocks after (min, from {i ? `hint ${i}` : "START"})</span>
            <input name={`after${i}`} type="number" required min={1} max={1440} defaultValue={hints[i]?.afterMin ?? 15} readOnly={i <= lastOpened} className="field mt-1 w-auto" />
          </label>
        </div>
      ))}
      <p className="text-xs text-ink/75">
        The trainee sees each hint only once it unlocks. You can change them after they press START too, except what they already opened. Waits count
        from START, so a shorter one can unlock a hint at once.
      </p>
      <SubmitButton pending={pending}>SAVE HINTS</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/**
 * CHECK NOW on the problem set: fetch the trainee's newest Codeforces
 * submissions (at most once a minute, /api/refresh's ?soon=1), then re-render
 * so solved problems tick. `synced` says when that last happened.
 */
export function CheckNow({ handle, synced }: { handle: string; synced: string }) {
  const router = useRouter();
  const [state, setState] = useState<"checking" | "done" | "wait" | "failed" | null>(null);
  const check = async () => {
    setState("checking");
    const res = await fetch(`/api/refresh/${encodeURIComponent(handle)}?soon=1`, { method: "POST" }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { updated?: boolean; busy?: boolean } | undefined;
    if (body?.busy) await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
    setState(!res?.ok ? "failed" : body?.updated || body?.busy ? "done" : "wait");
    if (body?.updated || body?.busy) router.refresh();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
      <Button type="button" variant="secondary" size="sm" onClick={check} disabled={state === "checking"}>
        {state === "checking" ? "↻ Checking…" : "↻ Sync CF"}
      </Button>
      <span className="text-ink/65">
        {state === "done" && "✓ Up to date with Codeforces"}
        {state === "wait" && "Checked less than a minute ago"}
        {state === "failed" && "Codeforces didn't answer; showing last synced data"}
        {(state === null || state === "checking") && `Synced ${synced}`}
      </span>
    </div>
  );
}
