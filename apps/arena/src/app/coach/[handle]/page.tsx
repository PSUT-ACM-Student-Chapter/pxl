import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DifficultyChart } from "@/components/DifficultyChart";
import { agoShort, dateTimeFmt, dateTimeSecFmt, dayMonthFmt, fullDateFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Heatmap } from "@/components/Heatmap";
import { Meter } from "@/components/Meter";
import { monthLabel } from "@/components/MonthNav";
import { ProfileRefresher } from "@/components/ProfileRefresher";
import { Pxl } from "@/components/Pxl";
import { RatingChart } from "@/components/RatingChart";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { PAIR_MENU as MENU } from "@/components/sections";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Tabs } from "@/components/Tabs";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { activity, assignmentState, chartRows, type ChartBy, type ChartCount, type ChartItem, FRAME_LABELS, FRAMES, type Frame, frameNumbers, frameWindow, assignmentSummary, sessionTotal, solveTimeByRating, type AssignmentState, blockState, byBlock, goalProgress, roadmap, submissionUrl, assignmentUrl, type RuleName, type RuleNumbers, type RuleResult } from "@/lib/coach-stats";
import { chartData, charts } from "@/lib/coach-charts";
import { feedbackFor, notebook } from "@/lib/coach-notebook";
import { pairSessions, runningSession } from "@/lib/coach-sessions";
import { topics } from "@/lib/coach-topics";
import { cleanText, quoteText } from "@/lib/user-text";
import { blocks, coachingAccess, goals, hintsFor, memberForPage, notesFor, problemSet, ruleResults, trackerData, traineeHints, unsolvedTries } from "@/lib/coaching";
import { getNotifyConfig, previewAudienceReach } from "@/lib/notify";
import { getReminderRulesForScope } from "@/lib/reminders";
import { dayKey } from "@/lib/scoring";
import { ConfirmSubmit } from "../../training/forms";
import { deleteGoalAction, deleteNoteAction, openHintAction, startAssignmentAction, tickGoalAction } from "../actions";
import { AssignForm, AssignListForm, AssignSuggestion, CheckNow, FeedbackForm, GoalForm, NoteForm, RuleForm } from "../forms";
import { BlockHeading, BlockPlan, MoveTo } from "./blocks";
import { CoachProblemsEditor, HideRatingsScope } from "./CoachProblemsEditor";
import { Bars, Dashboard } from "./dashboard";
import { FeedbackList, Notebook } from "./notebook";
import { type Running, type Session, SessionClock, SessionControl, StillThere, StopButton } from "./sessions";
import { SessionLog, TopicPlan } from "./topics";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATE_BADGE: Record<AssignmentState, { label: string; className: string }> = {
  done: { label: "✓ DONE", className: "bg-phosphor" },
  open: { label: "TO DO", className: "bg-surface" },
  overdue: { label: "OVERDUE", className: "bg-signal text-white" },
};

// The only list of the tabs is PAIR_MENU, so none can miss the menu.
type Tab = (typeof MENU)[number]["items"][number]["id"];
const TABS: Tab[] = MENU.flatMap((g) => g.items.map((i) => i.id));

type Assignment = Awaited<ReturnType<typeof problemSet>>[number];
// The coach's and managers' hints have their text; the trainee's only once opened.
type Hint = Awaited<ReturnType<typeof traineeHints>>[number];
type Feedback = NonNullable<Awaited<ReturnType<typeof feedbackFor>>>[number];

