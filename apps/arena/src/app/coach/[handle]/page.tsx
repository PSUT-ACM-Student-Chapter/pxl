import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt, fullDateFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { Tabs } from "@/components/Tabs";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { assignmentState, assignmentSummary, type AssignmentState, goalProgress } from "@/lib/coach-stats";
import { coachingAccess, goals, memberForPage, notesFor, problemSet } from "@/lib/coaching";
import { ConfirmSubmit } from "../../training/forms";
import { deleteGoalAction, deleteNoteAction, tickGoalAction, unassignAction } from "../actions";
import { AssignForm, GoalForm, NoteForm } from "../forms";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATE_BADGE: Record<AssignmentState, { label: string; className: string }> = {
  done: { label: "✓ DONE", className: "bg-phosphor" },
  open: { label: "TO DO", className: "bg-surface" },
  overdue: { label: "OVERDUE", className: "bg-signal text-white" },
};

const TABS = ["set", "goals", "notes", "history"] as const;
type Tab = (typeof TABS)[number];

type Assignment = Awaited<ReturnType<typeof problemSet>>[number];
type Goal = Awaited<ReturnType<typeof goals>>[number];
type Note = NonNullable<Awaited<ReturnType<typeof notesFor>>>[number];

const empty = (text: string) => <p className="font-term text-xl text-ink/70">&gt; {text}</p>;

