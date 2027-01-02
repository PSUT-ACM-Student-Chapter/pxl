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
import { Badge, Button, ButtonLink, Card, FocusModeShell, Inset } from "@/components/ui";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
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
import {
  activity,
  assignmentState,
  assignmentSummary,
  assignmentUrl,
  blockState,
  byBlock,
  type AssignmentState,
  type ChartBy,
  type ChartCount,
  type ChartItem,
  chartRows,
  type Frame,
  FRAMES,
  frameNumbers,
  frameWindow,
  isLink,
  roadmap,
  type RuleName,
  sessionTotal,
  solveTimeByRating,
  submissionUrl,
} from "@/lib/coach-stats";
import { topics } from "@/lib/coach-topics";
import { blocks, coachingAccess, goals, hintsFor, myTrainees, notesFor, problemSet, ruleResults, trackerData, traineeHints, unsolvedTries } from "@/lib/coaching";
import { getNotifyConfig, previewAudienceReach } from "@/lib/notify";
import { getReminderRulesForScope } from "@/lib/reminders";
import { ammanMidnight, dayKey } from "@/lib/scoring";
import { sheetSummary } from "@/lib/sheet";
import { listTeamsCoachedByUser } from "@/lib/team-coaching";
import { ConfirmSubmit } from "../../training/forms";
import { deleteNoteAction, markLinkAction, openHintAction, startAssignmentAction, unassignAction } from "../actions";
import { CoachingWorkspaceShell, type SwitcherEntity } from "../_components/CoachingWorkspaceShell";
import { ContestRulesPanel } from "../_components/ContestRulesPanel";
import { PlanWorkspaceClient, type PlanBlockItem } from "../_components/PlanWorkspaceClient";
import { ProgressFrameBar } from "../_components/ProgressFrameBar";
import { GoalFormDialog, UnifiedGoalList, type UnifiedGoalDisplayItem } from "../_components/UnifiedGoals";
import { CoachNudge } from "../CoachNudges";
import { FeedbackForm, NoteForm } from "../forms";
import { BlockHeading, TOPIC_STATUS } from "./blocks";
import { HideRatingsScope } from "./CoachProblemsEditor";
import { Bars, Dashboard } from "./dashboard";
import { FeedbackList, Notebook } from "./notebook";
import { PastCoachesHistory } from "./past-history";
import { RuleConformanceCharts } from "./rule-charts";
import { type Running, type Session, SessionClock, SessionControl, StillThere, StopButton } from "./sessions";
import { SessionLog, TopicPlan } from "./topics";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const STATE_META: Record<AssignmentState, { label: string; tone: "success" | "neutral" | "danger" }> = {
  done: { label: "✓ Done", tone: "success" },
  open: { label: "To do", tone: "neutral" },
  overdue: { label: "Overdue", tone: "danger" },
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
    if (!self) return <p className="text-xs text-ink/65">{hints.length} hint{hints.length === 1 ? "" : "s"}, not started.</p>;
    return a.solvedAt ? null : (
      <form action={startAssignmentAction} className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        <input type="hidden" name="assignment" value={a.id} />
        <Button type="submit" variant="secondary" size="sm">
          💡 Start hints ({hints.length})
        </Button>
        <span className="text-ink/70">Hints unlock over time once you start.</span>
      </form>
    );
  }
  return (
    <ul className="mt-1 space-y-1 text-xs">
      <li className="text-ink/65">Hints started {dateTimeFmt.format(a.startedAt)}.</li>
      {hints.map((h) => (
        <li key={h.id} className="flex flex-wrap items-start gap-2">
          <span className="font-mono font-semibold text-title">Hint {h.position}:</span>
          {h.body !== null && <UserText className="min-w-0 flex-1 whitespace-pre-wrap" text={h.body} />}
          <span className="text-ink/65">
            {!h.unlocked
              ? `unlocks ${dateTimeSecFmt.format(h.unlocksAt!)}`
              : h.openedAt
                ? `opened ${dateTimeFmt.format(h.openedAt)}`
                : !self && "unlocked, not opened"}
          </span>
          {self && h.unlocked && !h.openedAt && (
            <form action={openHintAction}>
              <input type="hidden" name="hint" value={h.id} />
              <Button type="submit" variant="secondary" size="sm">
                Open hint
              </Button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

const RULE_LABELS: Record<RuleName, string> = { minimum: "Bare Minimum", stretch: "Stretch" };
type Linked = { key: string; rating: number | null; inTime?: boolean; solvedAt?: Date | null };

/** A contest's problems as links with their ratings; `marks` adds ✓, ✓ late or ✗. */
function ProblemLinks({ list, marks = false }: { list: Linked[]; marks?: boolean }) {
  return list.map((p, i) => (
    <span key={p.key}>
      {i > 0 && " · "}
      <a href={problemUrl(p.key)} target="_blank" rel="noreferrer" className="hover:underline">
        {p.key.replace("-", "")}
      </a>{" "}
      {p.rating ?? "unrated"}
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

const empty = (text: string) => (
  <Inset tone="neutral" className="text-sm text-ink/75">
    {text}
  </Inset>
);

/**
 * Clean problem list for NEXT and Past Coaches archive (PLAN uses PlanWorkspaceClient).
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
  none = "Nothing assigned yet.",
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
    <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
      {set.map((a) => {
        const link = isLink(a.problemKey);
        const st = assignmentState(a, now);
        const state = STATE_META[st];
        const mine = hints.filter((h) => h.assignmentId === a.id);
        const said = feedback.filter((f) => f.assignmentId === a.id);
        const sub = submissionUrl(a.problemKey, a.submissionId, a.groupCode);
        const topic = showTopic && a.topicId ? topicById.get(a.topicId) : undefined;
        return (
          <li key={a.id} className="flex flex-wrap items-start gap-2.5 px-3 py-2.5 text-sm">
            <Badge tone={state.tone}>{state.label}</Badge>
            {a.source === "self" && <Badge tone="info">Self</Badge>}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <TrackedProblemLink
                  href={assignmentUrl(a)}
                  source="coach"
                  problemKey={link ? `coach-${a.id}` : a.problemKey.replace("-", "")}
                  rating={a.rating}
                  isPrivate={Boolean(link || a.groupCode)}
                  className="font-semibold text-title hover:underline"
                >
                  {!link && `${a.problemKey.replace("-", "")} · `}
                  <UserText as="span" text={a.name} />
                </TrackedProblemLink>
                {a.rating && (
                  <span className="font-mono text-xs text-ink/65 group-data-[hide-ratings=1]/ratings:hidden">
                    *{a.rating}
                  </span>
                )}
                {a.dueAt && (
                  <span className={`font-mono text-xs ${st === "overdue" ? "font-semibold text-signal" : "text-ink/65"}`}>
                    Due {dateTimeFmt.format(a.dueAt)}
                  </span>
                )}
                {a.groupCode && (
                  <a href={`https://codeforces.com/group/${a.groupCode}`} target="_blank" rel="noreferrer" className="text-xs text-acm-dark underline">
                    join group ↗
                  </a>
                )}
                {topic &&
                  (topicHref ? (
                    <Link
                      href={topicHref(topic.id)}
                      className="rounded-[2px] border border-line-soft bg-panel px-1.5 py-0.5 text-xs text-ink/80 hover:border-line hover:text-title"
                    >
                      <UserText as="span" text={topic.title} />
                    </Link>
                  ) : (
                    <Badge tone="neutral">
                      <UserText as="span" text={topic.title} />
                    </Badge>
                  ))}
              </div>
              {a.groupCode && (
                <p className="text-xs text-ink/70">
                  Join the group first, and link your Codeforces API key in{" "}
                  <Link href="/me" className="underline">
                    Settings
                  </Link>{" "}
                  so it ticks off when you solve it.
                </p>
              )}
              {a.note && <UserText className="text-xs text-ink/80" text={a.note} />}
              <SessionLog list={sessions.filter((s) => s.assignmentId === a.id)} now={now} />
              {mine.length > 0 && <HintList a={a} hints={mine} self={self} />}
              {sub && (
                <a href={sub} target="_blank" rel="noreferrer" className="block text-xs text-acm-dark hover:underline">
                  Accepted submission ↗
                </a>
              )}
              <FeedbackList list={said} edit={false} bare />
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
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
                  <Button type="submit" variant={a.solvedAt ? "ghost" : "secondary"} size="sm">
                    {a.solvedAt ? "Reopen" : "✓ Done"}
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
            </div>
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
  // Coaches land directly on PLAN to manage blocks/topics/problems; students & self-coaches land on NEXT.
  const defaultTab: Tab = isHumanCoach && tabs.includes("plan") ? "plan" : tabs[0];
  const tab: Tab = resolved && tabs.includes(resolved) ? resolved : defaultTab;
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

  // Blocks: each one's state today, the open ones new items can go into (soonest-ending active block first).
  const today = dayKey(now);
  const states = new Map(blockList.map((b) => [b.id, blockState(b, today)]));
  const activeBlocksOrdered = blockList
    .filter((b) => states.get(b.id) === "active")
    .sort((a, b) => a.endsOn.localeCompare(b.endsOn) || a.startsOn.localeCompare(b.startsOn));
  const open = blockList.filter((b) => states.get(b.id) !== "past");

  const hintIds = pair && pair.mode === "paired" && (tab === "plan" || tab === "next") ? set.map((a) => a.id) : [];
  const allPastGoals = tab === "progress" ? history.flatMap((h) => h.goals) : [];
  const [tracker, tleSummary, hints, ruleList, reminderRulesMap, notifyPair, tries, running, sessionList, goalProgressMap, pastGoalProgress] =
    await Promise.all([
      tab === "progress" && access.role !== "past" ? trackerData(trainee.id) : null,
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

  // PROGRESS's time frame; supports selecting any started block when overlapping blocks are active.
  const frame = FRAMES.find((f) => f === query.frame) ?? "30d";
  const asText = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const requestedBlockId = asText(query.blockId);
  const pastBlocksNewestFirst = blockList
    .filter((b) => states.get(b.id) === "past")
    .sort((a, b) => b.endsOn.localeCompare(a.endsOn) || b.startsOn.localeCompare(a.startsOn));
  const requestedBlock = requestedBlockId
    ? blockList.find((b) => b.id === requestedBlockId && states.get(b.id) !== "upcoming")
    : undefined;
  const activeBlock = requestedBlock ?? activeBlocksOrdered[0] ?? pastBlocksNewestFirst[0];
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
  const choice = { blocks: open.map((b) => ({ id: b.id, name: b.name })), picked: activeBlocksOrdered[0]?.id ?? null };
  const grouped = <T extends { blockId: string | null }>(items: T[], render: (items: T[], none: string, blockId: string | null) => React.ReactNode) =>
    byBlock(items, blockList, today).map((g) => (
      <div key={g.block?.id ?? "none"} className="space-y-2">
        {blockList.length > 0 && <BlockHeading block={g.block} state={g.state} />}
        {render(g.items, blockList.length ? "Nothing here yet." : "", g.block?.id ?? null)}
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

  // Ordered blocks for PlanWorkspaceClient (block reports load lazily on demand when opened).
  const orderedPlanBlocks: PlanBlockItem[] =
    tab === "plan"
      ? byBlock([] as { blockId: string | null }[], blockList, today)
          .filter((g): g is { block: NonNullable<typeof g.block>; state: NonNullable<typeof g.state>; items: never[] } => g.block !== null && g.state !== null)
          .map(({ block: b, state }) => {
            const daysLeft =
              state === "active"
                ? Math.round((Date.parse(`${b.endsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1
                : null;
            return {
              id: b.id,
              name: b.name,
              startsOn: b.startsOn,
              endsOn: b.endsOn,
              state,
              daysLeft,
              dateRange: fullDateFmt.formatRange(ammanMidnight(b.startsOn), ammanMidnight(b.endsOn)),
              hasReport: state !== "upcoming",
            };
          })
      : [];

  const progressBlockOptions = byBlock([] as { blockId: string | null }[], blockList, today)
    .filter((g) => g.block !== null && g.state !== "upcoming")
    .map((g) => ({ id: g.block!.id, name: g.block!.name }));

  // The tabs as a SideMenu, only the ones this viewer has.
  const menu: MenuGroup[] = MENU.map((g) => ({ title: g.title, items: g.items.filter((s) => tabs.includes(s.id)) })).filter((g) => g.items.length);
  // Fresh Codeforces data for whoever works with the trainee (a hidden trainee's data only refreshes for themselves).
  const fresh = isTraineeViewer || (access.role !== "past" && !trainee.hidden);
  const stale = !trainee.syncedAt || now.getTime() - trainee.syncedAt.getTime() > 5 * 60_000;
  const noCoach = empty(
    `No active workspace right now${access.role === "self" ? " — start Self-Coach mode or join the pool on the Coaching page." : "."}`,
  );

  const hasUnstartedHints = set.some((a) => !a.solvedAt && !a.startedAt && hints.some((h) => h.assignmentId === a.id));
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
              subtitle: "Organize training blocks, topics, problems, and auto-tracked goals for this student.",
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
          focusSubtitle={
            road?.activeBlocks.length
              ? road.activeBlocks.length === 1
                ? road.activeBlocks[0].block.name
                : `${road.activeBlocks.length} active blocks`
              : "Active study queue"
          }
          allowBlindSolve={Boolean(road && (road.overdue.length > 0 || road.upNext.length > 0))}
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
            title="Up Next"
            barRight={
              pair ? (
                <ButtonLink href={href("plan")} variant="ghost" size="sm">
                  Full plan ▶
                </ButtonLink>
              ) : undefined
            }
          >
            {road ? (
              <div className="space-y-5">
                {edit && topicList.length === 0 && set.length === 0 && (
                  <CoachNudge
                    id={isSelfCoach ? "self-next-start-plan" : "coach-next-start-plan"}
                    text={
                      isSelfCoach
                        ? "Get started by creating a training block or adding problems on Plan, or setting auto-tracked goals on Targets."
                        : "Get started by creating a Training Block, adding Topics, or pasting Codeforces problems on Plan."
                    }
                    action={{ label: "Open Plan ▶", href: href("plan") }}
                  />
                )}
                {isTraineeViewer && !running && (road.upNext.length > 0 || road.overdue.length > 0) && (
                  <div data-focus-hide="true">
                    <CoachNudge
                      id="trainee-next-timer"
                      text="Click ⏱ Timer on any problem to build your Time-to-Solve chart, or toggle Study Focus & Blind Solve above."
                    />
                  </div>
                )}
                {running && (
                  <Card padding="sm" tone="warning" className="flex flex-wrap items-center gap-2.5 text-sm">
                    <Badge tone="warning">Studying now</Badge>
                    <span className="min-w-0 flex-1 font-semibold text-title">
                      <UserText as="span" text={running.name} />
                    </span>
                    <SessionClock startedAt={running.startedAt} serverNow={now.getTime()} />
                    <StillThere running={running} self={isTraineeViewer} />
                    {isTraineeViewer && <StopButton />}
                  </Card>
                )}

                {/* All active blocks (supports overlapping blocks cleanly) */}
                {road.activeBlocks.length > 0 && (
                  <div className="space-y-2">
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-ink/70">
                      {road.activeBlocks.length === 1 ? "Active Block" : `Active Blocks (${road.activeBlocks.length})`}
                    </h2>
                    <div className={`grid gap-3 ${road.activeBlocks.length > 1 ? "md:grid-cols-2" : ""}`}>
                      {road.activeBlocks.map(({ block: b, daysLeft, done, total }) => {
                        const bTopics = topicList.filter((t) => t.blockId === b.id);
                        return (
                          <Card key={b.id} padding="sm" tone="highlight" className="space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <Link
                                  href={`${href("plan")}#block-${b.id}`}
                                  className="text-sm font-bold text-title hover:underline"
                                >
                                  <UserText as="span" text={b.name} />
                                </Link>
                                <p className="text-xs text-ink/65">
                                  {fullDateFmt.formatRange(ammanMidnight(b.startsOn), ammanMidnight(b.endsOn))}
                                </p>
                              </div>
                              <Badge tone="success">
                                {daysLeft} day{daysLeft === 1 ? "" : "s"} left
                              </Badge>
                            </div>
                            <Meter label="Block progress" value={done} max={Math.max(1, total)} color="bg-acm">
                              {done}/{total} solved
                            </Meter>
                            {bTopics.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
                                {bTopics.map((t) => (
                                  <Link
                                    key={t.id}
                                    href={topicFilterHref(t.id)}
                                    className="inline-flex items-center gap-1 rounded-[2px] border border-line-soft bg-panel px-1.5 py-0.5 hover:border-line hover:text-title"
                                  >
                                    <span className={`inline-block h-2 w-2 rounded-[1px] border border-line ${TOPIC_STATUS[t.status].className}`} title={TOPIC_STATUS[t.status].word} />
                                    <UserText as="span" text={t.title} />
                                    {t.total > 0 && <span className="text-ink/65">({t.done}/{t.total})</span>}
                                  </Link>
                                ))}
                              </div>
                            )}
                          </Card>
                        );
                      })}
                    </div>
                  </div>
                )}

                {road.overdue.length > 0 && (
                  <div className="space-y-1.5">
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-signal">
                      Overdue ({road.overdue.length})
                    </h2>
                    <SetList set={road.overdue} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={isTraineeViewer} running={running} />
                  </div>
                )}

                {road.upNext.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-ink/70">
                        {road.upNext.length === 1 ? "Next problem" : `Up next (${road.upNext.length} of ${sum.open} open)`}
                      </h2>
                      {sum.open > road.upNext.length && (
                        <Link href={href("plan")} className="text-xs font-semibold text-acm-dark hover:underline">
                          View all in Plan ▶
                        </Link>
                      )}
                    </div>
                    <SetList set={road.upNext} now={now} plan={topicList} topicHref={topicFilterHref} hints={hints} self={isTraineeViewer} running={running} />
                  </div>
                )}

                {road.windows.length > 0 && (
                  <div className="space-y-1.5">
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-ink/70">Open contest rule windows</h2>
                    <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
                      {road.windows.map((w) => (
                        <li key={`${w.rule}-${w.contestId}`} className="space-y-1 px-3 py-2.5 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={w.rule === "minimum" ? "warning" : "info"}>{RULE_LABELS[w.rule]}</Badge>
                            <span className="min-w-0 flex-1 font-semibold text-title">{w.name}</span>
                            <span className="font-mono text-xs text-ink/65">due {dateTimeFmt.format(w.deadline)}</span>
                          </div>
                          <p className="text-xs text-ink/80">
                            {w.rule === "stretch"
                              ? w.targetLetter
                                ? `Solve ${w.left} more at ${w.targetLetter}+: `
                                : `Solve ${w.left} more rated ${w.bar}+: `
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

                {road.upcomingBlocks.length > 0 && (
                  <div data-focus-hide="true" className="space-y-1.5">
                    <h2 className="font-mono text-xs font-bold uppercase tracking-wide text-ink/70">
                      {road.upcomingBlocks.length === 1 ? "Upcoming block" : `Upcoming blocks (${road.upcomingBlocks.length})`}
                    </h2>
                    <div className="space-y-1.5">
                      {road.upcomingBlocks.map((b) => (
                        <Link
                          key={b.id}
                          href={`${href("plan")}#block-${b.id}`}
                          className="block rounded-[2px] border border-line-soft bg-panel/60 px-3 py-2 hover:border-line"
                        >
                          <BlockHeading block={b} state="upcoming" />
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

                {!road.activeBlocks.length && !road.overdue.length && !road.upNext.length && !road.windows.length && !road.upcomingBlocks.length &&
                  empty(
                    `Nothing open right now${isSelfCoach ? " — add problems on Plan or goals on Targets." : access.role === "self" ? " — add a Self problem on Plan or wait for your coach." : edit ? " — add blocks, topics, or problems on Plan." : "."}`,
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
            title={
              pair
                ? `Training Plan (${sum.done}/${sum.total} done${sum.overdue ? ` · ${sum.overdue} overdue` : ""})`
                : "Training Plan"
            }
          >
            {pair ? (
              <div className="space-y-4">
                {access.role === "self" && hasUnstartedHints && (
                  <CoachNudge
                    id="trainee-plan-hints"
                    text="Your coach left timed hints on some problems — click 💡 Start hints when you begin so clues unlock gradually if you get stuck."
                  />
                )}
                <PlanWorkspaceClient
                  pairId={pair.id}
                  traineeHandle={trainee.handle}
                  today={today}
                  nowMs={now.getTime()}
                  syncedLabel={trainee.syncedAt ? agoShort(trainee.syncedAt, now) : "never"}
                  canRefreshCf={fresh && access.role !== "manager"}
                  canEdit={edit}
                  isHumanCoach={isHumanCoach}
                  isTraineeViewer={isTraineeViewer}
                  canAddSelf={canAddSelf}
                  initialTopicId={activeTopic}
                  blocks={orderedPlanBlocks}
                  topics={topicList.map((t) => ({
                    id: t.id,
                    title: t.title,
                    link: t.link,
                    note: t.note,
                    blockId: t.blockId,
                    status: t.status,
                    statusAt: t.statusAt ? t.statusAt.toISOString() : null,
                    statusBy: t.statusBy ?? null,
                    done: t.done,
                    total: t.total,
                  }))}
                  assignments={set.map((a) => ({
                    id: a.id,
                    problemKey: a.problemKey,
                    name: a.name,
                    rating: a.rating,
                    note: a.note,
                    dueAt: a.dueAt ? a.dueAt.toISOString() : null,
                    assignedAt: a.assignedAt.toISOString(),
                    blockId: a.blockId,
                    topicId: a.topicId,
                    startedAt: a.startedAt ? a.startedAt.toISOString() : null,
                    groupCode: a.groupCode,
                    source: a.source,
                    solvedAt: a.solvedAt ? a.solvedAt.toISOString() : null,
                    submissionId: a.submissionId,
                  }))}
                  hints={hints.map((h) => ({
                    id: h.id,
                    assignmentId: h.assignmentId,
                    position: h.position,
                    body: h.body,
                    afterMin: h.afterMin,
                    unlocked: h.unlocked,
                    unlocksAt: h.unlocksAt ? h.unlocksAt.toISOString() : null,
                    openedAt: h.openedAt ? h.openedAt.toISOString() : null,
                  }))}
                  feedback={(feedback ?? []).map((f) => ({
                    id: f.id,
                    assignmentId: f.assignmentId,
                    body: f.body,
                    createdAt: f.createdAt.toISOString(),
                  }))}
                  sessions={shownSessions.map((s) => ({
                    id: s.id,
                    assignmentId: s.assignmentId,
                    topicId: s.topicId,
                    startedAt: s.startedAt.toISOString(),
                    endedAt: s.endedAt ? s.endedAt.toISOString() : null,
                    autoStopped: s.autoStopped,
                  }))}
                  running={running}
                  tries={tries.map((t) => ({
                    key: t.key,
                    name: t.name,
                    rating: t.rating,
                    wrong: t.wrong,
                    firstLabel: dayMonthFmt.format(t.firstAt),
                  }))}
                  traineeReach={traineeReach}
                  discordInviteUrl={notifyGlobal?.discordInviteUrl ?? null}
                />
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
            title={pair ? `Goals (${goalList.length})` : "Goals"}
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
            <ContestRulesPanel
              pairId={pair.id}
              nowMs={now.getTime()}
              canEdit={edit}
              rules={ruleList.map((r) => ({
                rule: r.rule,
                count: r.count,
                offset: r.offset,
                days: r.days,
                targets: r.targets,
                onSince: r.onSince ? r.onSince.toISOString() : null,
                contests: r.contests.map((c) => ({
                  contestId: c.contestId,
                  name: c.name,
                  contestType: c.contestType,
                  targetLetter: c.targetLetter,
                  bar: c.bar,
                  endsAt: c.endsAt.toISOString(),
                  deadline: c.deadline.toISOString(),
                  result: c.result,
                  problems: c.problems.map((p) => ({
                    key: p.key,
                    rating: p.rating,
                    solvedAt: p.solvedAt ? p.solvedAt.toISOString() : null,
                    inTime: p.inTime,
                  })),
                })),
              }))}
            />
          )}

          {pair && isHumanCoach && reminderRulesMap && (
            <CollapsibleCard
              defaultOpen={activeRemindersCount > 0}
              title="Smart Reminders"
              subtitle="Automatic cooldown-protected nudges for unsolved active blocks or inactivity."
              badge={
                <Badge tone={activeRemindersCount > 0 ? "success" : "neutral"}>
                  {activeRemindersCount > 0 ? `${activeRemindersCount} active` : "Off"}
                </Badge>
              }
              bodyClassName="space-y-3"
            >
              <ReminderRuleForm kind="coach_block_unsolved" scopeId={pair.id} initial={reminderRulesMap.get("coach_block_unsolved")} />
              <ReminderRuleForm kind="coach_inactive" scopeId={pair.id} initial={reminderRulesMap.get("coach_inactive")} />
            </CollapsibleCard>
          )}
        </>
      )}

      {tab === "progress" && act && tracker && nums && (
        <>
          <Window title="At a Glance">
            <ProgressFrameBar
              key={`${frame}-${activeBlock?.id ?? ""}-${asText(query.from) ?? ""}-${asText(query.to) ?? ""}`}
              initialFrame={frame}
              initialFrom={asText(query.from)}
              initialTo={asText(query.to)}
              initialBlockId={activeBlock?.id}
              blocks={progressBlockOptions}
            />
            <p className="mb-3 text-xs text-ink/70">
              {framed ? "" : `No ${frame === "pair" ? "workspace yet" : frame === "block" ? "started block" : "valid dates"} — showing the last 30 days. `}
              {span(win.from, win.to)}, compared to {span(win.prevFrom, win.from)}.
            </p>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {[
                ["Rating", trainee.rating ?? "unrated", null],
                ["Since last solve", act.daysSinceLast === null ? "never solved" : act.daysSinceLast === 0 ? "today" : `${act.daysSinceLast} day${act.daysSinceLast === 1 ? "" : "s"}`, null],
                ["Rating change", nums.now.ratingChange === null ? "no contests" : signed(nums.now.ratingChange), `${nums.before.ratingChange === null ? "no contests" : signed(nums.before.ratingChange)}${delta(nums.now.ratingChange, nums.before.ratingChange)}`],
                ["Solves", nums.now.solves, `${nums.before.solves}${delta(nums.now.solves, nums.before.solves)}`],
                ["Avg solved rating", nums.now.avg ?? "–", `${nums.before.avg ?? "–"}${delta(nums.now.avg, nums.before.avg)}`],
                ["Needed help", nums.now.helpShare === null ? "no solves" : pct(nums.now.helpShare), `${nums.before.helpShare === null ? "no solves" : pct(nums.before.helpShare)}${delta(nums.now.helpShare === null ? null : Math.round(nums.now.helpShare * 100), nums.before.helpShare === null ? null : Math.round(nums.before.helpShare * 100), (x) => `${x}%`)}`],
              ].map(([k, v, before]) => (
                <Card key={k} padding="sm">
                  <dt className="font-mono text-[11px] font-semibold uppercase text-ink/65">{k}</dt>
                  <dd className="mt-1 font-term text-2xl font-bold text-title">{v}</dd>
                  {before !== null && <dd className="text-xs text-ink/65">before: {before}</dd>}
                </Card>
              ))}
            </dl>
          </Window>

          <div className="grid gap-5 xl:grid-cols-2">
            <Window title="Rating">
              {tracker.history.length ? (
                <RatingChart history={tracker.history.map((h) => ({ at: h.at.toISOString(), newRating: h.newRating, oldRating: h.oldRating, contestName: h.contestName, contestId: h.contestId, rank: h.rank }))} />
              ) : (
                empty("No rated contests yet.")
              )}
            </Window>
            <Window title="Solves per Week (12 Weeks)">
              <Bars label="Solves per week" items={act.weeks.map((w) => ({ label: w.week.slice(5), value: w.count, title: `week of ${w.week}: ${w.count}` }))} />
            </Window>
          </div>

          <CollapsibleCard
            title="More Analytics & Custom Charts"
            subtitle={`TLE CP-31, heatmap, difficulty, time-to-solve${saved.length > 0 ? `, ${saved.length} custom` : ""}`}
            bodyClassName="space-y-5"
          >
            {tleSummary && (
              <Window title="TLE CP-31">
                <TleProgress summary={tleSummary} isMe={isTraineeViewer} />
              </Window>
            )}
            {pair && ruleList.some((r) => r.onSince && r.contests.some((c) => c.result !== "none")) && (
              <Window title="Upsolve Conformance">
                <RuleConformanceCharts rules={ruleList} />
              </Window>
            )}
            <Window title="Average Problem Rating (6 Months)">
              <ul className="divide-y divide-line-soft text-sm">
                {act.months.map((m) => (
                  <li key={m.month} className="flex justify-between gap-2 py-1.5">
                    <span>{monthLabel(m.month)}</span>
                    <span className="font-mono text-xs text-title">{m.avg ?? "–"} · {m.count} solve{m.count === 1 ? "" : "s"}</span>
                  </li>
                ))}
              </ul>
            </Window>
            <Window title="Rating Heatmap">
              <RatingHeatmap days={[...act.ratingPerDay.entries()]} todayKey={today} />
            </Window>
            <Window title="Difficulty Distribution">
              <DifficultyChart buckets={act.buckets} unrated={act.unrated} />
            </Window>
            {pair && (
              <Window title="Time to Solve">
                {solveTimes.length ? (
                  <Bars
                    label="Median study minutes per solved problem, by rating"
                    items={solveTimes.map((r) => ({ label: String(r.band), value: r.minutes, title: `${r.band}: median ${r.minutes} min over ${r.n} solved problem${r.n === 1 ? "" : "s"}` }))}
                  />
                ) : (
                  empty("No solved problems with study sessions yet.")
                )}
                <p className="mt-2 text-xs text-ink/70">Median minutes of study sessions per solved problem, in bands of 100 rating.</p>
              </Window>
            )}
            {pair && (
              <Window title={`Custom Charts (${saved.length})`}>
                <Dashboard pairId={pair.id} list={saved} edit={edit} />
              </Window>
            )}
          </CollapsibleCard>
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
              <Window title="Private Coach Notes">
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
              <Window title={`Coach Feedback (${feedback.length})`}>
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
