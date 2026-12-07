import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DifficultyChart } from "@/components/DifficultyChart";
import { agoShort, dateTimeFmt, dateTimeSecFmt, dayMonthFmt, fullDateFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { RatingHeatmap } from "@/components/RatingHeatmap";
import { Meter } from "@/components/Meter";
import { monthLabel } from "@/components/MonthNav";
import { ProfileRefresher } from "@/components/ProfileRefresher";
import { Pxl } from "@/components/Pxl";
import { RatingChart } from "@/components/RatingChart";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { PAIR_MENU as MENU } from "@/components/sections";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { Tabs } from "@/components/Tabs";
import { TleProgress } from "@/components/TleProgress";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { activity, assignmentState, chartRows, type ChartBy, type ChartCount, type ChartItem, CONTEST_TYPES, FRAME_LABELS, FRAMES, type Frame, frameNumbers, frameWindow, assignmentSummary, isLetterRule, sessionTotal, solveTimeByRating, type AssignmentState, blockState, byBlock, goalProgress, roadmap, submissionUrl, assignmentUrl, type RuleName, type RuleNumbers, type RuleResult, isLink } from "@/lib/coach-stats";
import { chartData, charts } from "@/lib/coach-charts";
import { feedbackFor, notebook } from "@/lib/coach-notebook";
import { pairSessions, runningSession } from "@/lib/coach-sessions";
import { topics } from "@/lib/coach-topics";
import { cleanText, quoteText } from "@/lib/user-text";
import { blocks, coachingAccess, goals, hintsFor, memberForPage, myTrainees, notesFor, problemSet, ruleResults, trackerData, traineeHints, unsolvedTries } from "@/lib/coaching";
import { getNotifyConfig, previewAudienceReach } from "@/lib/notify";
import { getReminderRulesForScope } from "@/lib/reminders";
import { dayKey } from "@/lib/scoring";
import { sheetSummary } from "@/lib/sheet";
import { tleRangeSummary, type TleSummary } from "@/lib/tle-sheet";
import { ConfirmSubmit } from "../../training/forms";
import { deleteGoalAction, deleteNoteAction, markLinkAction, openHintAction, startAssignmentAction, tickGoalAction } from "../actions";
import { CoachNudge } from "../CoachNudges";
import { AssignForm, AssignListForm, AssignSuggestion, CheckNow, FeedbackForm, GoalForm, NoteForm, RuleForm, TopicForm } from "../forms";
import { BlockHeading, BlockPlan, MoveTo, TOPIC_STATUS } from "./blocks";
import { CoachProblemsEditor, HideRatingsScope } from "./CoachProblemsEditor";
import { Bars, Dashboard } from "./dashboard";
import { FeedbackList, Notebook } from "./notebook";
import { PastCoachesHistory } from "./past-history";
import { RuleConformanceCharts, RuleConformanceStrip } from "./rule-charts";
import { type Running, type Session, SessionClock, SessionControl, StillThere, StopButton } from "./sessions";
import { SessionLog, TopicCard, TopicPlan } from "./topics";
import { TraineeSwitcher } from "./trainee-switcher";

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
// Keep old ?tab= URLs working after consolidating 10 tabs into 5.
const TAB_ALIAS: Record<string, Tab> = {
  set: "plan",
  topics: "plan",
  goals: "targets",
  rules: "targets",
  overview: "progress",
  dashboard: "progress",
  history: "progress",
  notebook: "notes",
};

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
        <button className="chip">💡 START HINTS</button>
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

/** A rule in a sentence, with its rating bar or letter target mode. */
function ruleText(r: RuleNumbers & { rule: RuleName }) {
  const within = `within ${r.days} day${r.days === 1 ? "" : "s"} of the contest`;
  if (isLetterRule(r)) {
    return r.rule === "stretch"
      ? `Solve at least ${r.count} problem${r.count === 1 ? "" : "s"} at or past the target letter, ${within}.`
      : `Solve every problem from A up to the target letter, ${within}.`;
  }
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
type Topic = Awaited<ReturnType<typeof topics>>[number];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x)}`;
/** " (+3)": how far a number moved from the period before, or nothing when either side has none. */
const delta = (now: number | null, before: number | null, show: (x: number) => string | number = (x) => x) =>
  now === null || before === null ? "" : ` (${now >= before ? "+" : "−"}${show(Math.abs(now - before))})`;

const empty = (text: string) => <p className="font-term text-xl text-ink/70">&gt; {text}</p>;

/**
 * Read-only / trainee view of a problem set (coaches get <CoachProblemsEditor>).
 */
function SetList({
  set,
  now,
  plan = [],
  hints = [],
  feedback = [],
  self = false,
  running = null,
  sessions = [],
  none = "nothing assigned yet.",
  topicHref,
  showTopic = true,
}: {
  set: Assignment[];
  now: Date;
  plan?: Topic[];
  hints?: Hint[];
  feedback?: Feedback[];
  self?: boolean;
  running?: Running;
  sessions?: Session[];
  none?: string;
  topicHref?: (topicId: string) => string;
  showTopic?: boolean;
}) {
  if (!set.length) return empty(none);
  const topicById = new Map(plan.map((t) => [t.id, t]));
  return (
    <ul className="divide-y-2 divide-ink/10">
      {set.map((a) => {
        const link = isLink(a.problemKey);
        const state = STATE_BADGE[assignmentState(a, now)];
        const mine = hints.filter((h) => h.assignmentId === a.id);
        const said = feedback.filter((f) => f.assignmentId === a.id);
        const sub = submissionUrl(a.problemKey, a.submissionId, a.groupCode);
        const topic = showTopic && a.topicId ? topicById.get(a.topicId) : undefined;
        return (
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
            <span className={`${badge} ${state.className}`}>{state.label}</span>
            <div className="min-w-0 flex-1">
              <a href={assignmentUrl(a)} target="_blank" rel="noreferrer" className="hover:underline">
                {!link && `${a.problemKey.replace("-", "")} · `}
                <UserText as="span" text={a.name} />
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
              {topic &&
                (topicHref ? (
                  <>
                    {" "}
                    <Link href={topicHref(topic.id)} className="inline-block border border-line bg-surface px-1.5 py-0.5 text-xs text-ink/80 hover:bg-beige">
                      ◆ <UserText as="span" text={topic.title} />
                    </Link>
                  </>
                ) : (
                  <>
                    {" "}
                    <span className="inline-block border border-line bg-surface px-1.5 py-0.5 text-xs text-ink/80">
                      ◆ <UserText as="span" text={topic.title} />
                    </span>
                  </>
                ))}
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
            {self && link && (
              <form action={markLinkAction}>
                <input type="hidden" name="assignment" value={a.id} />
                <input type="hidden" name="done" value={a.solvedAt ? "0" : "1"} />
                <button className="chip">{a.solvedAt ? "↺ NOT DONE" : "✓ MARK DONE"}</button>
              </form>
            )}
            {!a.solvedAt && <SessionControl what="assignment" id={a.id} running={running} self={self} serverNow={now.getTime()} />}
          </li>
        );
      })}
    </ul>
  );
}

/** A pair's goals with their progress; `edit` gives TICK directly and tucks MOVE / DELETE into Manage. */
function GoalList({
  list,
  ratingNow,
  now,
  edit,
  self = false,
  tle = null,
  move = [],
  none = "no goals yet.",
}: {
  list: Goal[];
  ratingNow: number | null;
  now: Date;
  edit: boolean;
  self?: boolean;
  tle?: TleSummary | null;
  move?: Block[];
  none?: string;
}) {
  if (!list.length) return empty(none);
  return (
    <ul className="space-y-3">
      {list.map((g) => {
        const tleRange = g.kind === "tle" && g.tleFrom !== null && g.tleTo !== null && tle ? tleRangeSummary(tle.levels, g.tleFrom, g.tleTo) : null;
        const p = goalProgress(g, { ratingThen: g.ratingThen, ratingNow, solvesSince: g.solvesSince, tleSolved: tleRange?.done ?? 0 });
        const late = !p.done && g.dueAt && g.dueAt <= now;
        const firstUnsolved = tleRange?.levels.find((l) => l.done < l.total)?.rating ?? g.tleFrom;
        return (
          <li key={g.id} className={`space-y-2 text-sm ${g.kind === "tle" ? "border-2 border-line bg-surface p-2.5" : ""}`}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <Meter label={`${p.done ? "✓ " : ""}${cleanText(g.title)}`} value={Math.round(p.fraction * 100)} max={100} color={late ? "bg-signal" : "bg-phosphor"}>
                  {g.kind === "rating"
                    ? `${p.from} → ${p.now} / ${p.target}`
                    : g.kind === "solves"
                      ? `${p.now}/${p.target} since ${dateTimeFmt.format(g.createdAt)}`
                      : g.kind === "tle"
                        ? `${p.now}/${p.target} solved`
                        : p.done
                          ? "done"
                          : "to do"}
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
            </div>
            {tleRange && tleRange.levels.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {tleRange.levels.map((l) => {
                  const full = l.done === l.total;
                  return (
                    <span
                      key={l.rating}
                      className={`inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-term text-sm ${
                        full ? "bg-phosphor/40" : l.done > 0 ? "bg-panel" : "bg-panel text-ink/65"
                      }`}
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      <span className="font-pixel text-[8px]">{l.rating}</span>
                      <span>{full ? "✓" : `${l.done}/${l.total}`}</span>
                    </span>
                  );
                })}
                {self && !p.done && g.tleFrom !== null && g.tleTo !== null && firstUnsolved !== null && (
                  <Link
                    href={`/gitgud?tab=sheet&r=${firstUnsolved}&from=${g.tleFrom}&to=${g.tleTo}`}
                    className="chip ml-auto"
                  >
                    PRACTICE ▶
                  </Link>
                )}
              </div>
            )}
            {edit && (
              <details>
                <summary className="chip cursor-pointer list-none">⚙ MANAGE</summary>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 border-2 border-line bg-panel p-2">
                  <MoveTo what="goal" id={g.id} current={g.blockId} list={move} />
                  <form action={deleteGoalAction}>
                    <input type="hidden" name="goal" value={g.id} />
                    <ConfirmSubmit message={`Delete the goal ${quoteText(g.title)}?`}>DELETE</ConfirmSubmit>
                  </form>
                </div>
              </details>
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
 * One member's coaching, in 5 focused tabs:
 * - NEXT: what to work on now (active block, its topics, overdue, next problem).
 * - PLAN: unified blocks, topics, and problems.
 * - TARGETS: goals, contest rules, and smart reminders.
 * - PROGRESS: overview stats, charts, time-to-solve, custom dashboard, and past coaches.
 * - NOTES: coach's private notes (hidden from trainee) + shared feedback & notebook.
 * A past coach sees only their past pairs on PROGRESS, read-only; anyone else gets 404.
 */
export default async function TraineePage({ params, searchParams }: PageProps<"/coach/[handle]">) {
  const me = await requireUser();
  const trainee = await memberForPage(decodeURIComponent((await params).handle));
  const access = trainee && (await coachingAccess(me, trainee.id));
  if (!trainee || !access) notFound();
  const pair = access.current;
  const edit = access.role === "coach";
  const tabs: Tab[] = access.role === "past" ? ["progress"] : TABS;
  const query = await searchParams;
  const rawTab = typeof query.tab === "string" ? query.tab : undefined;
  const resolved = rawTab ? ((TABS.includes(rawTab as Tab) ? rawTab : TAB_ALIAS[rawTab]) as Tab | undefined) : undefined;
  const tab: Tab = resolved && tabs.includes(resolved) ? resolved : tabs[0];
  const past = access.pairs.filter((p) => p.endedAt);

  const [set, goalList, notes, history, blockList, topicList, noteBook, feedback, chartList, myList, now] = await Promise.all([
    pair && (tab === "plan" || tab === "next" || (tab === "progress" && access.role !== "past")) ? problemSet(pair.id, trainee.id) : [],
    pair && tab === "targets" ? goals(pair.id, trainee.id) : [],
    pair && tab === "notes" && access.role !== "self" ? notesFor(access, pair.id) : null,
    tab === "progress" && past.length > 0
      ? Promise.all(
          past.map(async (p) => {
            const [pSet, pGoals, pTopics, pNotes, pFeedback] = await Promise.all([
              problemSet(p.id, trainee.id),
              goals(p.id, trainee.id),
              topics(p.id),
              notesFor(access, p.id),
              feedbackFor(access, p.id),
            ]);
            return { pair: p, set: pSet, goals: pGoals, topics: pTopics, notes: pNotes, feedback: pFeedback ?? [] };
          }),
        )
      : [],
    pair && (tab === "plan" || tab === "targets" || tab === "next" || (tab === "progress" && access.role !== "past")) ? blocks(pair.id) : [],
    pair && (tab === "plan" || tab === "next") ? topics(pair.id) : [],
    tab === "notes" ? notebook(access, trainee.id) : null,
    pair && (tab === "notes" || tab === "plan") ? feedbackFor(access, pair.id) : null,
    pair && tab === "progress" && access.role !== "past" ? charts(pair.id) : [],
    edit ? myTrainees(me.id) : [],
    serverNow().then((t) => new Date(t)),
  ]);

  // Blocks: each one's state today, the open ones new items can go into (the active one first picked).
  const today = dayKey(now);
  const states = new Map(blockList.map((b) => [b.id, blockState(b, today)]));
  const open = blockList.filter((b) => states.get(b.id) !== "past");
  const allBlocksChoice = blockList.length ? { blocks: blockList.map((b) => ({ id: b.id, name: b.name })), picked: null } : undefined;
  const needsPlanTracker = tab === "plan" && Boolean(pair) && blockList.some((b) => states.get(b.id) !== "upcoming");

  const roster = myList.flatMap((t) => (t.handle ? [{ handle: t.handle, rating: t.rating }] : []));
  const hintIds = pair && (tab === "plan" || tab === "next") ? set.map((a) => a.id) : [];
  const [tracker, tleSummary, hints, ruleList, reminderRulesMap, notifyPair, tries, running, sessionList] = await Promise.all([
    (tab === "progress" && access.role !== "past") || needsPlanTracker ? trackerData(trainee.id) : null,
    tab === "progress" || tab === "targets" ? sheetSummary(trainee.id) : null,
    access.role === "self" ? traineeHints(hintIds) : hintsFor(hintIds),
    pair && (tab === "targets" || tab === "next" || (tab === "progress" && access.role !== "past")) ? ruleResults(pair.id, trainee.id, now) : [],
    pair && edit && tab === "targets" ? getReminderRulesForScope(pair.id) : null,
    pair && edit && (tab === "targets" || tab === "plan") ? Promise.all([previewAudienceReach([trainee.id], { category: "coaching" }), getNotifyConfig()]) : [null, null] as const,
    pair && edit && tab === "plan" ? unsolvedTries(trainee.id, pair.id) : [],
    pair && (tab === "next" || tab === "plan") ? runningSession(pair.id) : null,
    pair && ((access.role !== "self" && tab === "plan") || (tab === "progress" && access.role !== "past")) ? pairSessions(pair.id) : [],
  ]);
  const [traineeReach, notifyGlobal] = notifyPair;
  const act = tracker && tab === "progress" && access.role !== "past" ? activity(tracker.list, now) : null;
  const sum = assignmentSummary(set, now);
  const road = pair && tab === "next" ? roadmap({ blocks: blockList, set, rules: ruleList }, now) : null;
  const shownSessions = access.role === "self" ? [] : sessionList;
  const solveTimes = tab === "progress" && access.role !== "past" ? solveTimeByRating(set.filter((a) => a.solvedAt).map((a) => ({ rating: a.rating, ms: sessionTotal(sessionList.filter((s) => s.assignmentId === a.id), now) }))) : [];

  // PROGRESS's time frame; one that doesn't apply (no coach, no active block, bad dates) shows the last 30 days.
  const frame = FRAMES.find((f) => f === query.frame) ?? "30d";
  const asText = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const activeBlock = blockList.find((b) => states.get(b.id) === "active");
  const framed = frameWindow(frame, now, { pairStart: pair?.startedAt, block: activeBlock, from: asText(query.from), to: asText(query.to) });
  const win = framed ?? frameWindow("30d", now, {})!;
  const span = (from: Date, to: Date) => `${fullDateFmt.format(from)} – ${fullDateFmt.format(new Date(to.getTime() - 1))}`;
  const nums = tracker && tab === "progress" && access.role !== "past" ? { now: frameNumbers(tracker.list, tracker.history, win.from, win.to), before: frameNumbers(tracker.list, tracker.history, win.prevFrom, win.from) } : null;

  // Custom charts over their own frames, from one load since the earliest of them.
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
  const switchParams = new URLSearchParams({ tab });
  if (tab === "progress") {
    const f = asText(query.frame);
    const from = asText(query.from);
    const to = asText(query.to);
    if (f) switchParams.set("frame", f);
    if (from) switchParams.set("from", from);
    if (to) switchParams.set("to", to);
  }
  const switchQuery = switchParams.toString();

  const requestedTopic = asText(query.topic);
  const activeTopic = tab === "plan" && requestedTopic && topicList.some((t) => t.id === requestedTopic) ? requestedTopic : null;
  const topicFilterHref = (topicId: string) => `${href("plan")}&topic=${topicId}`;
  const activeBlockTopics = road?.active ? topicList.filter((t) => t.blockId === road.active!.block.id) : [];

  // PLAN grouping: every topic renders with its linked problems directly inside;
  // problems with no topic (or orphaned topicId) sit under their block's general list.
  // Explicitly include the loose (block: null) section whenever loose topics OR loose general problems exist.
  const topicIds = new Set(topicList.map((t) => t.id));
  const knownBlockIds = new Set(blockList.map((b) => b.id));
  const generalProblems = set.filter((a) => !a.topicId || !topicIds.has(a.topicId));
  const orderedBlocks = byBlock([] as { blockId: string | null }[], blockList, today).filter((g) => g.block !== null);
  const looseTopics = topicList.filter((t) => !t.blockId || !knownBlockIds.has(t.blockId));
  const looseGeneral = generalProblems.filter((a) => !a.blockId || !knownBlockIds.has(a.blockId));
  const blockSections = blockList.length
    ? [
        ...orderedBlocks.map((g) => ({
          block: g.block,
          state: g.state,
          topics: topicList.filter((t) => t.blockId === g.block!.id),
          general: generalProblems.filter((a) => a.blockId === g.block!.id),
        })),
        ...(looseTopics.length > 0 || looseGeneral.length > 0 ? [{ block: null, state: null, topics: looseTopics, general: looseGeneral }] : []),
      ]
    : [{ block: null, state: null, topics: topicList, general: generalProblems }];

  const renderProblems = (items: Assignment[], blockId: string | null, showTopic: boolean) =>
    edit ? (
      <CoachProblemsEditor
        pairId={pair!.id}
        blockId={blockId}
        set={items}
        nowMs={now.getTime()}
        move={blockList}
        plan={topicList}
        hints={hints}
        feedback={feedback ?? []}
        running={running}
        sessions={shownSessions}
      />
    ) : (
      <SetList
        set={items}
        now={now}
        plan={topicList}
        topicHref={topicFilterHref}
        showTopic={showTopic}
        hints={hints}
        feedback={feedback ?? []}
        self={access.role === "self"}
        running={running}
        sessions={shownSessions}
      />
    );

  const renderTopicWithProblems = (t: Topic, indexInBlock: number, totalInBlock: number) => {
    const linked = set.filter((a) => a.topicId === t.id);
    return (
      <TopicCard
        key={t.id}
        pairId={pair!.id}
        topic={t}
        index={indexInBlock}
        totalInBlock={totalInBlock}
        status={access.role === "self" || edit}
        edit={edit}
        self={access.role === "self"}
        running={running}
        sessions={shownSessions}
        now={now}
        allBlocks={allBlocksChoice}
        traineeReach={traineeReach}
        discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
      >
        {linked.length > 0 && (
          <div className="border-t-2 border-ink/10 pt-2">
            {renderProblems(linked, t.blockId, false)}
          </div>
        )}
        {edit && (
          <details className="pt-1">
            <summary className="chip cursor-pointer list-none">+ ADD PROBLEM</summary>
            <div className="mt-2 border-2 border-line bg-panel p-2.5">
              <AssignForm key={t.id} pair={pair!.id} choice={choice} topics={topicList} defaultTopic={t.id} />
            </div>
          </details>
        )}
      </TopicCard>
    );
  };

  // The tabs as a SideMenu, only the ones this viewer has.
  const menu: MenuGroup[] = MENU.map((g) => ({ title: g.title, items: g.items.filter((s) => tabs.includes(s.id)) })).filter((g) => g.items.length);
  const items = menu.flatMap((g) => g.items);
  // Fresh Codeforces data for whoever works with the trainee (a hidden trainee's data only refreshes for themselves).
  const fresh = access.role === "self" || (access.role !== "past" && !trainee.hidden);
  const stale = !trainee.syncedAt || now.getTime() - trainee.syncedAt.getTime() > 5 * 60_000;
  const noCoach = empty(`no coach right now${access.role === "self" ? ": join the pool on the coaching page." : "."}`);

  const hasUnstartedHints = set.some((a) => !a.solvedAt && !a.startedAt && hints.some((h) => h.assignmentId === a.id));
  const anyRuleOn = ruleList.some((r) => Boolean(r.onSince));

  const body = (
    <>
      {tab === "next" && (
        <Window title="NEXT.EXE">
          {road ? (
            <div className="space-y-4">
              {edit && topicList.length === 0 && set.length === 0 && (
                <CoachNudge
                  id="coach-next-start-plan"
                  text="Get started by creating a 2–4 week Training Block, adding Topics, or pasting a list of Codeforces problems on PLAN."
                  action={{ label: "OPEN PLAN ▶", href: href("plan") }}
                />
              )}
              {edit && (topicList.length > 0 || set.length > 0) && !anyRuleOn && (
                <CoachNudge
                  id="coach-next-targets"
                  text="Automate follow-ups: set a Goal, enable Stretch / Bare Minimum contest rules, or turn on Smart Reminders on TARGETS."
                  action={{ label: "OPEN TARGETS ▶", href: href("targets") }}
                />
              )}
              {access.role === "self" && !running && (road.next || road.overdue.length > 0) && (
                <CoachNudge
                  id="trainee-next-timer"
                  text="Press ⏱ STUDY TIMER when working on a problem to build your Time-to-Solve chart, or 🙈 HIDE RATINGS to practice without rating bias."
                />
              )}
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
                <div className="space-y-2">
                  <BlockHeading block={road.active.block} state="active" />
                  <Meter label={`${road.active.daysLeft} day${road.active.daysLeft === 1 ? "" : "s"} left`} value={road.active.done} max={road.active.total}>
                    {road.active.done}/{road.active.total} problems done
                  </Meter>
                  {activeBlockTopics.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                      <span className="label">Topics:</span>
                      {activeBlockTopics.map((t) => (
                        <Link key={t.id} href={topicFilterHref(t.id)} className="inline-flex items-center gap-1 border border-line bg-surface px-1.5 py-0.5 hover:bg-beige">
                          <span className={`inline-block h-2 w-2 border border-line ${TOPIC_STATUS[t.status].className}`} title={TOPIC_STATUS[t.status].word} />
                          <UserText as="span" text={t.title} />
                          {t.total > 0 && <span className="text-ink/70">({t.done}/{t.total})</span>}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {(road.overdue.length > 0 || road.next) && (
                <HideRatingsScope>
                  {road.overdue.length > 0 && (
                    <div className="space-y-1">
                      <h2 className="label">Overdue</h2>
                      <SetList set={road.overdue} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={access.role === "self"} running={running} />
                    </div>
                  )}
                  {road.next && (
                    <div className="space-y-1">
                      <h2 className="label">Next problem</h2>
                      <SetList set={[road.next]} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={access.role === "self"} running={running} />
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
                          {w.rule === "stretch"
                            ? w.targetLetter
                              ? `Solve ${w.left} more at ${w.targetLetter}+: `
                              : `Solve ${w.left} more rated ${w.bar} or more: `
                            : w.targetLetter
                              ? `Upsolve up to ${w.targetLetter}: `
                              : "Upsolve: "}
                          {w.problems.some((p) => !p.inTime) ? <ProblemLinks list={w.problems.filter((p) => !p.inTime)} /> : "none matching yet."}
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
                empty(`nothing open${access.role === "self" ? ": ask your coach for problems." : edit ? ": add topics or problems on PLAN." : "."}`)}
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "plan" && (
        <Window title={pair ? `TRAINING_PLAN (${sum.done}/${sum.total} DONE${sum.overdue ? ` · ${sum.overdue} OVERDUE` : ""})` : "TRAINING_PLAN.EXE"}>
          {pair ? (
            <div className="space-y-5">
              {fresh && access.role !== "manager" && <CheckNow handle={trainee.handle} synced={trainee.syncedAt ? agoShort(trainee.syncedAt, now) : "never"} />}

              {edit && tries.length > 0 ? (
                <CoachNudge
                  id="coach-plan-unsolved-tries"
                  text={`Your trainee has ${tries.length} unsolved Codeforces ${tries.length === 1 ? "try" : "tries"} — open UNSOLVED TRIES below to assign them for upsolving in one click.`}
                />
              ) : edit && blockList.length === 0 ? (
                <CoachNudge
                  id="coach-plan-blocks"
                  text="Try + TRAINING BLOCK to organize 2–4 weeks at a time and get automatic before-vs-during progress reports."
                />
              ) : edit && set.length > 0 && hints.length === 0 ? (
                <CoachNudge
                  id="coach-plan-hints"
                  text="Click ✎ EDIT & HINTS on any problem to add up to 3 timed hints that unlock step-by-step after your trainee starts."
                />
              ) : null}

              {access.role === "self" && hasUnstartedHints ? (
                <CoachNudge
                  id="trainee-plan-hints"
                  text="Your coach left timed hints on some problems — click 💡 START HINTS when you begin so clues unlock gradually if you get stuck."
                />
              ) : access.role === "self" && set.length > 0 ? (
                <CoachNudge
                  id="trainee-plan-check-now"
                  text="Press ↻ CHECK NOW right after getting AC on Codeforces to tick off solved problems, and update topic statuses so your coach sees your pace."
                />
              ) : null}

              {edit && (
                <div className="flex flex-wrap items-start gap-2">
                  <details className="w-full sm:w-auto">
                    <summary className="chip cursor-pointer list-none">+ ASSIGN PROBLEM</summary>
                    <div className="mt-2 space-y-3 border-2 border-line bg-surface p-3">
                      <AssignForm key={activeTopic ?? "all"} pair={pair.id} choice={choice} topics={topicList} defaultTopic={activeTopic} />
                      <details>
                        <summary className="chip cursor-pointer list-none">📋 PASTE A LIST</summary>
                        <div className="mt-2">
                          <AssignListForm key={activeTopic ?? "all"} pair={pair.id} choice={choice} topics={topicList} defaultTopic={activeTopic} />
                        </div>
                      </details>
                    </div>
                  </details>
                  <details className="w-full sm:w-auto">
                    <summary className="chip cursor-pointer list-none">+ ADD TOPIC</summary>
                    <div className="mt-2 border-2 border-line bg-surface p-3">
                      <TopicForm pair={pair.id} choice={choice} traineeReach={traineeReach} discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null} />
                    </div>
                  </details>
                  <details className="w-full sm:w-auto">
                    <summary className="chip cursor-pointer list-none">
                      {blockList.length ? `BLOCKS (${blockList.length})` : "+ TRAINING BLOCK"}
                    </summary>
                    <div className="mt-2 border-2 border-line bg-panel p-3">
                      <BlockPlan
                        pairId={pair.id}
                        list={blockList}
                        states={states}
                        data={{ set, solves: tracker?.list ?? [], history: tracker?.history ?? [] }}
                        now={now}
                        edit={edit}
                        topics={topicList}
                        traineeReach={traineeReach}
                        discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
                      />
                    </div>
                  </details>
                  {tries.length > 0 && (
                    <details className="w-full sm:w-auto">
                      <summary className="chip cursor-pointer list-none">UNSOLVED TRIES ({tries.length})</summary>
                      <ul className="mt-2 divide-y-2 divide-ink/10 border-2 border-line bg-surface px-3 py-1">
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
                </div>
              )}

              {!edit && blockList.length > 0 && (
                <details>
                  <summary className="chip cursor-pointer list-none">▤ BLOCK REPORTS ({blockList.length})</summary>
                  <div className="mt-2">
                    <BlockPlan pairId={pair.id} list={blockList} states={states} data={{ set, solves: tracker?.list ?? [], history: tracker?.history ?? [] }} now={now} edit={false} topics={topicList} />
                  </div>
                </details>
              )}

              {topicList.length > 0 && (
                <nav aria-label="Filter by topic" className="flex flex-wrap items-center gap-1.5">
                  <span className="label mr-1">Filter:</span>
                  <Link
                    href={href("plan")}
                    scroll={false}
                    aria-current={!activeTopic ? "true" : undefined}
                    className={`border-2 border-line px-2 py-0.5 text-xs font-semibold ${!activeTopic ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-beige"}`}
                  >
                    All ({set.length})
                  </Link>
                  {topicList.map((t) => {
                    const picked = activeTopic === t.id;
                    return (
                      <Link
                        key={t.id}
                        href={topicFilterHref(t.id)}
                        scroll={false}
                        aria-current={picked ? "true" : undefined}
                        className={`inline-flex items-center gap-1 border-2 border-line px-2 py-0.5 text-xs font-semibold ${picked ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-beige"}`}
                      >
                        <UserText as="span" text={t.title} />
                        <span className={picked ? "text-glow" : "text-ink/70"}>
                          {t.done}/{t.total}
                        </span>
                      </Link>
                    );
                  })}
                </nav>
              )}

              <HideRatingsScope>
                {activeTopic ? (
                  renderTopicWithProblems(topicList.find((t) => t.id === activeTopic)!, 0, 1)
                ) : topicList.length === 0 && set.length === 0 ? (
                  empty(edit ? "nothing planned yet: use + ADD TOPIC or + ASSIGN PROBLEM above." : "nothing assigned yet.")
                ) : (
                  <div className="space-y-6">
                    {blockSections.map((s) => (
                      <section key={s.block?.id ?? "none"} className="space-y-3">
                        {blockList.length > 0 && <BlockHeading block={s.block} state={s.state} noneLabel="General / Backlog" />}
                        {s.topics.length > 0 && (
                          <div className="space-y-3">
                            {s.topics.map((t, i) => renderTopicWithProblems(t, i, s.topics.length))}
                          </div>
                        )}
                        {s.general.length > 0 && (
                          <div className="space-y-1">
                            {s.topics.length > 0 && <h3 className="label text-ink/70">Other problems</h3>}
                            {renderProblems(s.general, s.block?.id ?? null, true)}
                          </div>
                        )}
                        {s.topics.length === 0 && s.general.length === 0 && empty("nothing in this block yet.")}
                      </section>
                    ))}
                  </div>
                )}
              </HideRatingsScope>
            </div>
          ) : (
            noCoach
          )}
        </Window>
      )}

      {tab === "targets" && (
        <>
          <Window title={pair ? `GOALS (${goalList.length})` : "GOALS.EXE"}>
            {pair ? (
              <div className="space-y-4">
                {grouped(goalList, (items, none) => (
                  <GoalList list={items} ratingNow={trainee.rating} now={now} edit={edit} self={access.role === "self"} tle={tleSummary} move={blockList} none={none || undefined} />
                ))}
                {edit && (
                  <details open={goalList.length === 0}>
                    <summary className="chip cursor-pointer list-none">+ ADD GOAL</summary>
                    <div className="mt-2 border-2 border-line bg-surface p-3">
                      <GoalForm pair={pair.id} choice={choice} tleLevels={tleSummary?.levels} traineeReach={traineeReach} discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null} />
                    </div>
                  </details>
                )}
              </div>
            ) : (
              noCoach
            )}
          </Window>

          <Window title="CONTEST_RULES.EXE">
            {pair ? (
              <div className="space-y-4">
                {edit && !anyRuleOn && (
                  <CoachNudge
                    id="coach-targets-rules"
                    text="Try turning on Stretch (push above peak rating) or Bare Minimum (upsolve problems they attempted) — both auto-judge every Codeforces contest."
                  />
                )}
                {access.role === "self" && anyRuleOn && (
                  <CoachNudge
                    id="trainee-targets-rules"
                    text="After every Codeforces contest you enter, check back here (or on NEXT) to see your open Stretch & Bare Minimum upsolve windows."
                  />
                )}
                <p className="text-xs text-ink/75">
                  Checked after every live contest they take part in (rated or not). Each rule can run by rating (against peak before the round, at least 800) or by Codeforces division letter (judged right away). Changing settings counts contests from then on.
                </p>
                {ruleList.map((r) => {
                  const byLetter = isLetterRule(r);
                  const letterPills = byLetter
                    ? CONTEST_TYPES.flatMap((t) => (r.targets?.[t.id] ? [{ label: t.label, letter: r.targets[t.id]! }] : []))
                    : [];
                  return (
                    <div key={r.rule} className="space-y-2.5 border-2 border-line bg-surface p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="label">{RULE_LABELS[r.rule]}</h2>
                        <span className={`${badge} ${r.onSince ? "bg-phosphor text-ink" : "bg-panel text-ink/65"}`}>
                          {r.onSince ? `ON SINCE ${fullDateFmt.format(r.onSince).toUpperCase()}` : "OFF"}
                        </span>
                        <span className={`${badge} bg-panel text-ink/80`}>{byLetter ? "BY LETTER" : "BY RATING"}</span>
                      </div>
                      <p className="text-sm">{ruleText(r)}</p>
                      {letterPills.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {letterPills.map((p) => (
                            <span key={p.label} className="border-2 border-line bg-panel px-2 py-0.5 font-term text-sm">
                              {p.label} · {r.rule === "stretch" ? `${p.letter}+` : `A–${p.letter}`}
                            </span>
                          ))}
                        </div>
                      )}
                      {edit && (
                        <details>
                          <summary className="chip cursor-pointer list-none">
                            ⚙ {r.onSince ? `EDIT ${RULE_LABELS[r.rule]}` : `CONFIGURE ${RULE_LABELS[r.rule]}`}
                          </summary>
                          <div className="mt-2 border-2 border-line bg-panel p-3">
                            <RuleForm
                              pair={pair.id}
                              rule={{ ...r, on: Boolean(r.onSince) }}
                              minimumRule={
                                r.rule === "stretch"
                                  ? (() => {
                                      const m = ruleList.find((x) => x.rule === "minimum");
                                      return m ? { ...m, on: Boolean(m.onSince) } : undefined;
                                    })()
                                  : undefined
                              }
                            />
                          </div>
                        </details>
                      )}
                      {r.onSince && <RuleConformanceStrip contests={r.contests} />}
                      {r.onSince &&
                        (r.contests.length === 0 ? (
                          empty(byLetter ? "no matching contests since it was switched on." : "no contests since it was switched on.")
                        ) : (
                          <ul className="divide-y-2 divide-ink/10">
                            {r.contests.map((c) => (
                              <li key={c.contestId} className="space-y-1 py-1.5 text-sm">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className={`${badge} ${RESULT_BADGE[c.result].className}`}>{RESULT_BADGE[c.result].label}</span>
                                  <span className="min-w-0 flex-1">{c.name}</span>
                                  <span className="text-ink/70">
                                    {byLetter && c.targetLetter
                                      ? r.rule === "stretch"
                                        ? `${c.targetLetter}+`
                                        : `up to ${c.targetLetter}`
                                      : `bar ${c.bar}`}{" "}
                                    · {c.result === "none" ? "not enough matching problems" : `${c.deadline > now ? "until" : "closed"} ${dateTimeFmt.format(c.deadline)}`}
                                  </span>
                                </div>
                                <p className="text-ink/80">
                                  {c.problems.length === 0
                                    ? byLetter
                                      ? "Problems not synced yet."
                                      : r.rule === "stretch"
                                        ? "No problem in it is rated that high."
                                        : "Nothing they tried during it is at or below the bar."
                                    : <ProblemLinks list={c.problems} marks />}
                                </p>
                              </li>
                            ))}
                          </ul>
                        ))}
                    </div>
                  );
                })}
              </div>
            ) : (
              noCoach
            )}
          </Window>

          {pair && edit && reminderRulesMap && (
            <Window title="SMART_REMINDERS.AUTO">
              <div className="space-y-3">
                <p className="text-sm text-ink/80">
                  Automatic, cooldown-protected nudges for your trainee when problems in an active block are still unsolved or they&apos;ve been quiet.
                </p>
                <ReminderRuleForm kind="coach_block_unsolved" scopeId={pair.id} initial={reminderRulesMap.get("coach_block_unsolved")} />
                <ReminderRuleForm kind="coach_inactive" scopeId={pair.id} initial={reminderRulesMap.get("coach_inactive")} />
              </div>
            </Window>
          )}
        </>
      )}

      {tab === "progress" && act && tracker && nums && (
        <>
          <Window title="AT_A_GLANCE.EXE">
            <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="tab" value="progress" />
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
          {tleSummary && (
            <Window title="TLE_CP31.TXT">
              <TleProgress summary={tleSummary} isMe={access.role === "self"} />
            </Window>
          )}
          {pair && ruleList.some((r) => r.onSince && r.contests.some((c) => c.result !== "none")) && (
            <Window title="UPSOLVE_CONFORMANCE.EXE">
              <RuleConformanceCharts rules={ruleList} />
            </Window>
          )}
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
          <Window title="RATING_HEATMAP.MAP">
            <RatingHeatmap days={[...act.ratingPerDay.entries()]} todayKey={today} />
          </Window>
          <Window title="DIFFICULTY.DAT">
            <DifficultyChart buckets={act.buckets} unrated={act.unrated} />
          </Window>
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
          {pair && (
            <Window title={`CUSTOM_CHARTS (${saved.length})`}>
              <div className="space-y-4">
                {edit && saved.length === 0 && (
                  <CoachNudge
                    id="coach-progress-custom-charts"
                    text="Build custom charts here — for example, submissions by verdict (to spot WA/TLE habits) or solves by tag."
                  />
                )}
                <Dashboard pairId={pair.id} list={saved} edit={edit} />
              </div>
            </Window>
          )}
        </>
      )}

      {tab === "progress" && (access.role === "past" || history.length > 0) && (
        <PastCoachesHistory
          defaultOpen={access.role === "past"}
          items={history.map((h) => {
            const doneCount = h.set.filter((a) => a.solvedAt).length;
            const summaryParts = [
              h.set.length > 0 ? `${doneCount}/${h.set.length} problems` : null,
              h.goals.length > 0 ? `${h.goals.length} goal${h.goals.length === 1 ? "" : "s"}` : null,
              h.topics.length > 0 ? `${h.topics.length} topic${h.topics.length === 1 ? "" : "s"}` : null,
              h.notes && h.notes.length > 0 ? `${h.notes.length} note${h.notes.length === 1 ? "" : "s"}` : null,
            ].filter(Boolean);
            const hasContent = summaryParts.length > 0;
            return {
              id: h.pair.id,
              coachLabel: h.pair.coachHandle ? <Handle handle={h.pair.coachHandle} rating={h.pair.coachRating} /> : "deleted member",
              period: `${fullDateFmt.format(h.pair.startedAt)} – ${fullDateFmt.format(h.pair.endedAt!)}`,
              summary: hasContent ? summaryParts.join(" · ") : "no items recorded",
              hasContent,
              body: (
                <>
                  {h.set.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="label">Problem set</h3>
                      <SetList set={h.set} now={now} feedback={h.feedback} />
                    </div>
                  )}
                  {h.goals.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="label">Goals</h3>
                      <GoalList list={h.goals} ratingNow={trainee.rating} now={now} edit={false} tle={tleSummary} />
                    </div>
                  )}
                  {h.topics.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="label">Learning plan</h3>
                      <TopicPlan pairId={h.pair.id} list={h.topics} status={false} edit={false} />
                    </div>
                  )}
                  {h.notes && h.notes.length > 0 && (
                    <div className="space-y-1">
                      <h3 className="label">Notes</h3>
                      <NoteList list={h.notes} edit={false} />
                    </div>
                  )}
                </>
              ),
            };
          })}
        />
      )}

      {tab === "notes" && (
        <>
          {edit && feedback && feedback.length === 0 && (
            <CoachNudge
              id="coach-notes-feedback"
              text="Private Notes stay hidden from your trainee. Use Coach Feedback below (or on any solved problem in PLAN) for takeaways they can read."
            />
          )}
          {access.role === "self" && noteBook && noteBook.length === 0 && (
            <CoachNudge
              id="trainee-notes-cheatsheet"
              text="Save formulas & templates in CHEAT_SHEET.TXT (exportable as a PDF for contests) and log key problem ideas in your NOTEBOOK."
            />
          )}
          {access.role !== "self" && (
            <Window title="PRIVATE_NOTES.EXE">
              {pair && notes ? (
                <div className="space-y-4">
                  <p className="text-xs text-ink/70">Only you and coaching managers can see these notes — never the trainee.</p>
                  {edit && <NoteForm pair={pair.id} />}
                  <NoteList list={notes} edit={edit} />
                </div>
              ) : (
                noCoach
              )}
            </Window>
          )}
          {pair && feedback && (
            <Window title={`COACH_FEEDBACK (${feedback.length})`}>
              <div className="space-y-4">
                {edit && <FeedbackForm pair={pair.id} />}
                <FeedbackList list={feedback} edit={edit} />
              </div>
            </Window>
          )}
          {noteBook && <Notebook list={noteBook} edit={access.role === "self"} handle={trainee.handle} />}
        </>
      )}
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
              &gt; {access.role === "self" ? "your problem set from your coach." : access.role === "coach" ? "your trainee: plan their topics and problems, and follow their progress." : access.role === "past" ? "you coached them before: your time together, read-only." : "their coaching, as the head of training sees it."}
            </p>
          </div>
        </div>
        <Link href="/coach" className="btn btn-ghost">◀ COACHING</Link>
      </div>

      {roster.length > 1 && <TraineeSwitcher trainees={roster} current={trainee.handle} query={switchQuery} />}

      {fresh && <ProfileRefresher handle={trainee.handle} stale={stale} />}

      {tabs.length > 1 ? (
        // Wide screens: the SideMenu. Phones: one sideways row of tabs.
        <WithSideMenu
          menu={
            <div className="hidden lg:block" data-tour="coach-plan">
              <SideMenu label="Coaching" groups={menu} current={tab} href={(id) => href(id as Tab)} />
            </div>
          }
        >
          <div className="lg:hidden">
            <Tabs label="Coaching" tour="coach-plan" tabs={items.map((t) => ({ href: href(t.id as Tab), icon: t.icon, label: t.label, current: t.id === tab }))} />
          </div>
          {body}
        </WithSideMenu>
      ) : (
        body
      )}
    </div>
  );
}