/** A pair's problem set; `edit` gives the current coach REMOVE buttons. */
function SetList({ set, now, edit }: { set: Assignment[]; now: Date; edit: boolean }) {
  if (!set.length) return empty("nothing assigned yet.");
  return (
    <ul className="divide-y-2 divide-ink/10">
      {set.map((a) => {
        const state = STATE_BADGE[assignmentState(a, now)];
        return (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
            <span className={`${badge} ${state.className}`}>{state.label}</span>
            <div className="min-w-0 flex-1">
              <a href={problemUrl(a.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
                {a.problemKey.replace("-", "")} · {a.name}
              </a>
              <span className="text-ink/70">
                {a.rating && ` · ${a.rating}`}
                {a.dueAt && ` · due ${dateTimeFmt.format(a.dueAt)}`}
              </span>
              {a.note && <p className="text-ink/80">{a.note}</p>}
            </div>
            {edit && (
              <form action={unassignAction}>
                <input type="hidden" name="assignment" value={a.id} />
                <ConfirmSubmit message={`Take ${a.problemKey.replace("-", "")} out of the set?`}>REMOVE</ConfirmSubmit>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A pair's goals with their progress; `edit` gives the current coach TICK and DELETE. */
function GoalList({ list, ratingNow, now, edit }: { list: Goal[]; ratingNow: number | null; now: Date; edit: boolean }) {
  if (!list.length) return empty("no goals yet.");
  return (
    <ul className="space-y-3">
      {list.map((g) => {
        const p = goalProgress(g, { ratingThen: g.ratingThen, ratingNow, solvesSince: g.solvesSince });
        const late = !p.done && g.dueAt && g.dueAt <= now;
        return (
          <li key={g.id} className="flex flex-wrap items-end gap-2 text-sm">
            <div className="min-w-0 flex-1">
              <Meter label={`${p.done ? "✓ " : ""}${g.title}`} value={Math.round(p.fraction * 100)} max={100} color={late ? "bg-signal" : "bg-phosphor"}>
                {g.kind === "rating" ? `${p.from} → ${p.now} / ${p.target}` : g.kind === "solves" ? `${p.now}/${p.target} since ${dateTimeFmt.format(g.createdAt)}` : p.done ? "done" : "to do"}
                {g.dueAt && ` · due ${dateTimeFmt.format(g.dueAt)}`}
              </Meter>
            </div>
            {edit && g.kind === "custom" && (
              <form action={tickGoalAction}>
                <input type="hidden" name="goal" value={g.id} />
                <input type="hidden" name="done" value={g.doneAt ? "0" : "1"} />
                <button className="chip" aria-pressed={Boolean(g.doneAt)}>{g.doneAt ? "UNTICK" : "✓ TICK"}</button>
              </form>
            )}
            {edit && (
              <form action={deleteGoalAction}>
                <input type="hidden" name="goal" value={g.id} />
                <ConfirmSubmit message={`Delete the goal "${g.title}"?`}>DELETE</ConfirmSubmit>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A pair's private notes, newest first; `edit` gives the current coach DELETE. */
function NoteList({ list, edit }: { list: Note[]; edit: boolean }) {
  if (!list.length) return empty("no notes yet.");
  return (
    <ul className="divide-y-2 divide-ink/10">
      {list.map((n) => (
        <li key={n.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="text-ink/70">{dateTimeFmt.format(n.createdAt)}</p>
            <p className="whitespace-pre-wrap">{n.body}</p>
          </div>
          {edit && (
            <form action={deleteNoteAction}>
              <input type="hidden" name="note" value={n.id} />
              <ConfirmSubmit message="Delete this note?">DELETE</ConfirmSubmit>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One member's coaching, in tabs: the current pair's problem set, goals and
 * private notes, and the pairs before it. The member, their current coach and
 * managers see it (the member never sees notes); a past coach sees only the
 * pairs they coached, read-only; anyone else gets a 404 (coachingAccess).
 * ?tab=set|goals|notes|history.
 */
export default async function TraineePage({ params, searchParams }: PageProps<"/coach/[handle]">) {
  const me = await requireUser();
  const trainee = await memberForPage(decodeURIComponent((await params).handle));
  const access = trainee && (await coachingAccess(me, trainee.id));
  if (!trainee || !access) notFound();
  const pair = access.current;
  const edit = access.role === "coach";
  const tabs: Tab[] = access.role === "past" ? ["history"] : access.role === "self" ? ["set", "goals", "history"] : [...TABS];
  const asked = (await searchParams).tab as Tab;
  const tab: Tab = tabs.includes(asked) ? asked : tabs[0];
  const past = access.pairs.filter((p) => p.endedAt);
  const [set, goalList, notes, history, now] = await Promise.all([
    pair && tab === "set" ? problemSet(pair.id, trainee.id) : [],
    pair && tab === "goals" ? goals(pair.id, trainee.id) : [],
    pair && tab === "notes" ? notesFor(access, pair.id) : null,
    tab === "history"
      ? Promise.all(past.map(async (p) => ({ pair: p, set: await problemSet(p.id, trainee.id), goals: await goals(p.id, trainee.id), notes: await notesFor(access, p.id) })))
      : [],
    serverNow().then((t) => new Date(t)),
  ]);
  const sum = assignmentSummary(set, now);
  const href = (t: Tab) => `/coach/${encodeURIComponent(trainee.handle)}?tab=${t}`;
  const LABELS: Record<Tab, { icon: string; label: string }> = {
    set: { icon: "📋", label: "PROBLEM SET" },
    goals: { icon: "🎯", label: "GOALS" },
    notes: { icon: "🔒", label: "NOTES" },
    history: { icon: "🕘", label: "HISTORY" },
  };
  const noCoach = empty(`no coach right now${access.role === "self" ? ": join the pool on the coaching page." : "."}`);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
              COACHING <Handle handle={trainee.handle} rating={trainee.rating} />
            </h1>
            <p className="font-term text-xl text-acm-dark">
              &gt; {access.role === "self" ? "your problem set from your coach." : access.role === "coach" ? "your trainee: pick their problems and watch them tick off." : access.role === "past" ? "you coached them before: your time together, read-only." : "their coaching, as the head of training sees it."}
            </p>
          </div>
        </div>
        <Link href="/coach" className="btn btn-ghost">◀ COACHING</Link>
      </div>

      {tabs.length > 1 && <Tabs label="Coaching" tabs={tabs.map((t) => ({ href: href(t), ...LABELS[t], current: t === tab }))} />}

      {tab === "set" && (
        <Window title={pair ? `PROBLEM_SET (${sum.done}/${sum.total} DONE${sum.overdue ? ` · ${sum.overdue} OVERDUE` : ""})` : "PROBLEM_SET.EXE"}>
          {pair ? (
            <div className="space-y-4">
              {edit && <AssignForm pair={pair.id} />}
              <SetList set={set} now={now} edit={edit} />
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "goals" && (
        <Window title={pair ? `GOALS (${goalList.length})` : "GOALS.EXE"}>
          {pair ? (
            <div className="space-y-4">
              {edit && <GoalForm pair={pair.id} />}
              <GoalList list={goalList} ratingNow={trainee.rating} now={now} edit={edit} />
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "notes" && (
        <Window title="PRIVATE_NOTES.EXE">
          {pair && notes ? (
            <div className="space-y-4">
              {edit && <NoteForm pair={pair.id} />}
              <NoteList list={notes} edit={edit} />
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "history" &&
        (history.length === 0 ? (
          <Window title="HISTORY.EXE">{empty("no past coaches yet.")}</Window>
        ) : (
          history.map((h) => (
            <Window key={h.pair.id} title={`${h.pair.coachHandle ?? "DELETED MEMBER"} · ${fullDateFmt.format(h.pair.startedAt)} – ${fullDateFmt.format(h.pair.endedAt!)}`}>
              <div className="space-y-4">
                <p className="text-sm">
                  Coached by {h.pair.coachHandle ? <Handle handle={h.pair.coachHandle} rating={h.pair.coachRating} /> : "a deleted member"}.
                </p>
                <h2 className="label">Problem set</h2>
                <SetList set={h.set} now={now} edit={false} />
                <h2 className="label">Goals</h2>
                <GoalList list={h.goals} ratingNow={trainee.rating} now={now} edit={false} />
                {h.notes && (
                  <>
                    <h2 className="label">Notes</h2>
                    <NoteList list={h.notes} edit={false} />
                  </>
                )}
              </div>
            </Window>
          ))
        ))}
    </div>
  );
}