/** An assignment's started hints: when each unlocks and whether it was opened; the trainee (`self`) gets START and OPEN. */
function HintList({ a, hints, self }: { a: Assignment; hints: Hint[]; self: boolean }) {
  if (!a.startedAt) {
    if (!self) return <p className="text-ink/70">{hints.length} hint{hints.length === 1 ? "" : "s"}, not started.</p>;
    return a.solvedAt ? null : (
      <form action={startAssignmentAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="assignment" value={a.id} />
        <button className="chip">▶ START</button>
        <span className="text-ink/70">
          {hints.length} hint{hints.length === 1 ? "" : "s"} from your coach, unlocking over time once you start.
        </span>
      </form>
    );
  }
  return (
    <ul className="space-y-1">
      <li className="text-ink/70">Started {dateTimeFmt.format(a.startedAt)}.</li>
      {hints.map((h) => (
        <li key={h.id} className="flex flex-wrap items-start gap-2">
          <span className="label">Hint {h.position}</span>
          {h.body !== null && <UserText className="min-w-0 flex-1 whitespace-pre-wrap" text={h.body} />}
          <span className="text-ink/70">
            {!h.unlocked
              ? `unlocks ${dateTimeSecFmt.format(h.unlocksAt!)}`
              : h.openedAt
                ? `opened ${dateTimeFmt.format(h.openedAt)}`
                : !self && "unlocked, not opened"}
          </span>
          {self && h.unlocked && !h.openedAt && (
            <form action={openHintAction}>
              <input type="hidden" name="hint" value={h.id} />
              <button className="chip">OPEN</button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

const RESULT_BADGE: Record<RuleResult, { label: string; className: string }> = {
  pass: { label: "✓ PASS", className: "bg-phosphor" },
  open: { label: "OPEN", className: "bg-surface" },
  fail: { label: "FAIL", className: "bg-signal text-white" },
  none: { label: "NOT JUDGED", className: "bg-surface text-ink/70" },
};
const RULE_LABELS: Record<RuleName, string> = { stretch: "STRETCH", minimum: "BARE MINIMUM" };
const plus = (n: number) => (n < 0 ? `peak − ${-n}` : n ? `peak + ${n}` : "their peak");

/** A rule in a sentence, with its numbers. */
function ruleText(r: RuleNumbers & { rule: RuleName }) {
  const within = `within ${r.days} day${r.days === 1 ? "" : "s"} of the contest`;
  return r.rule === "stretch"
    ? `Solve at least ${r.count} problem${r.count === 1 ? "" : "s"} from each contest rated ${plus(r.offset)} or more, ${within}.`
    : `Solve every problem from each contest they submitted to during it and rated up to ${plus(r.offset)}, ${within}.`;
}
type Linked = { key: string; rating: number | null; inTime?: boolean; solvedAt?: Date | null };

/** A contest's problems as links with their ratings; `marks` adds ✓, ✓ late or ✗. */
function ProblemLinks({ list, marks = false }: { list: Linked[]; marks?: boolean }) {
  return list.map((p, i) => (
    <span key={p.key}>
      {i > 0 && " · "}
      <a href={problemUrl(p.key)} target="_blank" rel="noreferrer" className="hover:underline">
        {p.key.replace("-", "")}
      </a>{" "}
      {p.rating ?? "not rated yet"}
      {marks && (p.inTime ? " ✓" : p.solvedAt ? " ✓ late" : " ✗")}
    </span>
  ));
}
type Goal = Awaited<ReturnType<typeof goals>>[number];
type Block = Awaited<ReturnType<typeof blocks>>[number];
type Note = NonNullable<Awaited<ReturnType<typeof notesFor>>>[number];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x)}`;
/** " (+3)": how far a number moved from the period before, or nothing when either side has none. */
const delta = (now: number | null, before: number | null, show: (x: number) => string | number = (x) => x) =>
  now === null || before === null ? "" : ` (${now >= before ? "+" : "−"}${show(Math.abs(now - before))})`;

const empty = (text: string) => <p className="font-term text-xl text-ink/70">&gt; {text}</p>;

/**
 * A pair's read-only problem set (trainee, manager, NEXT, and HISTORY views)
 * with its `hints` (the trainee's own view if `self`), accepted submission,
 * `feedback`, and study session controls/logs. Coach editing uses CoachProblemsEditor.
 */
function SetList({ set, now, hints = [], feedback = [], self = false, running = null, sessions = [], none = "nothing assigned yet." }: { set: Assignment[]; now: Date; hints?: Hint[]; feedback?: Feedback[]; self?: boolean; running?: Running; sessions?: Session[]; none?: string }) {
  if (!set.length) return empty(none);
  return (
    <ul className="divide-y-2 divide-ink/10">
      {set.map((a) => {
        const state = STATE_BADGE[assignmentState(a, now)];
        const mine = hints.filter((h) => h.assignmentId === a.id);
        const said = feedback.filter((f) => f.assignmentId === a.id);
        const sub = submissionUrl(a.problemKey, a.submissionId, a.groupCode);
        return (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
            <span className={`${badge} ${state.className}`}>{state.label}</span>
            <div className="min-w-0 flex-1">
              <a href={assignmentUrl(a)} target="_blank" rel="noreferrer" className="hover:underline">
                {a.problemKey.replace("-", "")} · <UserText as="span" text={a.name} />
              </a>
              {a.groupCode && (
                <>
                  {" "}
                  (
                  <a href={`https://codeforces.com/group/${a.groupCode}`} target="_blank" rel="noreferrer" className="underline">
                    join group ↗
                  </a>
                  )
                </>
              )}
              {a.rating && <span className="text-ink/70 group-data-[hide-ratings=1]/ratings:hidden"> · {a.rating}</span>}
              {a.dueAt && <span className="text-ink/70"> · due {dateTimeFmt.format(a.dueAt)}</span>}
              {a.groupCode && (
                <p className="text-xs text-ink/70">
                  Join the group first, or the problem won&apos;t open. Link your Codeforces API key in{" "}
                  <Link href="/me" className="underline">
                    Settings
                  </Link>{" "}
                  so it ticks off when you solve it.
                </p>
              )}
              {a.note && <UserText className="text-ink/80" text={a.note} />}
              <SessionLog list={sessions.filter((s) => s.assignmentId === a.id)} now={now} />
              {mine.length > 0 && <HintList a={a} hints={mine} self={self} />}
              {sub && (
                <a href={sub} target="_blank" rel="noreferrer" className="block text-ink/80 hover:underline">
                  Accepted submission ↗
                </a>
              )}
              <FeedbackList list={said} edit={false} bare />
            </div>
            {!a.solvedAt && <SessionControl what="assignment" id={a.id} running={running} self={self} serverNow={now.getTime()} />}
          </li>
        );
      })}
    </ul>
  );
}

