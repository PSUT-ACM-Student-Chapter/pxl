"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { FormResult } from "@/components/Flash";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { BUSY_WAIT_MS } from "@/components/ProfileRefresher";
import { SubmitButton } from "@/components/SubmitButton";
import { BY_LABELS, CHART_BYS, CHART_COUNTS, CHART_FRAMES, COUNT_LABELS, FRAME_LABELS, type GoalKind, MAX_HINTS, MAX_PROBLEM_LIST } from "@/lib/coach-stats";
import type { AudienceReach } from "@/lib/notify-rules";
import { SHEET_RATINGS, tleGoalTitle, tleRangeSummary, tleRangeTotal, type TleLevelSummary } from "@/lib/tle-sheet";
import { useKeptForm } from "../training/forms";
import { acceptOfferAction, addChartAction, addFeedbackAction, addGoalAction, addNoteAction, assignAction, assignListAction, type CoachState, editAssignmentAction, joinPoolAction, pairDirectlyAction, saveBlockAction, saveHintsAction, saveRuleAction, saveTopicAction, saveTraineeNoteAction, sendOfferAction, volunteerAction } from "./actions";

// Coaching's forms (/coach).

/** Volunteer to coach, or (with `saved`) change your cap and bio. */
export function VolunteerForm({ capacity, bio, max, saved }: { capacity: number; bio: string; max: number; saved: boolean }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(volunteerAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <label className="block">
        <span className="label">How many trainees at once</span>
        <select name="capacity" defaultValue={capacity} className="field mt-1 w-auto">
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">About you as a coach (optional)</span>
        <textarea name="bio" dir="auto" defaultValue={bio} maxLength={500} rows={3} className="field mt-1" placeholder="What you're good at, how you like to work, when you're around." />
      </label>
      <SubmitButton pending={pending}>{saved ? "SAVE" : "VOLUNTEER TO COACH"}</SubmitButton>
      <FormResult state={state} />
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
export function AcceptOffer({ offer }: { offer: string }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(acceptOfferAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="offer" value={offer} />
      <SubmitButton pending={pending} pendingText="ACCEPTING…">✓ ACCEPT</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** A manager pairs two members directly (coaching panel). */
export function PairForm() {
  const [state, action, pending] = useActionState<CoachState, FormData>(pairDirectlyAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="label">Coach (handle)</span>
          <input name="coach" required className="field mt-1 w-auto" />
        </label>
        <label className="block">
          <span className="label">Trainee (handle)</span>
          <input name="trainee" required className="field mt-1 w-auto" />
        </label>
        <SubmitButton pending={pending}>PAIR</SubmitButton>
      </div>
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

/** The coach adds a training block, or (with `block`) renames and re-dates one. */
export function BlockForm({
  pair,
  block,
  traineeReach,
  discordInviteUrl,
}: {
  pair: string;
  block?: { id: string; name: string; startsOn: string; endsOn: string };
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveBlockAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, Boolean(block));
  const [notifyOn, setNotifyOn] = useState(!block);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      {block && <input type="hidden" name="block" value={block.id} />}
      <label className="block">
        <span className="label">Block name</span>
        <input name="name" dir="auto" required maxLength={80} defaultValue={block?.name} placeholder="Graphs, weeks 1–3" className="field mt-1" />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="label">From (Amman)</span>
          <input name="starts" type="date" required defaultValue={block?.startsOn} className="field mt-1 w-auto" />
        </label>
        <label className="block">
          <span className="label">To (2–4 weeks)</span>
          <input name="ends" type="date" required defaultValue={block?.endsOn} className="field mt-1 w-auto" />
        </label>
        <SubmitButton pending={pending}>{block ? "SAVE" : "ADD BLOCK"}</SubmitButton>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyTrainee" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify trainee
      </label>
      {notifyOn && (
        <NotificationComposerPreview
          category="coaching"
          reach={traineeReach}
          defaultTitle={`Coach ${block ? "updated" : "added"} a training block`}
          defaultBody="Open your coaching plan on PXL Arena to view the block dates and assigned problems."
          previewUrl="/coach"
          discordInviteUrl={discordInviteUrl}
        />
      )}
      <FormResult state={state} />
    </form>
  );
}

/** The coach switches a training rule on or off and sets its numbers (Bare minimum has no count). */
export function RuleForm({ pair, rule }: { pair: string; rule: { rule: "stretch" | "minimum"; count: number; offset: number; days: number; on: boolean } }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveRuleAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      <input type="hidden" name="rule" value={rule.rule} />
      <label className="flex items-center gap-2 text-sm">
        <input name="on" type="checkbox" defaultChecked={rule.on} />
        On (counts contests from when it&apos;s switched on or its numbers change)
      </label>
      <div className="flex flex-wrap items-end gap-2">
        {rule.rule === "stretch" ? (
          <label className="block">
            <span className="label">Problems</span>
            <input name="count" type="number" required min={1} max={10} defaultValue={rule.count} className="field mt-1 w-auto" />
          </label>
        ) : (
          <input type="hidden" name="count" value={rule.count} />
        )}
        <label className="block">
          <span className="label">{rule.rule === "stretch" ? "Rated at least peak +" : "Rated at most peak +"}</span>
          <input name="offset" type="number" required min={-500} max={500} step={100} defaultValue={rule.offset} className="field mt-1 w-auto" />
        </label>
        <label className="block">
          <span className="label">Within (days)</span>
          <input name="days" type="number" required min={1} max={30} defaultValue={rule.days} className="field mt-1 w-auto" />
        </label>
        <SubmitButton pending={pending}>SAVE</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

export type TopicChoice = { id: string; title: string; blockId?: string | null }[];

/** Which learning plan item a new problem practises (nothing shown while the plan is empty). */
function TopicPicker({ topics, defaultTopic, onPick }: { topics: TopicChoice; defaultTopic?: string | null; onPick?: (topicId: string) => void }) {
  if (!topics.length) return null;
  return (
    <label className="block">
      <span className="label">Topic</span>
      <select name="topic" defaultValue={defaultTopic ?? ""} onChange={(e) => onPick?.(e.target.value)} className="field mt-1 w-auto">
        <option value="">No topic</option>
        {topics.map((t) => (
          <option key={t.id} value={t.id} dir="auto">{t.title}</option>
        ))}
      </select>
    </label>
  );
}

/** Sync the form's block <select> to the chosen topic's block (clears to "No block" for Backlog topics). */
function syncBlockToTopic(form: HTMLFormElement | null, topics: TopicChoice, topicId: string) {
  if (!form || !topicId) return;
  const topic = topics.find((t) => t.id === topicId);
  if (!topic) return;
  const sel = form.elements.namedItem("block");
  if (!(sel instanceof HTMLSelectElement)) return;
  const target = topic.blockId ?? "";
  sel.value = [...sel.options].some((o) => o.value === target) ? target : "";
}

/** Initial block for AssignForm/AssignListForm: if a topic is pre-selected, match its block (never fall back to active block for Backlog topics). */
function defaultBlockForTopic(choice: BlockChoice, topics: TopicChoice, defaultTopic?: string | null) {
  if (!defaultTopic) return choice.picked;
  const topic = topics.find((t) => t.id === defaultTopic);
  if (!topic) return choice.picked;
  return topic.blockId && choice.blocks.some((b) => b.id === topic.blockId) ? topic.blockId : null;
}

/** The coach adds a problem to a trainee's set (/coach/[handle]). */
export function AssignForm({ pair, choice, topics, defaultTopic }: { pair: string; choice: BlockChoice; topics: TopicChoice; defaultTopic?: string | null }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const picked = defaultBlockForTopic(choice, topics, defaultTopic);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="pair" value={pair} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Problem (link, ID, or &quot;Name | link&quot;)</span>
          <input name="problem" required maxLength={300} placeholder="1950A, a link, or Problem name | https://codeforces.com/contest/2287/problem/C" className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Name (optional)</span>
          <input name="name" dir="auto" maxLength={200} className="field mt-1 w-auto" />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Note (optional)</span>
          <input name="note" dir="auto" maxLength={300} placeholder="What to look out for" className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Due (Amman, optional)</span>
          <input name="due" type="datetime-local" className="field mt-1 w-auto" />
        </label>
        <TopicPicker topics={topics} defaultTopic={defaultTopic} onPick={(id) => syncBlockToTopic(ref.current, topics, id)} />
        <BlockPicker blocks={choice.blocks} picked={picked} />
      </div>
      <SubmitButton pending={pending}>ASSIGN</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** The coach changes an assigned problem: its link or ID, name, note and due date (empty clears it). */
export function EditAssignmentForm({ assignment }: { assignment: { id: string; link: string; name: string; note: string | null; due: string } }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(editAssignmentAction, undefined);
  // Reset (not kept) after a save: the refreshed defaults are what was saved, e.g. a problemset problem's own name.
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="assignment" value={assignment.id} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Problem (link, ID, or &quot;Name | link&quot;)</span>
          <input name="problem" required maxLength={300} defaultValue={assignment.link} className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Name (optional)</span>
          <input name="name" dir="auto" maxLength={200} defaultValue={assignment.name} className="field mt-1 w-auto" />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Note (optional)</span>
          <input name="note" dir="auto" maxLength={300} defaultValue={assignment.note ?? ""} className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Due (Amman, optional)</span>
          <input name="due" type="datetime-local" defaultValue={assignment.due} className="field mt-1 w-auto" />
        </label>
        <SubmitButton pending={pending}>SAVE</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

/** The coach pastes a list of problems (IDs or links, up to MAX_PROBLEM_LIST) into the set at once. */
export function AssignListForm({ pair, choice, topics, defaultTopic }: { pair: string; choice: BlockChoice; topics: TopicChoice; defaultTopic?: string | null }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignListAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const picked = defaultBlockForTopic(choice, topics, defaultTopic);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="pair" value={pair} />
      <div>
        <label className="label block" htmlFor="assign-list">
          Problems <span className="font-normal normal-case text-ink/70">(one per line, up to {MAX_PROBLEM_LIST})</span>
        </label>
        <textarea
          id="assign-list"
          name="list"
          required
          rows={3}
          maxLength={5000}
          placeholder={"Problem name | https://codeforces.com/contest/2287/problem/C\nhttps://codeforces.com/problemset/problem/2000/E\n1950A"}
          className="field mt-1 font-mono text-sm"
        />
        <p className="mt-1 text-xs text-ink/70">&quot;Name | link or ID&quot;, or just the link or ID. Problemset, contest, gym and group links all work.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <TopicPicker topics={topics} defaultTopic={defaultTopic} onPick={(id) => syncBlockToTopic(ref.current, topics, id)} />
        <BlockPicker blocks={choice.blocks} picked={picked} />
        <SubmitButton pending={pending}>ASSIGN ALL</SubmitButton>
      </div>
      <FormResult state={state} />
    </form>
  );
}

const GOAL_KINDS: { id: GoalKind; label: string }[] = [
  { id: "rating", label: "Reach rating" },
  { id: "solves", label: "Solve N" },
  { id: "tle", label: "TLE CP-31 range" },
  { id: "custom", label: "Custom" },
];

/** The coach sets a goal for a trainee: a rating, a number of solves, a TLE CP-31 rating range, or a custom goal. */
export function GoalForm({
  pair,
  choice,
  tleLevels,
  traineeReach,
  discordInviteUrl,
}: {
  pair: string;
  choice: BlockChoice;
  tleLevels?: readonly TleLevelSummary[];
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(addGoalAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const [kind, setKind] = useState<GoalKind>("rating");
  const [tleFrom, setTleFrom] = useState<number>(800);
  const [tleTo, setTleTo] = useState<number>(1000);
  const [notifyOn, setNotifyOn] = useState(true);

  const rangeTotal = tleRangeTotal(tleFrom, tleTo);
  const rangeDone = tleLevels ? tleRangeSummary(tleLevels, tleFrom, tleTo).done : null;

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="pair" value={pair} />
      <input type="hidden" name="kind" value={kind} />

      <div className="space-y-1">
        <span className="label block">Goal type</span>
        <div role="radiogroup" aria-label="Goal type" className="flex flex-wrap gap-1.5">
          {GOAL_KINDS.map((k) => {
            const active = kind === k.id;
            return (
              <button
                key={k.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setKind(k.id)}
                className={`border-2 border-line px-2.5 py-1 text-xs font-semibold ${active ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-beige"}`}
              >
                {k.label}
              </button>
            );
          })}
        </div>
      </div>

      {kind === "tle" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="label">From rating</span>
              <select
                name="tleFrom"
                value={tleFrom}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setTleFrom(v);
                  if (tleTo < v) setTleTo(v);
                }}
                className="field mt-1 w-auto"
              >
                {SHEET_RATINGS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">To rating</span>
              <select
                name="tleTo"
                value={tleTo}
                onChange={(e) => setTleTo(Number(e.target.value))}
                className="field mt-1 w-auto"
              >
                {SHEET_RATINGS.filter((r) => r >= tleFrom).map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Problems (blank = all)</span>
              <input
                name="target"
                type="number"
                min={1}
                max={rangeTotal}
                placeholder={`All (${rangeTotal})`}
                className="field mt-1 w-36"
              />
            </label>
            <label className="block min-w-48 flex-1">
              <span className="label">Title (optional)</span>
              <input name="title" dir="auto" maxLength={200} placeholder={tleGoalTitle(tleFrom, tleTo)} className="field mt-1" />
            </label>
          </div>
          <p className="text-xs text-ink/75">
            {tleFrom === tleTo ? `TLE ${tleFrom}` : `TLE ${tleFrom}–${tleTo}`} · {rangeTotal} problems
            {rangeDone !== null && ` · ${rangeDone}/${rangeTotal} already solved`}
          </p>
        </div>
      ) : kind === "custom" ? (
        <label className="block">
          <span className="label">Goal</span>
          <input name="title" dir="auto" required maxLength={200} placeholder="Upsolve every Div. 2 you take part in" className="field mt-1" />
        </label>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="label">{kind === "rating" ? "Target rating" : "Problems to solve"}</span>
            <input
              name="target"
              type="number"
              required
              min={1}
              max={4000}
              placeholder={kind === "rating" ? "1400" : "50"}
              className="field mt-1 w-36"
            />
          </label>
          <label className="block min-w-48 flex-1">
            <span className="label">Title (optional)</span>
            <input
              name="title"
              dir="auto"
              maxLength={200}
              placeholder={kind === "rating" ? "Reach 1400" : "Solve 50 problems"}
              className="field mt-1"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="label">Due (Amman, optional)</span>
          <input name="due" type="datetime-local" className="field mt-1 w-auto" />
        </label>
        <BlockPicker {...choice} />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyTrainee" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify trainee
      </label>
      {notifyOn && (
        <NotificationComposerPreview
          category="coaching"
          reach={traineeReach}
          defaultTitle="Your coach set a new coaching goal"
          defaultBody="Open your coaching Targets tab on PXL Arena to view the goal and deadline."
          previewUrl="/coach"
          discordInviteUrl={discordInviteUrl}
        />
      )}
      <SubmitButton pending={pending}>SET GOAL</SubmitButton>
      <FormResult state={state} />
    </form>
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
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyTrainee" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify trainee
      </label>
      {notifyOn && (
        <NotificationComposerPreview
          category="coaching"
          reach={traineeReach}
          defaultTitle={`Coach ${topic ? "updated" : "added"} a learning topic`}
          defaultBody="Open your coaching Topics tab on PXL Arena to view the topic and reading notes."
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

/** One click to add one of their unsolved tries to the set (into the active block, if any). */
export function AssignSuggestion({ pair, problem, block }: { pair: string; problem: string; block: string | null }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(assignAction, undefined);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="pair" value={pair} />
      <input type="hidden" name="problem" value={problem} />
      <input type="hidden" name="block" value={block ?? ""} />
      <button className="chip" disabled={pending || Boolean(state?.ok)}>{state?.ok ? "✓ ASSIGNED" : "ASSIGN"}</button>
      {state?.error && <span className="text-xs text-signal">{state.error}</span>}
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
    <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
      <button type="button" className="chip" onClick={check} disabled={state === "checking"}>
        {state === "checking" ? "↻ CHECKING…" : "↻ CHECK NOW"}
      </button>
      <span className="text-ink/70">
        {state === "done" && "✓ up to date with Codeforces"}
        {state === "wait" && "checked less than a minute ago: try again soon"}
        {state === "failed" && "Codeforces didn't answer; showing the last synced data"}
        {(state === null || state === "checking") && `synced with Codeforces ${synced}`}
      </span>
    </div>
  );
}
