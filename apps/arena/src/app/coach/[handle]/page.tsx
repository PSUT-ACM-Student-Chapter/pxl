import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DifficultyChart } from "@/components/DifficultyChart";
import { agoShort, dateTimeFmt, dateTimeSecFmt, dayMonthFmt, fullDateFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Meter } from "@/components/Meter";
import { monthLabel } from "@/components/MonthNav";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { ProfileRefresher } from "@/components/ProfileRefresher";
import { RatingChart } from "@/components/RatingChart";
import { RatingHeatmap } from "@/components/RatingHeatmap";
import { ReminderRuleForm } from "@/components/ReminderRuleForm";
import { PAIR_MENU as MENU } from "@/components/sections";
import { type MenuGroup } from "@/components/SideMenu";
import { TleProgress } from "@/components/TleProgress";
import { Badge, Button, ButtonLink, FocusModeShell } from "@/components/ui";
import { UserText } from "@/components/UserText";
import { Window } from "@pxl/ui/window";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { resolveUserByHandle } from "@/lib/cf-handles";
import { buildCanonicalHandleRedirect } from "@/lib/cf-handles-rules";
import { serverNow } from "@/lib/clock";
import { chartData, charts } from "@/lib/coach-charts";
import { evaluateSoloGoalsBatch, getGoalFormOptions } from "@/lib/coach-goals";
import { feedbackFor, notebook } from "@/lib/coach-notebook";
import { pairSessions, runningSession } from "@/lib/coach-sessions";
import { activity, assignmentState, assignmentSummary, assignmentUrl, blockState, byBlock, type ChartBy, type ChartCount, type ChartItem, chartRows, CONTEST_TYPES, type Frame, FRAME_LABELS, FRAMES, frameNumbers, frameWindow, isLetterRule, isLink, roadmap, type RuleName, type RuleNumbers, type RuleResult, sessionTotal, solveTimeByRating, submissionUrl, type AssignmentState } from "@/lib/coach-stats";
import { topics } from "@/lib/coach-topics";
import { blocks, coachingAccess, goals, hintsFor, myTrainees, notesFor, problemSet, ruleResults, trackerData, traineeHints, unsolvedTries } from "@/lib/coaching";
import { getNotifyConfig, previewAudienceReach } from "@/lib/notify";
import { getReminderRulesForScope } from "@/lib/reminders";
import { dayKey } from "@/lib/scoring";
import { sheetSummary } from "@/lib/sheet";
import { listTeamsCoachedByUser } from "@/lib/team-coaching";
import { ConfirmSubmit } from "../../training/forms";
import { deleteNoteAction, markLinkAction, openHintAction, startAssignmentAction, unassignAction } from "../actions";
import { AddProblemDialog } from "../_components/AddSelfProblemDialog";
import { CoachingWorkspaceShell, type SwitcherEntity } from "../_components/CoachingWorkspaceShell";
import { GoalFormDialog, UnifiedGoalList, type UnifiedGoalDisplayItem } from "../_components/UnifiedGoals";
import { CoachNudge } from "../CoachNudges";
import { AssignSuggestion, CheckNow, FeedbackForm, NoteForm, RuleForm, TopicForm } from "../forms";
import { BlockHeading, BlockPlan, TOPIC_STATUS } from "./blocks";
import { CoachProblemsEditor, HideRatingsScope } from "./CoachProblemsEditor";
import { Bars, Dashboard } from "./dashboard";
import { FeedbackList, Notebook } from "./notebook";
import { PastCoachesHistory } from "./past-history";
import { RuleConformanceCharts, RuleConformanceStrip } from "./rule-charts";
import { type Running, type Session, SessionClock, SessionControl, StillThere, StopButton } from "./sessions";
import { SessionLog, TopicCard, TopicPlan } from "./topics";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATE_BADGE: Record<AssignmentState, { label: string; className: string }> = {
  done: { label: "✓ DONE", className: "bg-phosphor text-console" },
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
  pass: { label: "✓ PASS", className: "bg-phosphor text-console" },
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
type Note = NonNullable<Awaited<ReturnType<typeof notesFor>>>[number];
type Topic = Awaited<ReturnType<typeof topics>>[number];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x)}`;
/** " (+3)": how far a number moved from the period before, or nothing when either side has none. */
const delta = (now: number | null, before: number | null, show: (x: number) => string | number = (x) => x) =>
  now === null || before === null ? "" : ` (${now >= before ? "+" : "−"}${show(Math.abs(now - before))})`;

const empty = (text: string) => <p className="font-term text-xl text-ink/70">&gt; {text}</p>;

/**
 * Read-only / trainee view of a problem set (coaches & self-coaches get <CoachProblemsEditor>).
 * Paired trainees can also remove their own `source = "self"` items.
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
          <li key={a.id} className="flex flex-wrap items-start gap-2 py-2.5 text-sm">
            <span className={`${badge} ${state.className}`}>{state.label}</span>
            {a.source === "self" && <Badge tone="info">Self</Badge>}
            <div className="min-w-0 flex-1">
              <TrackedProblemLink
                href={assignmentUrl(a)}
                source="coach"
                problemKey={link ? `coach-${a.id}` : a.problemKey.replace("-", "")}
                rating={a.rating}
                isPrivate={Boolean(link || a.groupCode)}
                className="font-medium hover:underline"
              >
                {!link && `${a.problemKey.replace("-", "")} · `}
                <UserText as="span" text={a.name} />
              </TrackedProblemLink>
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
            <OpenInIdeLink
              problem={{
                source: "coach",
                key: link ? `coach-${a.id}` : a.problemKey.replace("-", ""),
                label: a.name,
                url: assignmentUrl(a),
                isPrivate: Boolean(link || a.groupCode),
              }}
              sourcePage="coach"
            />
            {self && link && (
              <form action={markLinkAction}>
                <input type="hidden" name="assignment" value={a.id} />
                <input type="hidden" name="done" value={a.solvedAt ? "0" : "1"} />
                <Button type="submit" variant="secondary" size="sm">
                  {a.solvedAt ? "↺ Reopen" : "✓ Done"}
                </Button>
              </form>
            )}
            {self && a.source === "self" && (
              <form action={unassignAction}>
                <input type="hidden" name="assignment" value={a.id} />
                <Button type="submit" variant="ghost" size="sm">
                  Remove
                </Button>
              </form>
            )}
            {!a.solvedAt && <SessionControl what="assignment" id={a.id} running={running} self={self} serverNow={now.getTime()} />}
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

type SoloGoalRow = Awaited<ReturnType<typeof goals>>[number];

function mapSoloGoalsToDisplay(
  list: SoloGoalRow[],
  progressMap: Map<string, Awaited<ReturnType<typeof evaluateSoloGoalsBatch>> extends Map<string, infer V> ? V : never>,
  now: Date,
  canEditAll: boolean,
  canEditOwnSelf: boolean,
): UnifiedGoalDisplayItem[] {
  return list.map((g) => {
    const progress = progressMap.get(g.id) ?? {
      fraction: g.doneAt ? 1 : 0,
      done: Boolean(g.doneAt),
      from: 0,
      now: g.doneAt ? 1 : 0,
      target: g.target ?? 1,
      label: g.doneAt ? "Done" : "To do",
      detail: null,
      actionHref: null,
      actionLabel: null,
    };
    const late = !progress.done && Boolean(g.dueAt && g.dueAt <= now);
    const canEdit = canEditAll || (canEditOwnSelf && g.source === "self");
    return {
      id: g.id,
      kind: g.kind,
      title: g.title,
      source: g.source,
      dueLabel: g.dueAt ? dateTimeFmt.format(g.dueAt) : null,
      late,
      doneAt: g.doneAt ? g.doneAt.toISOString() : null,
      blockId: g.blockId,
      progress,
      canEdit,
      canMoveBlock: canEditAll,
    };
  });
}

/**
 * One member's coaching (1:1 paired OR Self-Coach mode), in 5 focused tabs:
 * - NEXT: what to work on now (active block, its topics, overdue, next problem).
 * - PLAN: unified blocks, topics, and problems (paired trainees can also add `Self` problems).
 * - TARGETS: unified auto-tracked goals (HIIT, solves, TLE, rating, contests, streak, GitGud, tracks, study time), contest rules, and reminders.
 * - PROGRESS: overview stats, primary charts, progressive-disclosure deep analytics, and past coaches.
 * - NOTES: private coach notes (coach/manager only), coach feedback (paired only), and notebook/cheat sheet.
 */
export default async function TraineePage({ params, searchParams }: PageProps<"/coach/[handle]">) {
  const me = await requireUser();
  let decodedHandle: string;
  try {
    decodedHandle = decodeURIComponent((await params).handle);
  } catch {
    notFound();
  }
  const [found, query] = await Promise.all([resolveUserByHandle(decodedHandle), searchParams]);
  if (!found) notFound();
  const access = await coachingAccess(me, found.user.id);
  if (!access) notFound();
  if (found.viaAlias) {
    redirect(buildCanonicalHandleRedirect("/coach", found.user.cfHandle, query));
  }
  const trainee = {
    id: found.user.id,
    handle: found.user.cfHandle,
    rating: found.user.cfRating,
    hidden: found.user.hidden,
    syncedAt: found.user.cfSyncedAt,
  };
  const pair = access.current;
  const isSelfCoach = access.role === "self_coach";
  const isHumanCoach = access.role === "coach";
  const edit = isHumanCoach || isSelfCoach;
  const isTraineeViewer = access.role === "self" || isSelfCoach;
  const canAddSelf = access.role === "self";
  const tabs: Tab[] = access.role === "past" ? ["progress"] : TABS;
  const rawTab = typeof query.tab === "string" ? query.tab : undefined;
  const resolved = rawTab ? ((TABS.includes(rawTab as Tab) ? rawTab : TAB_ALIAS[rawTab]) as Tab | undefined) : undefined;
  const tab: Tab = resolved && tabs.includes(resolved) ? resolved : tabs[0];
  const past = access.pairs.filter((p) => p.endedAt);

  const [set, goalList, notes, history, blockList, topicList, noteBook, feedback, chartList, myList, coachedTeams, goalFormOptions, now] =
    await Promise.all([
      pair && (tab === "plan" || tab === "next" || tab === "progress") ? problemSet(pair.id, trainee.id) : [],
      pair && tab === "targets" ? goals(pair.id, trainee.id, { withLegacyProgress: false }) : [],
      pair && tab === "notes" && (access.role === "coach" || access.role === "manager") ? notesFor(access, pair.id) : null,
      tab === "progress" && past.length > 0
        ? Promise.all(
            past.map(async (p) => {
              const [pSet, pGoals, pTopics, pNotes, pFeedback] = await Promise.all([
                problemSet(p.id, trainee.id),
                goals(p.id, trainee.id, { withLegacyProgress: false }),
                topics(p.id),
                notesFor(access, p.id),
                feedbackFor(access, p.id),
              ]);
              return { pair: p, set: pSet, goals: pGoals, topics: pTopics, notes: pNotes, feedback: pFeedback ?? [] };
            }),
          )
        : [],
      pair && (tab === "plan" || tab === "targets" || tab === "next" || tab === "progress") ? blocks(pair.id) : [],
      pair && (tab === "plan" || tab === "next") ? topics(pair.id) : [],
      tab === "notes" ? notebook(access, trainee.id) : null,
      pair && pair.mode === "paired" && (tab === "notes" || tab === "plan") ? feedbackFor(access, pair.id) : null,
      pair && tab === "progress" ? charts(pair.id) : [],
      isHumanCoach ? myTrainees(me.id) : [],
      isHumanCoach ? listTeamsCoachedByUser(me.id) : [],
      pair && tab === "targets" && (edit || canAddSelf) ? getGoalFormOptions() : Promise.resolve({ hiitEditions: [], tracks: [] }),
      serverNow().then((t) => new Date(t)),
    ]);

  // Blocks: each one's state today, the open ones new items can go into (the active one first picked).
  const today = dayKey(now);
  const states = new Map(blockList.map((b) => [b.id, blockState(b, today)]));
  const open = blockList.filter((b) => states.get(b.id) !== "past");
  const allBlocksChoice = blockList.length ? { blocks: blockList.map((b) => ({ id: b.id, name: b.name })), picked: null } : undefined;
  const needsPlanTracker = tab === "plan" && Boolean(pair) && blockList.some((b) => states.get(b.id) !== "upcoming");

  const hintIds = pair && pair.mode === "paired" && (tab === "plan" || tab === "next") ? set.map((a) => a.id) : [];
  const allPastGoals = tab === "progress" ? history.flatMap((h) => h.goals) : [];
  const [tracker, tleSummary, hints, ruleList, reminderRulesMap, notifyPair, tries, running, sessionList, goalProgressMap, pastGoalProgress] =
    await Promise.all([
      (tab === "progress" && access.role !== "past") || needsPlanTracker ? trackerData(trainee.id) : null,
      tab === "progress" ? sheetSummary(trainee.id) : null,
      hintIds.length === 0 ? [] : access.role === "self" ? traineeHints(hintIds) : hintsFor(hintIds),
      pair && (tab === "targets" || tab === "next" || tab === "progress") ? ruleResults(pair.id, trainee.id, now) : [],
      pair && isHumanCoach && tab === "targets" ? getReminderRulesForScope(pair.id) : null,
      pair && isHumanCoach && (tab === "targets" || tab === "plan")
        ? Promise.all([previewAudienceReach([trainee.id], { category: "coaching" }), getNotifyConfig()])
        : ([null, null] as const),
      pair && edit && tab === "plan" ? unsolvedTries(trainee.id, pair.id) : [],
      pair && (tab === "next" || tab === "plan") ? runningSession(pair.id) : null,
      pair && ((access.role !== "self" && tab === "plan") || tab === "progress") ? pairSessions(pair.id) : [],
      pair && tab === "targets" && goalList.length > 0 ? evaluateSoloGoalsBatch(trainee, pair.id, goalList, now) : new Map(),
      allPastGoals.length > 0
        ? evaluateSoloGoalsBatch(
            trainee,
            history.map((h) => h.pair.id),
            allPastGoals,
            now,
          )
        : new Map(),
    ]);
  const [traineeReach, notifyGlobal] = notifyPair;
  const act = tracker && tab === "progress" && access.role !== "past" ? activity(tracker.list, now) : null;
  const sum = assignmentSummary(set, now);
  const road = pair && tab === "next" ? roadmap({ blocks: blockList, set, rules: ruleList }, now) : null;
  const shownSessions = access.role === "self" ? [] : sessionList;
  const solveTimes =
    tab === "progress" && access.role !== "past"
      ? solveTimeByRating(
          set
            .filter((a) => a.solvedAt)
            .map((a) => ({ rating: a.rating, ms: sessionTotal(sessionList.filter((s) => s.assignmentId === a.id), now) })),
        )
      : [];

  // PROGRESS's time frame; one that doesn't apply (no coach, no active block, bad dates) shows the last 30 days.
  const frame = FRAMES.find((f) => f === query.frame) ?? "30d";
  const asText = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const activeBlock = blockList.find((b) => states.get(b.id) === "active");
  const framed = frameWindow(frame, now, { pairStart: pair?.startedAt, block: activeBlock, from: asText(query.from), to: asText(query.to) });
  const win = framed ?? frameWindow("30d", now, {})!;
  const span = (from: Date, to: Date) => `${fullDateFmt.format(from)} – ${fullDateFmt.format(new Date(to.getTime() - 1))}`;
  const nums =
    tracker && tab === "progress" && access.role !== "past"
      ? {
          now: frameNumbers(tracker.list, tracker.history, win.from, win.to),
          before: frameNumbers(tracker.list, tracker.history, win.prevFrom, win.from),
        }
      : null;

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
      <div key={g.block?.id ?? "none"} className="space-y-2">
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

  const switcher: SwitcherEntity[] = isHumanCoach
    ? [
        ...myList.flatMap((t) =>
          t.handle
            ? [
                {
                  kind: "solo" as const,
                  key: `solo:${t.handle}`,
                  label: t.handle,
                  rating: t.rating,
                  href: `/coach/${encodeURIComponent(t.handle)}?${switchQuery}`,
                },
              ]
            : [],
        ),
        ...coachedTeams.map((tm) => ({
          kind: "team" as const,
          key: `team:${tm.slug}`,
          label: tm.name,
          contestLabel: tm.contestLabel,
          href: `/coach/teams/${tm.slug}?tab=${tab}`,
        })),
      ]
    : [];

  const requestedTopic = asText(query.topic);
  const activeTopic = tab === "plan" && requestedTopic && topicList.some((t) => t.id === requestedTopic) ? requestedTopic : null;
  const topicFilterHref = (topicId: string) => `${href("plan")}&topic=${topicId}`;
  const activeBlockTopics = road?.active ? topicList.filter((t) => t.blockId === road.active!.block.id) : [];

  // PLAN grouping: every topic renders with its linked problems directly inside;
  // problems with no topic (or orphaned topicId) sit under their block's general list.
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
        isSelfCoach={isSelfCoach}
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
        status={isTraineeViewer || edit}
        edit={edit}
        self={isTraineeViewer}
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
          <div className="pt-1">
            <AddProblemDialog
              pairId={pair!.id}
              blocks={choice.blocks}
              topics={topicList.map((tp) => ({ id: tp.id, title: tp.title }))}
              defaultBlockId={t.blockId ?? choice.picked}
              defaultTopicId={t.id}
              triggerLabel="+ Add problem"
              triggerVariant="secondary"
              canOrganize
            />
          </div>
        )}
      </TopicCard>
    );
  };

  // The tabs as a SideMenu, only the ones this viewer has.
  const menu: MenuGroup[] = MENU.map((g) => ({ title: g.title, items: g.items.filter((s) => tabs.includes(s.id)) })).filter((g) => g.items.length);
  // Fresh Codeforces data for whoever works with the trainee (a hidden trainee's data only refreshes for themselves).
  const fresh = isTraineeViewer || (access.role !== "past" && !trainee.hidden);
  const stale = !trainee.syncedAt || now.getTime() - trainee.syncedAt.getTime() > 5 * 60_000;
  const noCoach = empty(
    `no active workspace right now${access.role === "self" ? ": start Self-Coach mode or join the pool on the Coaching page." : "."}`,
  );

  const hasUnstartedHints = set.some((a) => !a.solvedAt && !a.startedAt && hints.some((h) => h.assignmentId === a.id));
  const anyRuleOn = ruleList.some((r) => Boolean(r.onSince));
  const activeRemindersCount = reminderRulesMap
    ? [...reminderRulesMap.values()].filter((r) => r.enabled).length
    : 0;

  const roleMeta: { label: string; tone: "accent" | "info" | "neutral" | "success" | "warning"; subtitle: string } =
    isSelfCoach
      ? {
          label: "Self-Coach",
          tone: "info",
          subtitle: "Your personal training plan — active Self goals and open problems carry over automatically if you join a coach later.",
        }
      : access.role === "self"
        ? {
            label: "Your Plan",
            tone: "success",
            subtitle: "Your coach's training plan. You can also add your own Self goals and extra practice items.",
          }
        : isHumanCoach
          ? {
              label: "Coach View",
              tone: "accent",
              subtitle: "Plan topics, problems, and auto-tracked goals for this trainee.",
            }
          : access.role === "past"
            ? {
                label: "Past Coach",
                tone: "neutral",
                subtitle: "Read-only archive of your previous coaching period together.",
              }
            : {
                label: "Manager View",
                tone: "warning",
                subtitle: "Coaching workspace overview.",
              };

  const body = (
    <>
      {tab === "next" && (
        <HideRatingsScope
          key="coach-next"
          focusTitle={`${trainee.handle} · Up Next`}
          focusSubtitle={road?.active ? road.active.block.name : "Active study queue"}
          allowBlindSolve={Boolean(road && (road.overdue.length > 0 || road.next))}
          showTimer={!running}
          statusSlot={
            running ? (
              <Badge tone="warning" className="font-mono">
                ● Study session active
              </Badge>
            ) : undefined
          }
        >
          <Window title="NEXT.EXE">
            {road ? (
              <div className="space-y-4">
                {edit && topicList.length === 0 && set.length === 0 && (
                  <CoachNudge
                    id={isSelfCoach ? "self-next-start-plan" : "coach-next-start-plan"}
                    text={
                      isSelfCoach
                        ? "Get started by adding your first problems on PLAN or setting an auto-tracked HIIT / Solves / TLE goal on TARGETS."
                        : "Get started by creating a 2–4 week Training Block, adding Topics, or pasting Codeforces problems on PLAN."
                    }
                    action={{ label: "OPEN PLAN ▶", href: href("plan") }}
                  />
                )}
                {isTraineeViewer && !running && (road.next || road.overdue.length > 0) && (
                  <div data-focus-hide="true">
                    <CoachNudge
                      id="trainee-next-timer"
                      text="Press ⏱ STUDY TIMER when working on a problem to build your Time-to-Solve chart, or toggle Study Focus & Blind Solve above."
                    />
                  </div>
                )}
                {running && (
                  <div className="flex flex-wrap items-center gap-2 border-2 border-line bg-amber/30 p-2 text-sm">
                    <span className="label">Studying now</span>
                    <span className="min-w-0 flex-1">
                      <UserText as="span" text={running.name} />
                    </span>
                    <SessionClock startedAt={running.startedAt} serverNow={now.getTime()} />
                    <StillThere running={running} self={isTraineeViewer} />
                    {isTraineeViewer && <StopButton />}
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
                          <Link key={t.id} href={topicFilterHref(t.id)} className="inline-flex items-center gap-1 border border-line bg-surface px-1.5 py-0.5 hover:bg-subtle hover:text-title">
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
                  <div className="space-y-4">
                    {road.overdue.length > 0 && (
                      <div className="space-y-1">
                        <h2 className="label">Overdue</h2>
                        <SetList set={road.overdue} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={isTraineeViewer} running={running} />
                      </div>
                    )}
                    {road.next && (
                      <div className="space-y-1">
                        <h2 className="label">Next problem</h2>
                        <SetList set={[road.next]} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={isTraineeViewer} running={running} />
                      </div>
                    )}
                  </div>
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
                  <div data-focus-hide="true" className="space-y-1">
                    <h2 className="label">Next block</h2>
                    <BlockHeading block={road.upcoming} state="upcoming" />
                  </div>
                )}
                {!road.active && !road.overdue.length && !road.next && !road.windows.length && !road.upcoming &&
                  empty(
                    `nothing open${isSelfCoach ? ": add problems on PLAN or goals on TARGETS." : access.role === "self" ? ": add a Self problem on PLAN or wait for your coach." : edit ? ": add topics or problems on PLAN." : "."}`,
                  )}
              </div>
            ) : (
              noCoach
            )}
          </Window>
        </HideRatingsScope>
      )}

      {tab === "plan" && (
        <HideRatingsScope
          key="coach-plan"
          focusTitle={`${trainee.handle} · Training Plan`}
          focusSubtitle={activeTopic ? (topicList.find((t) => t.id === activeTopic)?.title ?? "Topic study") : `${sum.done}/${sum.total} problems done`}
          allowBlindSolve={Boolean(pair && set.length > 0)}
          showTimer={!running}
          statusSlot={
            running ? (
              <Badge tone="warning" className="font-mono">
                ● Study session active
              </Badge>
            ) : undefined
          }
        >
          <Window
            title={pair ? `TRAINING_PLAN (${sum.done}/${sum.total} DONE${sum.overdue ? ` · ${sum.overdue} OVERDUE` : ""})` : "TRAINING_PLAN.EXE"}
            barRight={
              pair && edit ? (
                <AddProblemDialog
                  pairId={pair.id}
                  blocks={choice.blocks}
                  topics={topicList.map((t) => ({ id: t.id, title: t.title }))}
                  defaultBlockId={choice.picked}
                  defaultTopicId={activeTopic}
                  triggerLabel="+ Add problem"
                  canOrganize
                />
              ) : pair && canAddSelf ? (
                <AddProblemDialog
                  pairId={pair.id}
                  triggerLabel="+ Add self problem"
                  triggerVariant="secondary"
                  canOrganize={false}
                  isSelfAddon
                />
              ) : undefined
            }
          >
          {pair ? (
            <div className="space-y-5">
              {fresh && access.role !== "manager" && <CheckNow handle={trainee.handle} synced={trainee.syncedAt ? agoShort(trainee.syncedAt, now) : "never"} />}

              {access.role === "self" && hasUnstartedHints && (
                <CoachNudge
                  id="trainee-plan-hints"
                  text="Your coach left timed hints on some problems — click 💡 START HINTS when you begin so clues unlock gradually if you get stuck."
                />
              )}

              {edit && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start gap-2">
                    <details className="w-full sm:w-auto">
                      <summary className="chip cursor-pointer list-none">+ Add topic</summary>
                      <div className="mt-2 border-2 border-line bg-surface p-3">
                        <TopicForm pair={pair.id} choice={choice} traineeReach={traineeReach} discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null} />
                      </div>
                    </details>
                    {tries.length > 0 && (
                      <details className="w-full sm:w-auto">
                        <summary className="chip cursor-pointer list-none">Unsolved tries ({tries.length})</summary>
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
                  <details className="w-full">
                    <summary className="chip cursor-pointer list-none">
                      {blockList.length ? `Blocks (${blockList.length})` : "+ Training block"}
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
                </div>
              )}

              {!edit && blockList.length > 0 && (
                <details>
                  <summary className="chip cursor-pointer list-none">▤ Block reports ({blockList.length})</summary>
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
                        className={`inline-flex items-center gap-1 border-2 border-line px-2 py-0.5 text-xs font-semibold ${picked ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-subtle hover:text-title"}`}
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

              {activeTopic ? (
                renderTopicWithProblems(topicList.find((t) => t.id === activeTopic)!, 0, 1)
              ) : topicList.length === 0 && set.length === 0 ? (
                empty(
                  edit
                    ? "nothing planned yet: click + Add problem above or add a topic."
                    : canAddSelf
                      ? "nothing assigned yet — click + Add self problem to log your own practice."
                      : "nothing assigned yet.",
                )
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
            </div>
          ) : (
            noCoach
          )}
          </Window>
        </HideRatingsScope>
      )}

      {tab === "targets" && (
        <>
          <Window
            title={pair ? `GOALS (${goalList.length})` : "GOALS.EXE"}
            barRight={
              pair && (edit || canAddSelf) ? (
                <GoalFormDialog
                  scope="solo"
                  pairId={pair.id}
                  options={goalFormOptions}
                  blocks={edit ? choice.blocks : undefined}
                  defaultBlockId={edit ? choice.picked : null}
                  triggerLabel={canAddSelf ? "+ Add self goal" : "+ Add goal"}
                  triggerVariant={canAddSelf ? "secondary" : "primary"}
                  notifyOption={isHumanCoach}
                />
              ) : undefined
            }
          >
            {pair ? (
              <div className="space-y-4">
                {blockList.length > 0 ? (
                  grouped(goalList, (items, none) => (
                    <UnifiedGoalList
                      scope="solo"
                      goals={mapSoloGoalsToDisplay(items, goalProgressMap, now, edit, canAddSelf)}
                      blocks={choice.blocks}
                      emptyText={none || "No goals in this block yet."}
                    />
                  ))
                ) : (
                  <UnifiedGoalList
                    scope="solo"
                    goals={mapSoloGoalsToDisplay(goalList, goalProgressMap, now, edit, canAddSelf)}
                    blocks={choice.blocks}
                    emptyText={
                      edit || canAddSelf
                        ? "No goals yet — click + Add goal to track HIIT, solves, TLE CP-31, rating, contests, streaks, GitGud, tracks, or study time."
                        : "No goals set yet."
                    }
                  />
                )}
              </div>
            ) : (
              noCoach
            )}
          </Window>

          {pair && (
            <details
              open={anyRuleOn}
              className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-pixel text-[10px] text-title">CONTEST RULES</span>
                  {ruleList.map((r) => (
                    <Badge key={r.rule} tone={r.onSince ? "success" : "neutral"}>
                      {RULE_LABELS[r.rule]}: {r.onSince ? "ON" : "OFF"}
                    </Badge>
                  ))}
                </div>
                <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
                  ▾
                </span>
              </summary>
              <div className="space-y-4 border-t-2 border-line-soft p-4">
                <p className="text-xs text-ink/75">
                  Checked after every live Codeforces contest (rated or not). Each rule runs by rating or division letter.
                </p>
                {ruleList.map((r) => {
                  const byLetter = isLetterRule(r);
                  const letterPills = byLetter
                    ? CONTEST_TYPES.flatMap((t) => (r.targets?.[t.id] ? [{ label: t.label, letter: r.targets[t.id]! }] : []))
                    : [];
                  return (
                    <div key={r.rule} className="space-y-2.5 border-2 border-line-soft bg-panel/40 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="label">{RULE_LABELS[r.rule]}</h2>
                        <Badge tone={r.onSince ? "success" : "neutral"}>
                          {r.onSince ? `ON SINCE ${fullDateFmt.format(r.onSince).toUpperCase()}` : "OFF"}
                        </Badge>
                        <Badge tone="neutral">{byLetter ? "BY LETTER" : "BY RATING"}</Badge>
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
                            ⚙ {r.onSince ? `Edit ${RULE_LABELS[r.rule]}` : `Configure ${RULE_LABELS[r.rule]}`}
                          </summary>
                          <div className="mt-2 border-2 border-line bg-surface p-3">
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
            </details>
          )}

          {pair && isHumanCoach && reminderRulesMap && (
            <details
              open={activeRemindersCount > 0}
              className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-pixel text-[10px] text-title">SMART REMINDERS</span>
                  <Badge tone={activeRemindersCount > 0 ? "success" : "neutral"}>
                    {activeRemindersCount > 0 ? `${activeRemindersCount} active` : "Off"}
                  </Badge>
                </div>
                <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
                  ▾
                </span>
              </summary>
              <div className="space-y-3 border-t-2 border-line-soft p-4">
                <p className="text-sm text-ink/80">
                  Automatic, cooldown-protected nudges for your trainee when problems in an active block are still unsolved or they&apos;ve been quiet.
                </p>
                <ReminderRuleForm kind="coach_block_unsolved" scopeId={pair.id} initial={reminderRulesMap.get("coach_block_unsolved")} />
                <ReminderRuleForm kind="coach_inactive" scopeId={pair.id} initial={reminderRulesMap.get("coach_inactive")} />
              </div>
            </details>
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
              <Button type="submit" variant="primary" size="sm">Show</Button>
            </form>
            <p className="mb-3 font-term text-lg text-ink/75">
              {framed ? "" : `> no ${frame === "pair" ? "workspace yet" : frame === "block" ? "active block" : "valid dates"}: showing the last 30 days. `}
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

          <div className="grid gap-5 xl:grid-cols-2">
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
          </div>

          <details className="group rounded-[2px] border-2 border-line bg-surface shadow-[3px_3px_0_0_var(--color-shadow)]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 hover:bg-panel/60">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-pixel text-[10px] text-title">MORE ANALYTICS &amp; CUSTOM CHARTS</span>
                <span className="text-xs text-ink/65">
                  TLE CP-31, heatmap, difficulty, time-to-solve{saved.length > 0 ? `, ${saved.length} custom` : ""}
                </span>
              </div>
              <span className="inline-block font-mono text-xs text-ink/65 transition-transform group-open:rotate-180" aria-hidden>
                ▾
              </span>
            </summary>
            <div className="space-y-5 border-t-2 border-line-soft p-4">
              {tleSummary && (
                <Window title="TLE_CP31.TXT">
                  <TleProgress summary={tleSummary} isMe={isTraineeViewer} />
                </Window>
              )}
              {pair && ruleList.some((r) => r.onSince && r.contests.some((c) => c.result !== "none")) && (
                <Window title="UPSOLVE_CONFORMANCE.EXE">
                  <RuleConformanceCharts rules={ruleList} />
                </Window>
              )}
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
                  <Dashboard pairId={pair.id} list={saved} edit={edit} />
                </Window>
              )}
            </div>
          </details>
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
            const pMap = pastGoalProgress;
            return {
              id: h.pair.id,
              coachLabel:
                h.pair.mode === "self" ? (
                  <Badge tone="info">Self-Coach</Badge>
                ) : h.pair.coachHandle ? (
                  <Handle handle={h.pair.coachHandle} rating={h.pair.coachRating} />
                ) : (
                  "deleted member"
                ),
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
                      <UnifiedGoalList
                        scope="solo"
                        goals={mapSoloGoalsToDisplay(h.goals, pMap, now, false, false)}
                        writable={false}
                      />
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
        <FocusModeShell
          key="coach-notes"
          title={`${trainee.handle} · Study Notes`}
          subtitle="Notebook, scratchpad & coach feedback"
          mode="study"
          triggerLabel="Study Focus"
          showTimer
        >
          <div className="space-y-5">
            {(access.role === "coach" || access.role === "manager") && (
              <Window title="PRIVATE_NOTES.EXE">
                {pair && notes ? (
                  <div className="space-y-4">
                    <p className="text-xs text-ink/70">Only you and coaching managers can see these notes — never the trainee.</p>
                    {isHumanCoach && <NoteForm pair={pair.id} />}
                    <NoteList list={notes} edit={isHumanCoach} />
                  </div>
                ) : (
                  noCoach
                )}
              </Window>
            )}
            {pair && pair.mode === "paired" && feedback && (
              <Window title={`COACH_FEEDBACK (${feedback.length})`}>
                <div className="space-y-4">
                  {isHumanCoach && <FeedbackForm pair={pair.id} />}
                  <FeedbackList list={feedback} edit={isHumanCoach} />
                </div>
              </Window>
            )}
            {noteBook && <Notebook list={noteBook} edit={isTraineeViewer} handle={trainee.handle} />}
          </div>
        </FocusModeShell>
      )}
    </>
  );

  return (
    <>
      {fresh && <ProfileRefresher handle={trainee.handle} stale={stale} />}
      <CoachingWorkspaceShell
        breadcrumbs={[
          { label: "Coaching", href: "/coach" },
          { label: trainee.handle },
        ]}
        title={<Handle handle={trainee.handle} rating={trainee.rating} />}
        subtitle={roleMeta.subtitle}
        icon={isSelfCoach ? "🧭" : "👤"}
        roleLabel={roleMeta.label}
        roleTone={roleMeta.tone}
        actions={
          isSelfCoach ? (
            <ButtonLink href="/coach" variant="secondary" size="sm">
              Find a coach
            </ButtonLink>
          ) : undefined
        }
        switcher={switcher}
        currentEntityKey={`solo:${trainee.handle}`}
        menuGroups={menu}
        currentTab={tab}
        tabHref={(id) => href(id as Tab)}
        tourAnchor="coach-plan"
      >
        {body}
      </CoachingWorkspaceShell>
    </>
  );
}