/** A pair's goals with their progress; `edit` gives the current coach TICK, DELETE and MOVE between the pair's blocks (`move`). */
function GoalList({ list, ratingNow, now, edit, move = [], none = "no goals yet." }: { list: Goal[]; ratingNow: number | null; now: Date; edit: boolean; move?: Block[]; none?: string }) {
  if (!list.length) return empty(none);
  return (
    <ul className="space-y-3">
      {list.map((g) => {
        const p = goalProgress(g, { ratingThen: g.ratingThen, ratingNow, solvesSince: g.solvesSince });
        const late = !p.done && g.dueAt && g.dueAt <= now;
        return (
          <li key={g.id} className="flex flex-wrap items-end gap-2 text-sm">
            <div className="min-w-0 flex-1">
              <Meter label={`${p.done ? "✓ " : ""}${cleanText(g.title)}`} value={Math.round(p.fraction * 100)} max={100} color={late ? "bg-signal" : "bg-phosphor"}>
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
            {edit && <MoveTo what="goal" id={g.id} current={g.blockId} list={move} />}
            {edit && (
              <form action={deleteGoalAction}>
                <input type="hidden" name="goal" value={g.id} />
                <ConfirmSubmit message={`Delete the goal ${quoteText(g.title)}?`}>DELETE</ConfirmSubmit>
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
            <UserText className="whitespace-pre-wrap" text={n.body} />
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
 * private notes, the trainee's numbers, learning plan and notebook, and the pairs before it. The member, their current coach and
 * managers see it (the member never sees notes); a past coach sees only the
 * pairs they coached, read-only; anyone else gets a 404 (coachingAccess).
 * It opens on NEXT: what the trainee does next.
 * ?tab=next|overview|set|goals|rules|topics|notebook|notes|dashboard|history; the overview
 * also takes ?frame=7d|30d|90d|pair|block|custom (with ?from=&to= dates).
 */
export default async function TraineePage({ params, searchParams }: PageProps<"/coach/[handle]">) {
  const me = await requireUser();
  const trainee = await memberForPage(decodeURIComponent((await params).handle));
  const access = trainee && (await coachingAccess(me, trainee.id));
  if (!trainee || !access) notFound();
  const pair = access.current;
  const edit = access.role === "coach";
  const tabs: Tab[] = access.role === "past" ? ["history"] : TABS.filter((t) => t !== "notes" || access.role !== "self");
  const query = await searchParams;
  const asked = query.tab as Tab;
  const tab: Tab = tabs.includes(asked) ? asked : tabs[0];
  const past = access.pairs.filter((p) => p.endedAt);
  const [set, goalList, notes, history, tracker, blockList, topicList, noteBook, feedback, chartList, now] = await Promise.all([
    pair && (tab === "set" || tab === "next" || tab === "dashboard") ? problemSet(pair.id, trainee.id) : [],
    pair && tab === "goals" ? goals(pair.id, trainee.id) : [],
    pair && tab === "notes" ? notesFor(access, pair.id) : null,
    tab === "history"
      ? Promise.all(past.map(async (p) => ({ pair: p, set: await problemSet(p.id, trainee.id), goals: await goals(p.id, trainee.id), topics: await topics(p.id), notes: await notesFor(access, p.id), feedback: (await feedbackFor(access, p.id)) ?? [] })))
      : [],
    tab === "overview" || tab === "set" ? trackerData(trainee.id) : null,
    pair && (tab === "set" || tab === "goals" || tab === "next" || tab === "overview" || tab === "dashboard") ? blocks(pair.id) : [],
    pair && (tab === "topics" || (tab === "set" && edit)) ? topics(pair.id) : [],
    tab === "notebook" ? notebook(access, trainee.id) : null,
    pair && (tab === "notebook" || tab === "set") ? feedbackFor(access, pair.id) : null,
    pair && tab === "dashboard" ? charts(pair.id) : [],
    serverNow().then((t) => new Date(t)),
  ]);
  const hintIds = pair && (tab === "set" || tab === "next") ? set.map((a) => a.id) : [];
  const hints = access.role === "self" ? await traineeHints(hintIds) : await hintsFor(hintIds);
  const ruleList = pair && (tab === "rules" || tab === "next") ? await ruleResults(pair.id, trainee.id, now) : [];
  const reminderRulesMap = pair && edit && tab === "rules" ? await getReminderRulesForScope(pair.id) : null;
  const [traineeReach, notifyGlobal] =
    pair && edit && (tab === "goals" || tab === "set" || tab === "topics")
      ? await Promise.all([previewAudienceReach([trainee.id], { category: "coaching" }), getNotifyConfig()])
      : [null, null];
  const act = tracker && tab === "overview" ? activity(tracker.list, now) : null;
  const tries = pair && edit && tab === "set" ? await unsolvedTries(trainee.id, pair.id) : [];
  const sum = assignmentSummary(set, now);
  const road = pair && tab === "next" ? roadmap({ blocks: blockList, set, rules: ruleList }, now) : null;
  const running = pair && (tab === "next" || tab === "set" || tab === "topics") ? await runningSession(pair.id) : null;
  // Study time: per problem and topic item for the coach and managers; DASHBOARD's time to solve for everyone who sees it.
  const sessionList = pair && ((access.role !== "self" && (tab === "set" || tab === "topics")) || tab === "dashboard") ? await pairSessions(pair.id) : [];
  const shownSessions = access.role === "self" ? [] : sessionList;
  const solveTimes = tab === "dashboard" ? solveTimeByRating(set.filter((a) => a.solvedAt).map((a) => ({ rating: a.rating, ms: sessionTotal(sessionList.filter((s) => s.assignmentId === a.id), now) }))) : [];
  // Blocks: each one's state today, the open ones new problems and goals can go into (the active one first picked).
  const today = dayKey(now);
  const states = new Map(blockList.map((b) => [b.id, blockState(b, today)]));
  const open = blockList.filter((b) => states.get(b.id) !== "past");
  // OVERVIEW's time frame; one that doesn't apply (no coach, no active block, bad dates) shows the last 30 days.
  const frame = FRAMES.find((f) => f === query.frame) ?? "30d";
  const asText = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const activeBlock = blockList.find((b) => states.get(b.id) === "active");
  const framed = frameWindow(frame, now, { pairStart: pair?.startedAt, block: activeBlock, from: asText(query.from), to: asText(query.to) });
  const win = framed ?? frameWindow("30d", now, {})!;
  const span = (from: Date, to: Date) => `${fullDateFmt.format(from)} – ${fullDateFmt.format(new Date(to.getTime() - 1))}`;
  const nums = tracker && tab === "overview" ? { now: frameNumbers(tracker.list, tracker.history, win.from, win.to), before: frameNumbers(tracker.list, tracker.history, win.prevFrom, win.from) } : null;
  // DASHBOARD: each chart over its own frame, from one load since the earliest of them.
  const chartWins = chartList.map((c) => ({ c, win: frameWindow(c.frame, now, { pairStart: pair?.startedAt, block: activeBlock }) }));
  const since = Math.min(...chartWins.map((x) => x.win?.from.getTime() ?? Infinity));
  const data = since < Infinity ? await chartData(trainee.id, new Date(since)) : null;
  const within = (list: ChartItem[], w: { from: Date; to: Date }) => list.filter((s) => s.at >= w.from && s.at < w.to);
  const saved = chartWins.map(({ c, win }) => ({
    id: c.id,
    count: c.count as ChartCount,
    by: c.by as ChartBy,
    frame: c.frame as Frame,
    span: win && span(win.from, win.to),
    rows: win && data ? chartRows(c.count as ChartCount, c.by as ChartBy, { submissions: within(data.submissions, win), solves: within(data.solves, win) }) : [],
  }));
  const choice = { blocks: open.map((b) => ({ id: b.id, name: b.name })), picked: open.find((b) => states.get(b.id) === "active")?.id ?? null };
  const grouped = <T extends { blockId: string | null }>(items: T[], render: (items: T[], none: string, blockId: string | null) => React.ReactNode) =>
    byBlock(items, blockList, today).map((g) => (
      <div key={g.block?.id ?? "none"} className="space-y-1">
        {blockList.length > 0 && <BlockHeading block={g.block} state={g.state} />}
        {render(g.items, blockList.length ? "nothing here yet." : "", g.block?.id ?? null)}
      </div>
    ));
  const href = (t: Tab) => `/coach/${encodeURIComponent(trainee.handle)}?tab=${t}`;
  // The tabs as a SideMenu (like /admin), grouped; only the ones this viewer has.
  const menu: MenuGroup[] = MENU.map((g) => ({ title: g.title, items: g.items.filter((s) => tabs.includes(s.id)) })).filter((g) => g.items.length);
  const items = menu.flatMap((g) => g.items);
  // Fresh Codeforces data for whoever works with the trainee (a hidden trainee's data only refreshes for themselves).
  const fresh = access.role === "self" || (access.role !== "past" && !trainee.hidden);
  const stale = !trainee.syncedAt || now.getTime() - trainee.syncedAt.getTime() > 5 * 60_000;
  const noCoach = empty(`no coach right now${access.role === "self" ? ": join the pool on the coaching page." : "."}`);

  const body = (
    <>
      {tab === "next" && (
        <Window title="NEXT.EXE">
          {road ? (
            <div className="space-y-4">
              {running && (
                <div className="flex flex-wrap items-center gap-2 border-2 border-line bg-amber/30 p-2 text-sm">
                  <span className="label">Studying now</span>
                  <span className="min-w-0 flex-1">
                    <UserText as="span" text={running.name} />
                  </span>
                  <SessionClock startedAt={running.startedAt} serverNow={now.getTime()} />
                  <StillThere running={running} self={access.role === "self"} />
                  {access.role === "self" && <StopButton />}
                </div>
              )}
              {road.active && (
                <div className="space-y-1">
                  <BlockHeading block={road.active.block} state="active" />
                  <Meter label={`${road.active.daysLeft} day${road.active.daysLeft === 1 ? "" : "s"} left`} value={road.active.done} max={road.active.total}>
                    {road.active.done}/{road.active.total} problems done
                  </Meter>
                </div>
              )}
              {(road.overdue.length > 0 || road.next) && (
                <HideRatingsScope>
                  {road.overdue.length > 0 && (
                    <div className="space-y-1">
                      <h2 className="label">Overdue</h2>
                      <SetList set={road.overdue} now={now} hints={hints} self={access.role === "self"} running={running} />
                    </div>
                  )}
                  {road.next && (
                    <div className="space-y-1">
                      <h2 className="label">Next problem</h2>
                      <SetList set={[road.next]} now={now} hints={hints} self={access.role === "self"} running={running} />
                    </div>
                  )}
                </HideRatingsScope>
              )}
              {road.windows.length > 0 && (
                <div className="space-y-1">
                  <h2 className="label">Open rule windows</h2>
                  <ul className="divide-y-2 divide-ink/10">
                    {road.windows.map((w) => (
                      <li key={`${w.rule}-${w.contestId}`} className="space-y-1 py-1.5 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`${badge} bg-surface`}>{RULE_LABELS[w.rule]}</span>
                          <span className="min-w-0 flex-1">{w.name}</span>
                          <span className="text-ink/70">until {dateTimeFmt.format(w.deadline)}</span>
                        </div>
                        <p className="text-ink/80">
                          {w.rule === "stretch" ? `Solve ${w.left} more rated ${w.bar} or more: ` : "Upsolve: "}
                          {w.problems.some((p) => !p.inTime) ? <ProblemLinks list={w.problems.filter((p) => !p.inTime)} /> : "none rated that high yet."}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {road.upcoming && (
                <div className="space-y-1">
                  <h2 className="label">Next block</h2>
                  <BlockHeading block={road.upcoming} state="upcoming" />
                </div>
              )}
              {!road.active && !road.overdue.length && !road.next && !road.windows.length && !road.upcoming &&
                empty(`nothing open${access.role === "self" ? ": ask your coach for problems." : edit ? ": give them problems on PROBLEM SET." : "."}`)}
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {act && tracker && nums && (
        <>
          <Window title="AT_A_GLANCE.EXE">
            <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="tab" value="overview" />
              <div>
                <label htmlFor="frame" className="label block">Time frame</label>
                <select id="frame" name="frame" defaultValue={frame} className="field mt-1 w-auto">
                  {FRAMES.map((f) => <option key={f} value={f}>{FRAME_LABELS[f]}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="frame-from" className="label block">From (custom)</label>
                <input id="frame-from" type="date" name="from" defaultValue={asText(query.from)} className="field mt-1 w-auto" />
              </div>
              <div>
                <label htmlFor="frame-to" className="label block">To</label>
                <input id="frame-to" type="date" name="to" defaultValue={asText(query.to)} className="field mt-1 w-auto" />
              </div>
              <button className="btn !py-2">SHOW</button>
            </form>
            <p className="mb-3 font-term text-lg text-ink/75">
              {framed ? "" : `> no ${frame === "pair" ? "coach yet" : frame === "block" ? "active block" : "valid dates"}: showing the last 30 days. `}
              &gt; {span(win.from, win.to)}, against {span(win.prevFrom, win.from)} (+/−).
            </p>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {[
                ["Rating", trainee.rating ?? "unrated", null],
                ["Since the last solve", act.daysSinceLast === null ? "never solved" : act.daysSinceLast === 0 ? "today" : `${act.daysSinceLast} day${act.daysSinceLast === 1 ? "" : "s"}`, null],
                ["Rating change", nums.now.ratingChange === null ? "no contests" : signed(nums.now.ratingChange), `${nums.before.ratingChange === null ? "no contests" : signed(nums.before.ratingChange)}${delta(nums.now.ratingChange, nums.before.ratingChange)}`],
                ["Solves", nums.now.solves, `${nums.before.solves}${delta(nums.now.solves, nums.before.solves)}`],
                ["Average solved rating", nums.now.avg ?? "–", `${nums.before.avg ?? "–"}${delta(nums.now.avg, nums.before.avg)}`],
                ["Needed help", nums.now.helpShare === null ? "no solves" : pct(nums.now.helpShare), `${nums.before.helpShare === null ? "no solves" : pct(nums.before.helpShare)}${delta(nums.now.helpShare === null ? null : Math.round(nums.now.helpShare * 100), nums.before.helpShare === null ? null : Math.round(nums.before.helpShare * 100), (x) => `${x}%`)}`],
              ].map(([k, v, before]) => (
                <div key={k} className="border-2 border-line bg-surface p-2">
                  <dt className="label">{k}</dt>
                  <dd className="font-term text-2xl">{v}</dd>
                  {before !== null && <dd className="text-xs text-ink/70">before: {before}</dd>}
                </div>
              ))}
            </dl>
          </Window>
          <Window title="RATING.LOG">
            {tracker.history.length ? (
              <RatingChart history={tracker.history.map((h) => ({ at: h.at.toISOString(), newRating: h.newRating, oldRating: h.oldRating, contestName: h.contestName, contestId: h.contestId, rank: h.rank }))} />
            ) : (
              empty("no rated contests yet.")
            )}
          </Window>
          <Window title="SOLVES_PER_WEEK (12 WEEKS)">
            <Bars label="Solves per week" items={act.weeks.map((w) => ({ label: w.week.slice(5), value: w.count, title: `week of ${w.week}: ${w.count}` }))} />
          </Window>
          <Window title="AVERAGE_PROBLEM_RATING (6 MONTHS)">
            <ul className="divide-y-2 divide-ink/10 text-sm">
              {act.months.map((m) => (
                <li key={m.month} className="flex justify-between gap-2 py-1">
                  <span>{monthLabel(m.month)}</span>
                  <span className="font-term text-lg">{m.avg ?? "–"} · {m.count} solve{m.count === 1 ? "" : "s"}</span>
                </li>
              ))}
            </ul>
          </Window>
          <Window title="ACTIVITY.MAP">
            <Heatmap perDay={act.perDay} />
          </Window>
          <Window title="DIFFICULTY.DAT">
            <DifficultyChart buckets={act.buckets} unrated={act.unrated} />
          </Window>
        </>
      )}

      {tab === "topics" && (
        <Window title={pair ? `LEARNING_PLAN (${topicList.length})` : "LEARNING_PLAN.EXE"}>
          {pair ? (
            <TopicPlan
              pairId={pair.id}
              list={topicList}
              status={access.role === "self" || edit}
              edit={edit}
              self={access.role === "self"}
              running={running}
              sessions={shownSessions}
              now={now}
              traineeReach={traineeReach}
              discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
            />
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "set" && pair && (
        <Window title={`TRAINING_BLOCKS (${blockList.length})`}>
          <BlockPlan
            pairId={pair.id}
            list={blockList}
            states={states}
            data={{ set, solves: tracker?.list ?? [], history: tracker?.history ?? [] }}
            now={now}
            edit={edit}
            traineeReach={traineeReach}
            discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
          />
        </Window>
      )}

      {tab === "set" && (
        <Window title={pair ? `PROBLEM_SET (${sum.done}/${sum.total} DONE${sum.overdue ? ` · ${sum.overdue} OVERDUE` : ""})` : "PROBLEM_SET.EXE"}>
          {pair ? (
            <div className="space-y-4">
              {fresh && access.role !== "manager" && <CheckNow handle={trainee.handle} synced={trainee.syncedAt ? agoShort(trainee.syncedAt, now) : "never"} />}
              {edit && <AssignForm pair={pair.id} choice={choice} topics={topicList} />}
              {edit && (
                <details>
                  <summary className="cursor-pointer text-sm">Paste a list of problems</summary>
                  <div className="mt-2">
                    <AssignListForm pair={pair.id} choice={choice} topics={topicList} />
                  </div>
                </details>
              )}
              {tries.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm">Their unsolved tries ({tries.length})</summary>
                  <ul className="mt-1 divide-y-2 divide-ink/10">
                    {tries.map((t) => (
                      <li key={t.key} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                        <a href={problemUrl(t.key)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">
                          {t.key.replace("-", "")} · {t.name}
                          {t.rating && ` · ${t.rating}`}
                        </a>
                        <span className="text-ink/70">
                          {t.wrong} wrong · {dayMonthFmt.format(t.firstAt)}
                        </span>
                        <AssignSuggestion pair={pair.id} problem={t.key} block={choice.picked} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <HideRatingsScope>
                {grouped(set, (items, none, blockId) =>
                  edit ? (
                    <CoachProblemsEditor
                      pairId={pair.id}
                      blockId={blockId}
                      set={items}
                      nowMs={now.getTime()}
                      move={blockList}
                      plan={topicList}
                      hints={hints}
                      feedback={feedback ?? []}
                      running={running}
                      sessions={shownSessions}
                      none={none || undefined}
                    />
                  ) : (
                    <SetList set={items} now={now} hints={hints} feedback={feedback ?? []} self={access.role === "self"} running={running} sessions={shownSessions} none={none || undefined} />
                  ),
                )}
              </HideRatingsScope>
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
              {edit && (
                <GoalForm
                  pair={pair.id}
                  choice={choice}
                  traineeReach={traineeReach}
                  discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
                />
              )}
              {grouped(goalList, (items, none) => <GoalList list={items} ratingNow={trainee.rating} now={now} edit={edit} move={blockList} none={none || undefined} />)}
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "rules" && (
        <Window title="TRAINING_RULES.EXE">
          {pair ? (
            <div className="space-y-4">
              <p className="text-xs text-ink/75">
                Checked after every contest they take part in (rated or not), against their peak rating before it (at least 800). Problems without a rating yet don&apos;t count. Switching a rule on or changing its numbers counts contests from then on.
              </p>
              {ruleList.map((r) => (
                <div key={r.rule} className="space-y-2 border-t-2 border-ink/10 pt-3">
                  <h2 className="label">
                    {RULE_LABELS[r.rule]} · {r.onSince ? `ON SINCE ${fullDateFmt.format(r.onSince).toUpperCase()}` : "OFF"}
                  </h2>
                  <p className="text-sm">{ruleText(r)}</p>
                  {r.onSince &&
                    (r.contests.length === 0 ? (
                      empty("no contests since it was switched on.")
                    ) : (
                      <ul className="divide-y-2 divide-ink/10">
                        {r.contests.map((c) => (
                          <li key={c.contestId} className="space-y-1 py-1.5 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`${badge} ${RESULT_BADGE[c.result].className}`}>{RESULT_BADGE[c.result].label}</span>
                              <span className="min-w-0 flex-1">{c.name}</span>
                              <span className="text-ink/70">
                                bar {c.bar} · {c.result === "none" ? "nothing in it is that hard" : `${c.deadline > now ? "until" : "closed"} ${dateTimeFmt.format(c.deadline)}`}
                              </span>
                            </div>
                            <p className="text-ink/80">
                              {c.problems.length === 0
                                ? r.rule === "stretch"
                                  ? "No problem in it is rated that high."
                                  : "Nothing they tried during it is at or below the bar."
                                : <ProblemLinks list={c.problems} marks />}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ))}
                  {edit && <RuleForm pair={pair.id} rule={{ ...r, on: Boolean(r.onSince) }} />}
                </div>
              ))}
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "rules" && pair && edit && reminderRulesMap && (
        <Window title="SMART_REMINDERS.AUTO">
          <div className="space-y-3">
            <p className="text-sm text-ink/80">
              Automatic, cooldown-protected nudges for your trainee when problems in an active block are still unsolved or they&apos;ve been quiet.
            </p>
            <ReminderRuleForm
              kind="coach_block_unsolved"
              scopeId={pair.id}
              initial={reminderRulesMap.get("coach_block_unsolved")}
            />
            <ReminderRuleForm
              kind="coach_inactive"
              scopeId={pair.id}
              initial={reminderRulesMap.get("coach_inactive")}
            />
          </div>
        </Window>
      )}

      {tab === "notebook" && pair && feedback && (
        <Window title={`COACH_FEEDBACK (${feedback.length})`}>
          <div className="space-y-4">
            {edit && <FeedbackForm pair={pair.id} />}
            <FeedbackList list={feedback} edit={edit} />
          </div>
        </Window>
      )}
      {tab === "notebook" && noteBook && <Notebook list={noteBook} edit={access.role === "self"} handle={trainee.handle} />}

      {tab === "dashboard" && (
        <>
          {pair && (
            <Window title="TIME_TO_SOLVE.EXE">
              {solveTimes.length ? (
                <Bars
                  label="Median study minutes per solved problem, by rating"
                  items={solveTimes.map((r) => ({ label: String(r.band), value: r.minutes, title: `${r.band}: median ${r.minutes} min over ${r.n} solved problem${r.n === 1 ? "" : "s"}` }))}
                />
              ) : (
                empty("no solved problems with study sessions yet.")
              )}
              <p className="mt-2 text-xs text-ink/70">Median minutes of study sessions per solved problem, in bands of 100 rating.</p>
            </Window>
          )}
          <Window title={`DASHBOARD (${saved.length})`}>{pair ? <Dashboard pairId={pair.id} list={saved} edit={edit} /> : noCoach}</Window>
        </>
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
                <SetList set={h.set} now={now} feedback={h.feedback} />
                <h2 className="label">Goals</h2>
                <GoalList list={h.goals} ratingNow={trainee.rating} now={now} edit={false} />
                <h2 className="label">Learning plan</h2>
                <TopicPlan pairId={h.pair.id} list={h.topics} status={false} edit={false} />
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
    </>
  );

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

      {fresh && <ProfileRefresher handle={trainee.handle} stale={stale} />}

      {tabs.length > 1 ? (
        // Wide screens: the SideMenu. Phones: one sideways row of tabs, so the content isn't pushed under ten buttons.
        <WithSideMenu
          menu={
            <div className="hidden lg:block">
              <SideMenu label="Coaching" groups={menu} current={tab} href={(id) => href(id as Tab)} />
            </div>
          }
        >
          <div className="lg:hidden">
            <Tabs label="Coaching" tabs={items.map((t) => ({ href: href(t.id as Tab), icon: t.icon, label: t.label, current: t.id === tab }))} />
          </div>
          {body}
        </WithSideMenu>
      ) : (
        body
      )}
    </div>
  );
}
