// Pure coaching rules (no database or network), tested in coach-stats.test.ts.
import { progress, type ProgressSolve } from "./progress-rules";
import type { CfSubmission } from "./cf";
import { addDaysKey, ammanMidnight, dayKey, isFreeVerdict, median, weekStart } from "./scoring";
import type { DayRatingSummary } from "./rating-heatmap";
import { parseProblemUrl, splitLabelled } from "./track-input";

/**
 * Would `coachId` coaching `traineeId` make a loop? True when they're the same
 * member or the trainee is anywhere above the coach (their coach, their coach's
 * coach, …). `coachOf` maps each member to their active coach.
 */
export function wouldCycle(coachOf: ReadonlyMap<string, string>, coachId: string, traineeId: string) {
  const seen = new Set<string>();
  for (let at: string | undefined = coachId; at !== undefined && !seen.has(at); at = coachOf.get(at)) {
    if (at === traineeId) return true;
    seen.add(at);
  }
  return false;
}

/** Up to 3 topics PROGRESS flags as critical or practice, worst first (what a coach sees in the pool). */
export function weakTopics(list: ProgressSolve[]) {
  return progress(list)
    .weakness.filter((w) => w.status === "critical" || w.status === "practice")
    .slice(0, 3)
    .map((w) => w.tag);
}

/** The coaching tree from its active pairs: the coaches nobody coaches, and each coach's trainees. */
export function treeRoots(pairs: { coachId: string; traineeId: string }[]) {
  const trainees = new Map<string, string[]>();
  for (const p of pairs) trainees.set(p.coachId, [...(trainees.get(p.coachId) ?? []), p.traineeId]);
  const coached = new Set(pairs.map((p) => p.traineeId));
  return { roots: [...trainees.keys()].filter((id) => !coached.has(id)), trainees };
}

export const MAX_PROBLEM_LIST = 30;

/**
 * A Codeforces problem from what a coach typed: an ID ("1950A", "1950 C2",
 * "1950-B"), a problemset, contest, gym or group link, or `"Name | <link or ID>"`
 * (the same `"Label | link"` format as lecture links). Null when it isn't one.
 */
export function parseProblem(input: string) {
  const { label, value } = splitLabelled(input);
  // Group contests have gym-sized ids but only open under /group/<code>/, so the code is kept.
  const problem = (contestId: number, index: string, group: string | null) => ({
    key: `${contestId}-${index}`,
    contestId,
    index,
    gym: contestId >= 100000,
    group,
    name: label || null,
  });
  // Links are read as training reads them, so both take the same ones (a link may come without https://).
  const link = parseProblemUrl(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  if (link?.problemKey) return problem(link.contestId!, link.index!, link.groupCode);
  const id = /^(\d+)\s*[-/ ]?\s*([A-Za-z]\d?)$/.exec(value);
  return id ? problem(Number(id[1]), id[2].toUpperCase(), null) : null;
}

/** Whether an assignment is a plain link: its `problemKey` is the URL, so no solve can match it and the trainee marks it done. */
export const isLink = (problemKey: string) => /^https?:\/\//i.test(problemKey);

/** The longest link a coach can assign (as stored, so it still fits the edit form). */
export const MAX_LINK = 300;

/**
 * What a coach assigns: a problem (as `parseProblem` reads it) or any other
 * http(s) link, whose URL is its key. `typedId` is a bare ID like "1950A": it
 * must be a problem we know, or it's likely a typo. `label` names it in answers.
 */
export function parseAssignment(input: string) {
  const { label: name, value } = splitLabelled(input);
  const p = parseProblem(input);
  // A problem that doesn't start with its contest ID was a link.
  if (p) return { key: p.key, gym: p.gym, group: p.group, name: p.name, typedId: /^\d/.test(value), label: `${p.contestId}${p.index}`, fallbackName: p.key };
  const link = isLink(value) && !/\s/.test(value) ? parseProblemUrl(value) : null;
  if (!link || link.url.length > MAX_LINK) return null;
  return { key: link.url, gym: false, group: null, name: name || null, typedId: false, label: name || link.fallbackTitle, fallbackName: link.fallbackTitle };
}

/** An assignment's page: a plain link's own URL, group problems under their group, others as cf.problemUrl builds them. */
export function assignmentUrl(a: { problemKey: string; groupCode: string | null }) {
  if (isLink(a.problemKey)) return a.problemKey;
  const [contestId, index] = a.problemKey.split("-");
  if (a.groupCode) return `https://codeforces.com/group/${a.groupCode}/contest/${contestId}/problem/${index}`;
  return Number(contestId) >= 100000 ? `https://codeforces.com/gym/${contestId}/problem/${index}` : `https://codeforces.com/problemset/problem/${contestId}/${index}`;
}

/** The accepted submission's page on Codeforces (contest ids ≥ 100000 are gyms, or a group's with its code); null without an id. */
export function submissionUrl(problemKey: string, submissionId: number | null, groupCode: string | null = null) {
  if (!submissionId) return null;
  const contestId = Number(problemKey.split("-")[0]);
  const where = groupCode ? `group/${groupCode}/contest` : contestId >= 100000 ? "gym" : "contest";
  return `https://codeforces.com/${where}/${contestId}/submission/${submissionId}`;
}

/**
 * Problems and links from a pasted list (up to the caller to cap it): one per
 * line as `"Name | link or ID"` or just a link or ID (the same format as
 * lecture links). Lines without `|` may also separate bare IDs or links by
 * commas or spaces ("1950 B" stays one; a comma inside a plain link stays in
 * it). Unreadable pieces come back with a null problem; repeats are dropped.
 */
export function parseProblemList(text: string) {
  const out: { input: string; problem: ReturnType<typeof parseAssignment> }[] = [];
  const seen = new Set<string>();
  const add = (input: string, problem: ReturnType<typeof parseAssignment>) => {
    if (problem && seen.has(problem.key)) return;
    if (problem) seen.add(problem.key);
    out.push({ input, problem });
  };
  for (const line of text.split("\n").map((x) => x.trim()).filter(Boolean)) {
    if (line.includes("|")) {
      add(line, parseAssignment(line));
      continue;
    }
    // Cut where a comma can't be part of a link first, then at every comma outside plain links.
    const parts = line
      .split(/[,;]+(?=\s|https?:\/\/|$)|\s+(?=https?:\/\/)/i)
      .map((x) => x.trim())
      .flatMap((x) => (isLink(x) && !parseProblem(x.split(/[,;]/)[0]) ? x.split(/\s+/) : x.split(/[,;]+/)));
    for (const part of parts.map((x) => x.trim()).filter(Boolean)) {
      const whole = parseAssignment(part);
      if (whole) add(part, whole);
      else for (const input of part.split(/\s+/)) add(input, parseAssignment(input));
    }
  }
  return out;
}

export type Block = { startsOn: string; endsOn: string };
export type BlockState = "past" | "active" | "upcoming";

/** Where a block is on `today` (an Amman day key): it runs from its first day through its last. */
export function blockState(b: Block, today: string): BlockState {
  return today < b.startsOn ? "upcoming" : today > b.endsOn ? "past" : "active";
}

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export const MAX_BLOCK_DAYS = 365;

/**
 * Why a block can't have these dates (null if it can): real days, end on or
 * after start, and up to `MAX_BLOCK_DAYS` long. Overlapping blocks are allowed
 * so coaches and students can run parallel training tracks.
 */
export function blockProblem(b: Block & { id?: string }, _others?: (Block & { id: string; name: string })[]) {
  if (!isDay(b.startsOn) || !isDay(b.endsOn)) return "Pick a start and an end date.";
  const days = daysBetween(b.startsOn, b.endsOn) + 1;
  if (days < 1) return "End date must be on or after the start date.";
  if (days > MAX_BLOCK_DAYS) return `A block can be up to ${MAX_BLOCK_DAYS} days long.`;
  return null;
}

/**
 * A problem set or goal list split by block, in the order a trainee works
 * through them: the active block, upcoming ones, past ones (newest first),
 * then what's in no block (left out when empty; the only group without blocks).
 */
export function byBlock<B extends Block & { id: string }, T extends { blockId: string | null }>(items: T[], blocks: B[], today: string) {
  const rank = { active: 0, upcoming: 1, past: 2 } as const;
  const groups = blocks
    .map((block) => ({ block, state: blockState(block, today) as BlockState | null, items: items.filter((i) => i.blockId === block.id) }))
    .sort((a, b) => {
      const r = rank[a.state!] - rank[b.state!];
      if (r !== 0) return r;
      if (a.state === "active") return a.block.endsOn.localeCompare(b.block.endsOn) || a.block.startsOn.localeCompare(b.block.startsOn);
      if (a.state === "past") return b.block.endsOn.localeCompare(a.block.endsOn) || b.block.startsOn.localeCompare(a.block.startsOn);
      return a.block.startsOn.localeCompare(b.block.startsOn) || a.block.endsOn.localeCompare(b.block.endsOn);
    });
  const loose = items.filter((i) => !blocks.some((b) => b.id === i.blockId));
  return [...groups, ...(loose.length || !blocks.length ? [{ block: null, state: null, items: loose }] : [])];
}

type Period = { solves: number; avg: number | null; ratingChange: number | null };

/**
 * A block's report: its problems done (whenever solved, as in the set), and
 * the trainee's solves, their average rating and rating change during the
 * block, against the same length of time just before it. An active block
 * counts its days so far; `final` once it's over.
 */
export function blockReport(
  b: Block,
  now: Date,
  data: { set: { solvedAt: Date | null }[]; solves: { solvedAt: Date; rating: number | null }[]; history: { at: Date; newRating: number }[] },
) {
  const from = ammanMidnight(b.startsOn).getTime();
  const end = ammanMidnight(addDaysKey(b.endsOn, 1)).getTime();
  const to = Math.min(end, now.getTime());
  const sortedHistory = [...data.history].sort((x, y) => y.at.getTime() - x.at.getTime());
  const ratingAt = (t: number) => sortedHistory.find((h) => h.at.getTime() < t)?.newRating ?? null;
  const period = (f: number, t: number): Period => {
    const list = data.solves.filter((s) => s.solvedAt.getTime() >= f && s.solvedAt.getTime() < t);
    const rated = list.flatMap((s) => (s.rating ? [s.rating] : []));
    const [a, z] = [ratingAt(f), ratingAt(t)];
    return { solves: list.length, avg: rated.length ? Math.round(rated.reduce((x, y) => x + y, 0) / rated.length) : null, ratingChange: a === null || z === null ? null : z - a };
  };
  return {
    done: data.set.filter((a) => a.solvedAt).length,
    total: data.set.length,
    final: now.getTime() >= end,
    during: period(from, to),
    before: period(from - (to - from), from),
  };
}

export type AssignmentState = "done" | "open" | "overdue";

/** Done once the trainee solved it (whenever that was) or marked its link done, overdue once its due time passed. */
export function assignmentState(a: { dueAt: Date | null; solvedAt: Date | null }, now: Date): AssignmentState {
  if (a.solvedAt) return "done";
  return a.dueAt && a.dueAt <= now ? "overdue" : "open";
}

/** How a problem set is going: done, open and overdue counts. */
export function assignmentSummary(list: { dueAt: Date | null; solvedAt: Date | null }[], now: Date) {
  const n = { total: list.length, done: 0, open: 0, overdue: 0 };
  for (const a of list) n[assignmentState(a, now)]++;
  return n;
}

import type { GoalKind } from "./coach-goals-types";
export type { GoalKind };

/**
 * How far a goal is: a rating goal measures from the rating when it was set
 * (today's if there's no history), a solves goal counts solves since it was
 * set, a TLE goal counts solved CP-31 problems in its rating range, and a
 * custom goal is done once the coach ticks it.
 */
export function goalProgress(
  goal: { kind: GoalKind; target: number | null; doneAt: Date | null },
  n: { ratingThen: number | null; ratingNow: number | null; solvesSince: number; tleSolved?: number },
) {
  if (goal.kind === "custom") return { done: Boolean(goal.doneAt), from: 0, now: goal.doneAt ? 1 : 0, target: 1, fraction: goal.doneAt ? 1 : 0 };
  const target = goal.target ?? 0;
  const from = goal.kind === "rating" ? (n.ratingThen ?? n.ratingNow ?? 0) : 0;
  const now = goal.kind === "rating" ? (n.ratingNow ?? from) : goal.kind === "tle" ? (n.tleSolved ?? 0) : n.solvesSince;
  const done = now >= target;
  const fraction = done ? 1 : target > from ? Math.max(0, (now - from) / (target - from)) : 0;
  return { done, from, now, target, fraction };
}

const DAY = 86400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/**
 * A trainee's activity in Amman time: solves in each of the last 12 weeks
 * (from Sunday), solves and average problem rating in each of the last 6
 * months, days since the last solve, and the per-day and per-rating counts
 * for the heatmap and difficulty charts.
 */
export function activity(list: { solvedAt: Date; rating: number | null }[], now: Date) {
  const thisWeek = dayKey(weekStart(now));
  const weeks = Array.from({ length: 12 }, (_, i) => ({ week: addDaysKey(thisWeek, (i - 11) * 7), count: 0 }));
  const [y, m] = dayKey(now).split("-").map(Number);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 6 + i, 1));
    return { month: d.toISOString().slice(0, 7), count: 0, sum: 0, rated: 0 };
  });
  const perDay = new Map<string, number>();
  const ratingPerDay = new Map<string, DayRatingSummary>();
  const buckets = new Map<number, number>();
  let unrated = 0;
  let last: Date | null = null;
  for (const s of list) {
    const day = dayKey(s.solvedAt);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const rating = s.rating && s.rating > 0 ? s.rating : null;
    const prev = ratingPerDay.get(day);
    if (!prev) {
      ratingPerDay.set(day, { count: 1, maxRating: rating });
    } else {
      prev.count += 1;
      if (rating != null && (prev.maxRating == null || rating > prev.maxRating)) {
        prev.maxRating = rating;
      }
    }
    if (s.rating) buckets.set(s.rating, (buckets.get(s.rating) ?? 0) + 1);
    else unrated++;
    if (!last || s.solvedAt > last) last = s.solvedAt;
    const w = weeks.find((x) => x.week === dayKey(weekStart(s.solvedAt)));
    if (w) w.count++;
    const mo = months.find((x) => x.month === day.slice(0, 7));
    if (mo) {
      mo.count++;
      if (s.rating) {
        mo.sum += s.rating;
        mo.rated++;
      }
    }
  }
  return {
    weeks,
    months: months.map((x) => ({ month: x.month, count: x.count, avg: x.rated ? Math.round(x.sum / x.rated) : null })),
    daysSinceLast: last ? daysBetween(dayKey(last), dayKey(now)) : null,
    perDay,
    ratingPerDay,
    buckets,
    unrated,
  };
}

/**
 * A `coach_submissions` row from a Codeforces submission, or null while it's
 * still being judged (or has no contest). Practice has no time into a contest
 * (Codeforces sends 2^31 - 1), so it's stored as null.
 */
export function submissionRow(userId: string, s: CfSubmission) {
  if (!s.problem.contestId || !s.verdict || s.verdict === "TESTING") return null;
  return {
    submissionId: s.id,
    userId,
    contestId: s.problem.contestId,
    problemKey: `${s.problem.contestId}-${s.problem.index}`,
    verdict: s.verdict,
    passedTests: s.passedTestCount,
    participantType: s.author.participantType,
    relativeSec: s.author.participantType === "PRACTICE" ? null : s.relativeTimeSeconds,
    at: new Date(s.creationTimeSeconds * 1000),
  };
}

/** The test a rejected submission failed on (passed + 1); null for OK, compile errors and skipped. */
export function failingTest(verdict: string, passedTests: number) {
  return verdict === "OK" || isFreeVerdict(verdict) ? null : passedTests + 1;
}

// ---------------------------------------------------------------------------
// Training rules (coaching v2, phase 3)
// ---------------------------------------------------------------------------

/** All Codeforces contest types a letter rule can target, in display order. */
export const CONTEST_TYPES = [
  { id: "div4", label: "Div. 4" },
  { id: "div3", label: "Div. 3" },
  { id: "div2", label: "Div. 2" },
  { id: "edu", label: "Educational" },
  { id: "div12", label: "Div. 1 + 2" },
  { id: "global", label: "Global" },
  { id: "div1", label: "Div. 1" },
] as const;
export type ContestTypeId = (typeof CONTEST_TYPES)[number]["id"];

export const RULE_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export type RuleLetter = (typeof RULE_LETTERS)[number];

/** Target letter per contest type (e.g. `{ div2: "C", div3: "E", global: "C" }`). Unset types are not judged. */
export type LetterTargets = Partial<Record<ContestTypeId, RuleLetter>>;

/** Classify a Codeforces contest name into a contest type bucket, or null for other rounds (ICPC, Kotlin, etc.). */
export function classifyContestType(name: string): ContestTypeId | null {
  if (/educational/i.test(name)) return "edu";
  if (/global round/i.test(name)) return "global";
  if (/div\.\s*1\s*\+\s*(div\.\s*)?2/i.test(name)) return "div12";
  if (/div\.\s*1/i.test(name)) return "div1";
  if (/div\.\s*2/i.test(name)) return "div2";
  if (/div\.\s*3/i.test(name)) return "div3";
  if (/div\.\s*4/i.test(name)) return "div4";
  return null;
}

/** Label for a contest type id. */
export function contestTypeLabel(id: ContestTypeId): string {
  return CONTEST_TYPES.find((t) => t.id === id)?.label ?? id;
}

/** Canonicalize letter targets in CONTEST_TYPES order, dropping empty/invalid values. */
export function normalizeLetterTargets(raw: Record<string, unknown> | null | undefined): LetterTargets {
  if (!raw || typeof raw !== "object") return {};
  const validLetters = new Set<string>(RULE_LETTERS);
  const out: LetterTargets = {};
  for (const { id } of CONTEST_TYPES) {
    const v = raw[id];
    if (typeof v === "string" && validLetters.has(v)) out[id] = v as RuleLetter;
  }
  return out;
}

/** True when two letter target maps have the exact same division -> letter settings. */
export function letterTargetsEqual(a: LetterTargets | null | undefined, b: LetterTargets | null | undefined): boolean {
  const na = normalizeLetterTargets(a);
  const nb = normalizeLetterTargets(b);
  return CONTEST_TYPES.every(({ id }) => (na[id] ?? null) === (nb[id] ?? null));
}

/** Extract the problem index (e.g. "C1") from a problem key ("2000-C1"). */
export function problemIndex(key: string): string {
  const dash = key.indexOf("-");
  return dash >= 0 ? key.slice(dash + 1) : key;
}

/**
 * Whether a problem key matches a letter target:
 * - `"upTo"` (Bare minimum): base letter A..target
 * - `"atLeast"` (Stretch): base letter target..H
 * Normal problems (A, B, C) and the easy split version (C1) count; hard split
 * sub-versions (C2, C3...) are skipped.
 */
export function matchesLetterTarget(key: string, target: RuleLetter, mode: "upTo" | "atLeast" = "upTo"): boolean {
  const idx = problemIndex(key);
  if (!idx) return false;
  const base = idx[0];
  if (base < "A" || base > "H") return false;
  if (mode === "upTo" ? base > target : base < target) return false;
  const rest = idx.slice(1);
  return rest === "" || rest === "1";
}

/** True when a rule is configured in By Letter mode (has at least one division target). */
export function isLetterRule(rule: Pick<RuleNumbers, "targets">): boolean {
  return Boolean(rule.targets && Object.keys(rule.targets).length > 0);
}

export const RULE_NAMES = ["minimum", "stretch"] as const;
export type RuleName = (typeof RULE_NAMES)[number];
/**
 * A rule's settings. Each rule runs either By Rating (`targets` null) or By Letter (`targets` non-empty):
 * - Stretch: solve `count` problems rated >= peak + `offset` (or at letter >= target) within `days`.
 * - Bare minimum: solve every tried problem rated <= peak + `offset` (or every problem A..target) within `days`.
 */
export type RuleNumbers = { count: number; offset: number; days: number; targets?: LetterTargets | null };
/** What a rule starts with before the coach changes it. */
export const RULE_DEFAULTS: Record<RuleName, RuleNumbers> = {
  stretch: { count: 1, offset: 100, days: 7, targets: null },
  minimum: { count: 1, offset: 0, days: 7, targets: null },
};
export type RuleSettings = RuleNumbers & { rule: RuleName };
// "none": not judged (too few qualifying problems, or an unconfigured division in By Letter mode).
export type RuleResult = "pass" | "fail" | "open" | "none";

/**
 * Why a combined Bare Minimum + Stretch contest-rules configuration is invalid
 * (null when valid). Enforces at least one division target when a letter rule
 * is ON, and requires Stretch targets to be strictly higher than Bare Minimum.
 */
export function contestRulesProblem(input: {
  mode: "rating" | "letter";
  minOn: boolean;
  minOffset: number;
  minTargets: LetterTargets | null;
  stretchOn: boolean;
  stretchOffset: number;
  stretchTargets: LetterTargets | null;
}): string | null {
  if (input.mode === "letter") {
    if (input.minOn && Object.keys(input.minTargets ?? {}).length === 0) {
      return "Pick at least one division letter for Bare Minimum.";
    }
    if (input.stretchOn && Object.keys(input.stretchTargets ?? {}).length === 0) {
      return "Pick at least one division letter for Stretch.";
    }
    if (input.minOn && input.stretchOn && input.minTargets && input.stretchTargets) {
      for (const { id, label } of CONTEST_TYPES) {
        const m = input.minTargets[id];
        const s = input.stretchTargets[id];
        if (m && s && s <= m) {
          return `Stretch letter for ${label} must be higher than Bare Minimum (${m}).`;
        }
      }
    }
    return null;
  }
  if (input.minOn && input.stretchOn && input.stretchOffset <= input.minOffset) {
    return "Stretch rating target should be higher than Bare Minimum.";
  }
  return null;
}

/** A contest the trainee took part in live, with each of its problems: rating, tried during it, first solved when. */
export type ContestTaken = {
  contestId: number;
  name?: string;
  startsAt: Date;
  endsAt: Date;
  problems: { key: string; rating: number | null; tried: boolean; solvedAt: Date | null }[];
};

/** Taking part in a round live (rules, /live): virtual and practice submissions don't count. */
export const LIVE = new Set(["CONTESTANT", "OUT_OF_COMPETITION"]);

/**
 * The contests a rule judges: those the trainee submitted to live (as a
 * contestant or out of competition, rated or not) that started at or after
 * `since`, the moment the rule was switched on. Oldest first.
 */
export function contestsTaken(
  data: {
    subs: { contestId: number; problemKey: string; participantType: string }[];
    contests: { id: number; name?: string; startsAt: Date; durationSec: number }[];
    problems: { key: string; contestId: number; rating: number | null }[];
    solves: { problemKey: string; solvedAt: Date }[];
  },
  since: Date,
): ContestTaken[] {
  const live = data.subs.filter((s) => LIVE.has(s.participantType));
  const tried = new Set(live.map((s) => s.problemKey));
  const ids = new Set(live.map((s) => s.contestId));
  const solvedAt = new Map(data.solves.map((s) => [s.problemKey, s.solvedAt]));
  return data.contests
    .filter((c) => ids.has(c.id) && c.startsAt >= since)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((c) => ({
      contestId: c.id,
      ...(c.name !== undefined ? { name: c.name } : {}),
      startsAt: c.startsAt,
      endsAt: new Date(c.startsAt.getTime() + c.durationSec * 1000),
      problems: data.problems
        .filter((p) => p.contestId === c.id)
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((p) => ({ key: p.key, rating: p.rating, tried: tried.has(p.key), solvedAt: solvedAt.get(p.key) ?? null })),
    }));
}

/**
 * The trainee's highest rating from contests before `startsAt`, never below 800
 * (unrated, or a low first rating: the bar never drops after a first contest).
 */
export function peakBefore(history: { at: Date; newRating: number }[], startsAt: Date) {
  return Math.max(800, ...history.filter((h) => h.at < startsAt).map((h) => h.newRating));
}

/** The configured target letter for a contest under a By Letter rule, or null if this contest's division isn't targeted. */
export function letterTargetFor(rule: Pick<RuleNumbers, "targets">, contestName: string | undefined): RuleLetter | null {
  if (!contestName || !rule.targets) return null;
  const type = classifyContestType(contestName);
  return type ? (rule.targets[type] ?? null) : null;
}

/**
 * A rule's result for one contest: OPEN until `days` after it ended, then PASS
 * or FAIL.
 * - By Rating: problems without a rating don't count; Stretch passes as soon as
 *   `count` problems >= bar are solved; Bare minimum waits until tried problems
 *   have ratings.
 * - By Letter: judged immediately without waiting for Codeforces ratings.
 *   Bare minimum requires every problem A..target; Stretch requires `count`
 *   problems at target..H (skipping hard split sub-versions like C2).
 */
export function ruleResult(rule: RuleSettings, c: ContestTaken, peak: number, now: Date): RuleResult {
  const deadline = ruleDeadline(rule, c);
  const inTime = (p: { solvedAt: Date | null }) => p.solvedAt !== null && p.solvedAt <= deadline;

  if (isLetterRule(rule)) {
    const target = letterTargetFor(rule, c.name);
    if (!target) return "none";
    const mode = rule.rule === "stretch" ? "atLeast" : "upTo";
    const matching = c.problems.filter((p) => matchesLetterTarget(p.key, target, mode));
    if (rule.rule === "stretch") {
      if (matching.length < rule.count) return c.problems.length === 0 && now < deadline ? "open" : "none";
      if (matching.filter(inTime).length >= rule.count) return "pass";
      return now < deadline ? "open" : "fail";
    }
    if (matching.length === 0) return now < deadline ? "open" : "none";
    if (matching.every(inTime)) return "pass";
    return now < deadline ? "open" : "fail";
  }

  const bar = peak + rule.offset;
  const rated = c.problems.flatMap((p) => (p.rating === null ? [] : [{ ...p, rating: p.rating }]));
  const ok =
    rule.rule === "stretch"
      ? rated.filter((p) => p.rating >= bar && inTime(p)).length >= rule.count
      : rated.filter((p) => p.tried && p.rating <= bar).every(inTime);
  const allRated = rated.length === c.problems.length || now >= deadline;
  if (rule.rule === "stretch" && allRated && rated.filter((p) => p.rating >= bar).length < rule.count) return "none";
  const settled = rule.rule === "stretch" || c.problems.every((p) => !p.tried || p.rating !== null);
  if (ok && settled) return "pass";
  return now < deadline ? "open" : ok ? "pass" : "fail";
}

/** When a rule's window for a contest closes: `days` after the contest ended. */
export function ruleDeadline(rule: RuleNumbers, c: ContestTaken) {
  return new Date(c.endsAt.getTime() + rule.days * DAY);
}

/**
 * The problems that decide a rule for one contest:
 * - By Letter: A..target (Bare minimum) or target..H (Stretch), normal + easy X1.
 * - By Rating: rated >= bar (Stretch), or tried & rated <= bar / unrated (Bare minimum).
 */
export function decidingProblems(rule: RuleSettings, c: ContestTaken, peak: number) {
  if (isLetterRule(rule)) {
    const target = letterTargetFor(rule, c.name);
    if (!target) return [];
    const mode = rule.rule === "stretch" ? "atLeast" : "upTo";
    return c.problems.filter((p) => matchesLetterTarget(p.key, target, mode));
  }
  const bar = peak + rule.offset;
  return c.problems.filter((p) => (rule.rule === "stretch" ? p.rating !== null && p.rating >= bar : p.tried && (p.rating === null || p.rating <= bar)));
}

// ---------------------------------------------------------------------------
// Rule conformance & upsolve charts
// ---------------------------------------------------------------------------

/** Shape of one evaluated contest row (matches `ruleResults` output). */
export type EvaluatedRuleContest = {
  contestId: number;
  name: string;
  contestType: ContestTypeId | null;
  targetLetter: RuleLetter | null;
  endsAt: Date;
  deadline: Date;
  result: RuleResult;
  problems: { key: string; rating: number | null; solvedAt: Date | null; inTime: boolean }[];
};

export type ConformanceSummary = {
  passed: number;
  failed: number;
  open: number;
  /** Settled contests (`passed + failed`). */
  settled: number;
  /** `passed / settled` (0..1), or null when nothing is settled yet. */
  rate: number | null;
  /** Consecutive PASSes from the most recent settled contest backwards. */
  streak: number;
  /** Average days after contest end to finish PASSed contests (0 = solved in contest), or null when none passed. */
  avgTurnaroundDays: number | null;
  /** Judged contests (excluding `"none"`), oldest first, for the timeline strip. */
  timeline: {
    contestId: number;
    name: string;
    contestType: ContestTypeId | null;
    targetLetter: RuleLetter | null;
    result: Exclude<RuleResult, "none">;
    solvedInTime: number;
    required: number;
  }[];
};

/**
 * Conformance summary for a list of evaluated contests (any order):
 * pass rate over settled contests, current pass streak, average turnaround,
 * and oldest-first timeline.
 */
export function ruleConformance(contests: EvaluatedRuleContest[]): ConformanceSummary {
  const judged = [...contests]
    .filter((c): c is EvaluatedRuleContest & { result: Exclude<RuleResult, "none"> } => c.result !== "none")
    .sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime());

  let passed = 0;
  let failed = 0;
  let open = 0;
  const turnarounds: number[] = [];

  for (const c of judged) {
    if (c.result === "pass") {
      passed++;
      const solvedTimes = c.problems.filter((p) => p.inTime && p.solvedAt).map((p) => p.solvedAt!.getTime());
      if (solvedTimes.length > 0) {
        const lastSolve = Math.max(...solvedTimes);
        const lagMs = Math.max(0, lastSolve - c.endsAt.getTime());
        turnarounds.push(lagMs / DAY);
      }
    } else if (c.result === "fail") {
      failed++;
    } else {
      open++;
    }
  }

  let streak = 0;
  for (let i = judged.length - 1; i >= 0; i--) {
    const r = judged[i].result;
    if (r === "open") continue;
    if (r === "pass") streak++;
    else break;
  }

  const settled = passed + failed;
  const avgTurnaroundDays = turnarounds.length ? turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length : null;

  return {
    passed,
    failed,
    open,
    settled,
    rate: settled > 0 ? passed / settled : null,
    streak,
    avgTurnaroundDays,
    timeline: judged.map((c) => ({
      contestId: c.contestId,
      name: c.name,
      contestType: c.contestType,
      targetLetter: c.targetLetter,
      result: c.result,
      solvedInTime: c.problems.filter((p) => p.inTime).length,
      required: c.problems.length,
    })),
  };
}

export type DivisionConformance = {
  type: ContestTypeId;
  label: string;
  targetLetter: RuleLetter | null;
  passed: number;
  failed: number;
  open: number;
  settled: number;
  rate: number | null;
  problemsCleared: number;
  problemsTotal: number;
};

/** Per-division conformance breakdown, in CONTEST_TYPES order (only divisions with at least one judged contest). */
export function conformanceByDivision(contests: EvaluatedRuleContest[], targets?: LetterTargets | null): DivisionConformance[] {
  const byType = new Map<ContestTypeId, EvaluatedRuleContest[]>();
  for (const c of contests) {
    if (c.result === "none" || !c.contestType) continue;
    const list = byType.get(c.contestType) ?? [];
    list.push(c);
    byType.set(c.contestType, list);
  }
  const out: DivisionConformance[] = [];
  for (const { id, label } of CONTEST_TYPES) {
    const list = byType.get(id);
    if (!list?.length) continue;
    let passed = 0;
    let failed = 0;
    let open = 0;
    let problemsCleared = 0;
    let problemsTotal = 0;
    for (const c of list) {
      if (c.result === "pass") passed++;
      else if (c.result === "fail") failed++;
      else open++;
      problemsCleared += c.problems.filter((p) => p.inTime).length;
      problemsTotal += c.problems.length;
    }
    const settled = passed + failed;
    out.push({
      type: id,
      label,
      targetLetter: targets?.[id] ?? list[0]?.targetLetter ?? null,
      passed,
      failed,
      open,
      settled,
      rate: settled > 0 ? passed / settled : null,
      problemsCleared,
      problemsTotal,
    });
  }
  return out;
}

export type UpsolveBucket = {
  inContest: number;
  upsolvedOnTime: number;
  upsolvedLate: number;
  unsolved: number;
  total: number;
};

export type LetterUpsolveRow = UpsolveBucket & { letter: RuleLetter };

function emptyBucket(): UpsolveBucket {
  return { inContest: 0, upsolvedOnTime: 0, upsolvedLate: 0, unsolved: 0, total: 0 };
}

function addProblemToBucket(b: UpsolveBucket, p: { solvedAt: Date | null; inTime: boolean }, endsAt: Date) {
  b.total++;
  if (!p.solvedAt) b.unsolved++;
  else if (p.solvedAt <= endsAt) b.inContest++;
  else if (p.inTime) b.upsolvedOnTime++;
  else b.upsolvedLate++;
}

/**
 * Live vs. upsolved breakdown by problem letter (A..H) across judged contests.
 * Separates live solves from on-time upsolves, late upsolves, and unsolved problems.
 */
export function upsolveByLetter(contests: EvaluatedRuleContest[]): { rows: LetterUpsolveRow[]; totals: UpsolveBucket } {
  const byLetter = new Map<RuleLetter, UpsolveBucket>();
  const totals = emptyBucket();
  const valid = new Set<string>(RULE_LETTERS);
  for (const c of contests) {
    if (c.result === "none") continue;
    for (const p of c.problems) {
      const base = problemIndex(p.key)[0];
      if (!base || !valid.has(base)) continue;
      const letter = base as RuleLetter;
      const bucket = byLetter.get(letter) ?? emptyBucket();
      addProblemToBucket(bucket, p, c.endsAt);
      byLetter.set(letter, bucket);
      addProblemToBucket(totals, p, c.endsAt);
    }
  }
  const rows: LetterUpsolveRow[] = [];
  for (const letter of RULE_LETTERS) {
    const b = byLetter.get(letter);
    if (b && b.total > 0) rows.push({ letter, ...b });
  }
  return { rows, totals };
}

// ---------------------------------------------------------------------------
// The managers' TRAINEES table (coaching v2, phase 4)
// ---------------------------------------------------------------------------

/** One active pair's row: days since the last solve (null: never), solves in 14 days, overdue assignments, rule FAILs in 30 days, the active block's done/total. */
export type TraineeRow = { trainee: string | null; coach: string | null; daysSince: number | null; solves14: number; overdue: number; fails: number; block: { done: number; total: number; count?: number } | null };

/** Which of a row's numbers are red flags. */
export function traineeFlags(r: TraineeRow) {
  return { last: r.daysSince === null || r.daysSince >= 7, solves: r.solves14 === 0, overdue: r.overdue > 0, fails: r.fails > 0 };
}

export const TRAINEE_SORTS = ["trainee", "coach", "last", "solves", "overdue", "fails", "block"] as const;

/** Rows sorted by a `?sort=` column (worst first; handles A–Z, missing last), anything else by the most flags. Ties by trainee. */
export function sortTrainees<R extends TraineeRow>(rows: R[], sort: string) {
  const name = (h: string | null) => h?.toLowerCase() ?? "￿";
  const flags = (r: R) => Object.values(traineeFlags(r)).filter(Boolean).length;
  const key: (r: R) => number | string =
    sort === "trainee" ? (r) => name(r.trainee)
    : sort === "coach" ? (r) => name(r.coach)
    : sort === "last" ? (r) => -(r.daysSince ?? Infinity)
    : sort === "solves" ? (r) => r.solves14
    : sort === "overdue" ? (r) => -r.overdue
    : sort === "fails" ? (r) => -r.fails
    : sort === "block" ? (r) => (r.block ? r.block.done / (r.block.total || 1) : Infinity)
    : (r) => -flags(r);
  return [...rows].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return x < y ? -1 : x > y ? 1 : name(a.trainee).localeCompare(name(b.trainee));
  });
}

// ---------------------------------------------------------------------------
// The tracker's NEXT tab (coaching v2, phase 5)
// ---------------------------------------------------------------------------

type Planned = { id: string; blockId: string | null; dueAt: Date | null; solvedAt: Date | null; assignedAt: Date };
type RuleWindow = { result: RuleResult; deadline: Date; problems: { inTime: boolean }[] };

/**
 * What a trainee does next: the active block (days left counting today, its
 * problems done), overdue problems (most overdue first), the next open problem
 * (earliest due, then oldest assigned), rule windows still OPEN (closing
 * soonest first, with how many problems are still `left`; none with nothing left,
 * as Bare minimum waiting for ratings after it's done) and the next block.
 */
export function roadmap<B extends Block & { id: string }, A extends Planned, C extends RuleWindow>(
  data: { blocks: B[]; set: A[]; rules: { rule: RuleName; count: number; contests: C[] }[] },
  now: Date,
) {
  const today = dayKey(now);
  const activeBlocks = data.blocks
    .filter((b) => blockState(b, today) === "active")
    .sort((x, y) => x.endsOn.localeCompare(y.endsOn) || x.startsOn.localeCompare(y.startsOn))
    .map((block) => {
      const inBlock = data.set.filter((a) => a.blockId === block.id);
      return {
        block,
        daysLeft: daysBetween(today, block.endsOn) + 1,
        done: inBlock.filter((a) => a.solvedAt).length,
        total: inBlock.length,
      };
    });
  const due = (a: A) => a.dueAt?.getTime() ?? Infinity;
  const byDue = (x: A, y: A) => due(x) - due(y) || x.assignedAt.getTime() - y.assignedAt.getTime();
  const openSorted = data.set.filter((a) => assignmentState(a, now) === "open").sort(byDue);
  const upcomingBlocks = data.blocks
    .filter((b) => blockState(b, today) === "upcoming")
    .sort((x, y) => x.startsOn.localeCompare(y.startsOn));
  return {
    active: activeBlocks[0] ?? null,
    activeBlocks,
    overdue: data.set.filter((a) => assignmentState(a, now) === "overdue").sort(byDue),
    next: openSorted[0] ?? null,
    upNext: openSorted.slice(0, 5),
    windows: data.rules
      .flatMap((r) =>
        r.contests
          .filter((c) => c.result === "open")
          .map((c) => {
            const missing = c.problems.filter((p) => !p.inTime).length;
            return { ...c, rule: r.rule, left: r.rule === "stretch" ? r.count - (c.problems.length - missing) : missing };
          }),
      )
      .filter((w) => w.left > 0)
      .sort((x, y) => x.deadline.getTime() - y.deadline.getTime()),
    upcoming: upcomingBlocks[0] ?? null,
    upcomingBlocks,
  };
}

// ---------------------------------------------------------------------------
// Hints (coaching v2, phase 6)
// ---------------------------------------------------------------------------

/** The most hints on one assignment. */
export const MAX_HINTS = 3;

/**
 * When each of an assignment's hints (in order) unlocks: its `afterMin`
 * minutes after the one before, the first after START. Nothing unlocks before
 * START (`startedAt` null).
 */
export function hintState(startedAt: Date | null, hints: { afterMin: number }[], now: Date) {
  let at = startedAt?.getTime() ?? 0;
  return hints.map((h) => {
    if (!startedAt) return { unlocksAt: null, unlocked: false };
    at += h.afterMin * 60_000;
    return { unlocksAt: new Date(at), unlocked: at <= now.getTime() };
  });
}

// ---------------------------------------------------------------------------
// Time frames (coaching v2, phase 8)
// ---------------------------------------------------------------------------

export const FRAMES = ["7d", "30d", "90d", "pair", "block", "custom"] as const;
export type Frame = (typeof FRAMES)[number];
export const FRAME_LABELS: Record<Frame, string> = { "7d": "last 7 days", "30d": "last 30 days", "90d": "last 90 days", pair: "since coaching started", block: "this block", custom: "custom dates" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The instants [from, to) a frame covers, and `prevFrom`: the start of the
 * period of the same length just before it (it ends at `from`). 7/30/90 days
 * are whole Amman days with today; "pair" runs from the pair's start, "block"
 * from the active block's first day; custom takes Amman dates, both included.
 * Nothing ends after now. Null when the frame doesn't apply (no pair, no
 * active block, bad dates).
 */
export function frameWindow(frame: string, now: Date, o: { pairStart?: Date | null; block?: Block | null; from?: string; to?: string }) {
  const today = dayKey(now);
  let from: Date;
  let to = now;
  if (frame === "7d" || frame === "30d" || frame === "90d") from = ammanMidnight(addDaysKey(today, 1 - parseInt(frame)));
  else if (frame === "pair" && o.pairStart) from = o.pairStart;
  else if (frame === "block" && o.block && o.block.startsOn <= today) {
    from = ammanMidnight(o.block.startsOn);
    const end = ammanMidnight(addDaysKey(o.block.endsOn, 1));
    if (end < now) to = end;
  } else if (frame === "custom" && o.from && o.to && DATE_RE.test(o.from) && DATE_RE.test(o.to) && o.from <= o.to && o.from <= today) {
    from = ammanMidnight(o.from);
    const end = ammanMidnight(addDaysKey(o.to, 1));
    if (end < now) to = end;
  } else return null;
  return { from, to, prevFrom: new Date(2 * from.getTime() - to.getTime()) };
}

/** A trainee's overview numbers for [from, to): solves, their average rating, the share that needed help, and the rating change. */
export function frameNumbers(
  list: { solvedAt: Date; rating: number | null; help: boolean | null }[],
  history: { at: Date; oldRating: number; newRating: number }[],
  from: Date,
  to: Date,
) {
  const inside = (d: Date) => d >= from && d < to;
  const solved = list.filter((s) => inside(s.solvedAt));
  const rated = solved.filter((s) => s.rating);
  const contests = history.filter((h) => inside(h.at));
  return {
    solves: solved.length,
    avg: rated.length ? Math.round(rated.reduce((n, s) => n + s.rating!, 0) / rated.length) : null,
    helpShare: solved.length ? solved.filter((s) => s.help === true).length / solved.length : null,
    ratingChange: contests.length ? contests.reduce((n, h) => n + h.newRating - h.oldRating, 0) : null,
  };
}

// ---------------------------------------------------------------------------
// Saved charts on DASHBOARD (coaching v2, phase 8)
// ---------------------------------------------------------------------------

/** What a chart counts: submissions, solves, rejected tries, the average solved rating, the share of solves that needed help (%). */
export const CHART_COUNTS = ["submissions", "solves", "rejected", "rating", "help"] as const;
export type ChartCount = (typeof CHART_COUNTS)[number];
export const COUNT_LABELS: Record<ChartCount, string> = { submissions: "Submissions", solves: "Solves", rejected: "Rejected tries", rating: "Average solved rating", help: "Needed help (%)" };
/** What a chart groups by: verdict, tag, rating band of 100, week (from Sunday), contest, 30 minutes into the contest, failing test. */
export const CHART_BYS = ["verdict", "tag", "rating", "week", "contest", "minute", "test"] as const;
export type ChartBy = (typeof CHART_BYS)[number];
export const BY_LABELS: Record<ChartBy, string> = { verdict: "verdict", tag: "tag", rating: "rating (bands of 100)", week: "week", contest: "contest", minute: "minutes into the contest", test: "failing test" };
/** A saved chart's frame: every overview frame but custom dates. */
export const CHART_FRAMES = ["7d", "30d", "90d", "pair", "block"] as const satisfies readonly Frame[];

/** A submission, or a solve (verdict OK), with its problem's rating and tags and, when known, its time into the contest. */
export type ChartItem = { at: Date; verdict: string; contestId: number; relativeSec: number | null; passedTests: number; rating: number | null; tags: string[]; help: boolean | null };

const MAX_BARS = 20;

/**
 * A chart's bars: `count` over the items `by` puts each one in (a solve with
 * two tags counts in both). Verdicts and tags are biggest first, the rest in
 * order; past 20 bars only the biggest or the latest stay.
 */
export function chartRows(count: ChartCount, by: ChartBy, data: { submissions: ChartItem[]; solves: ChartItem[] }) {
  const items =
    count === "submissions" ? data.submissions : count === "rejected" ? data.submissions.filter((s) => s.verdict !== "OK" && !isFreeVerdict(s.verdict)) : data.solves;
  const groups = new Map<string, ChartItem[]>();
  for (const s of items) {
    const test = failingTest(s.verdict, s.passedTests);
    const keys =
      by === "verdict" ? [s.verdict]
      : by === "tag" ? (s.tags.length ? s.tags : ["no tags"])
      : by === "rating" ? [s.rating ? String(Math.floor(s.rating / 100) * 100) : "unrated"]
      : by === "week" ? [dayKey(weekStart(s.at))]
      : by === "contest" ? [String(s.contestId)]
      : by === "minute" ? [s.relativeSec === null ? "practice" : `${Math.floor(s.relativeSec / 1800) * 30}′`]
      : test === null ? [] : [`test ${test}`];
    for (const k of keys) {
      const g = groups.get(k);
      if (g) g.push(s);
      else groups.set(k, [s]);
    }
  }
  const rows = [...groups].flatMap(([label, list]) => {
    const rated = list.filter((s) => s.rating);
    if (count === "rating") return rated.length ? [{ label, value: Math.round(rated.reduce((n, s) => n + s.rating!, 0) / rated.length) }] : [];
    if (count === "help") return [{ label, value: Math.round((100 * list.filter((s) => s.help === true).length) / list.length) }];
    return [{ label, value: list.length }];
  });
  if (by === "verdict" || by === "tag") return rows.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)).slice(0, MAX_BARS);
  return rows.sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })).slice(-MAX_BARS);
}

// ---------------------------------------------------------------------------
// Study sessions (coaching polish, phase 5)
// ---------------------------------------------------------------------------

/** A session asks "still there?" every 4 hours, and waits 1 hour for the answer. */
export const SESSION_CHECK_MS = 4 * 3600_000;
export const SESSION_ANSWER_MS = 3600_000;

export type SessionCheck = { kind: "none" } | { kind: "dm"; round: number } | { kind: "stop"; at: Date; auto: boolean };

/**
 * What the cron does with a running session: nothing, DM round `round` of
 * "still there?" (claimed once per round in kv), or stop it at `at`. A solve
 * ends it at the solve; a DM unanswered for an hour ends it when the DM was
 * sent; without Discord it ends at the 4-hour mark. Answering clears
 * `checkSentAt`, and the next round comes at the next 4-hour mark.
 */
export function sessionCheck(s: { startedAt: Date; checkSentAt: Date | null }, now: Date, o: { discord: boolean; solvedAt: Date | null }): SessionCheck {
  const start = s.startedAt.getTime();
  if (o.solvedAt) return { kind: "stop", at: new Date(Math.max(start, o.solvedAt.getTime())), auto: false };
  if (s.checkSentAt) return now.getTime() - s.checkSentAt.getTime() >= SESSION_ANSWER_MS ? { kind: "stop", at: s.checkSentAt, auto: true } : { kind: "none" };
  const round = Math.floor((now.getTime() - start) / SESSION_CHECK_MS);
  if (round < 1) return { kind: "none" };
  return o.discord ? { kind: "dm", round } : { kind: "stop", at: new Date(start + round * SESSION_CHECK_MS), auto: true };
}

/** Time spent in these sessions, in ms; a running one counts up to `now`. */
export function sessionTotal(list: { startedAt: Date; endedAt: Date | null }[], now: Date) {
  return list.reduce((ms, s) => ms + (s.endedAt ?? now).getTime() - s.startedAt.getTime(), 0);
}

/** DASHBOARD's time to solve: the median study time (whole minutes) of solved problems per 100-rating band, lowest first. */
export function solveTimeByRating(solved: { rating: number | null; ms: number }[]) {
  const bands = new Map<number, number[]>();
  for (const s of solved) {
    if (!s.rating || s.ms <= 0) continue;
    const band = Math.floor(s.rating / 100) * 100;
    bands.set(band, [...(bands.get(band) ?? []), s.ms]);
  }
  return [...bands]
    .sort((a, b) => a[0] - b[0])
    .map(([band, list]) => ({ band, minutes: Math.round(median(list) / 60_000), n: list.length }));
}

/**
 * Previous and next trainee around `current` in a coach's roster (wraps
 * around), or null when there's nowhere else to go.
 */
export function traineeNeighbors(handles: string[], current: string) {
  if (handles.length < 2) return null;
  const index = handles.findIndex((h) => h.toLowerCase() === current.toLowerCase());
  if (index === -1) return null;
  return {
    index,
    prev: handles[(index - 1 + handles.length) % handles.length],
    next: handles[(index + 1) % handles.length],
  };
}

/** Link to a trainee's coaching page, keeping the current query string (tab, progress frame). */
export function traineeHref(handle: string, query: string) {
  return `/coach/${encodeURIComponent(handle)}${query ? `?${query}` : ""}`;
}

// ---------------------------------------------------------------------------
// Capacity config & team-aware load calculation
// ---------------------------------------------------------------------------

export const HARD_MIN_CAPACITY = 1;
export const HARD_MAX_CAPACITY = 50;

export type CoachCapacityConfig = {
  /** Default slot cap pre-selected for new volunteer coaches and auto-created team coaches. */
  defaultCapacity: number;
  /** Highest slot cap a coach can pick for themselves. */
  maxSelfCapacity: number;
  /** Highest slot cap a manager/admin can assign to a coach. */
  maxManagerCapacity: number;
};

export const DEFAULT_COACH_CAPACITY_CONFIG: CoachCapacityConfig = {
  defaultCapacity: 2,
  maxSelfCapacity: 5,
  maxManagerCapacity: 10,
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  const base = Number.isFinite(n) ? Math.trunc(n) : fallback;
  return Math.min(max, Math.max(min, base));
}

/** Normalize raw persisted capacity config, preserving `1 <= default <= selfMax <= managerMax <= HARD_MAX_CAPACITY`. */
export function normalizeCoachCapacityConfig(raw: unknown): CoachCapacityConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const maxManagerCapacity = clampInt(
    obj.maxManagerCapacity,
    DEFAULT_COACH_CAPACITY_CONFIG.maxManagerCapacity,
    HARD_MIN_CAPACITY,
    HARD_MAX_CAPACITY,
  );
  const maxSelfCapacity = clampInt(
    obj.maxSelfCapacity,
    DEFAULT_COACH_CAPACITY_CONFIG.maxSelfCapacity,
    HARD_MIN_CAPACITY,
    maxManagerCapacity,
  );
  const defaultCapacity = clampInt(
    obj.defaultCapacity,
    DEFAULT_COACH_CAPACITY_CONFIG.defaultCapacity,
    HARD_MIN_CAPACITY,
    maxSelfCapacity,
  );
  return { defaultCapacity, maxSelfCapacity, maxManagerCapacity };
}

export type CoachLoad = {
  /** Total capacity slots used (`solos + teams`). */
  total: number;
  /** Active 1:1 trainees not belonging to any active team coached by this coach. */
  solos: number;
  /** Distinct active (non-archived) teams coached by this coach (1 slot each). */
  teams: number;
  /** Total active 1:1 trainee rows (including team members). */
  trainees: number;
};

export const EMPTY_COACH_LOAD: CoachLoad = { total: 0, solos: 0, teams: 0, trainees: 0 };

/**
 * Compute each coach's capacity load where each active coached team counts as 1 slot
 * (regardless of team size) and each solo trainee not in one of that coach's active teams
 * counts as 1 slot.
 */
export function computeCoachLoads(
  activePairs: readonly { coachId: string | null; traineeId: string | null }[],
  activeTeamLinks: readonly { coachId: string; teamId: string; memberUserId: string | null }[],
): Map<string, CoachLoad> {
  const teamsByCoach = new Map<string, Set<string>>();
  const coveredByCoach = new Map<string, Set<string>>();

  for (const link of activeTeamLinks) {
    let tSet = teamsByCoach.get(link.coachId);
    if (!tSet) {
      tSet = new Set();
      teamsByCoach.set(link.coachId, tSet);
    }
    tSet.add(link.teamId);

    if (link.memberUserId) {
      let mSet = coveredByCoach.get(link.coachId);
      if (!mSet) {
        mSet = new Set();
        coveredByCoach.set(link.coachId, mSet);
      }
      mSet.add(link.memberUserId);
    }
  }

  const soloCount = new Map<string, number>();
  const traineeCount = new Map<string, number>();

  for (const p of activePairs) {
    if (!p.coachId) continue;
    traineeCount.set(p.coachId, (traineeCount.get(p.coachId) ?? 0) + 1);
    const covered = coveredByCoach.get(p.coachId);
    if (!p.traineeId || !covered?.has(p.traineeId)) {
      soloCount.set(p.coachId, (soloCount.get(p.coachId) ?? 0) + 1);
    }
  }

  const coachIds = new Set<string>([...teamsByCoach.keys(), ...traineeCount.keys()]);
  const out = new Map<string, CoachLoad>();
  for (const coachId of coachIds) {
    const teams = teamsByCoach.get(coachId)?.size ?? 0;
    const solos = soloCount.get(coachId) ?? 0;
    const trainees = traineeCount.get(coachId) ?? 0;
    out.set(coachId, { total: solos + teams, solos, teams, trainees });
  }
  return out;
}

/** Short breakdown when a coach has at least one team, e.g. `"1 team + 2 solo (5 trainees)"`. Null for solo-only coaches. */
export function formatLoadBreakdown(load: CoachLoad): string | null {
  if (load.teams === 0) return null;
  const parts: string[] = [`${load.teams} team${load.teams === 1 ? "" : "s"}`];
  if (load.solos > 0) parts.push(`${load.solos} solo`);
  const summary = parts.join(" + ");
  return load.trainees > 0 ? `${summary} (${load.trainees} trainee${load.trainees === 1 ? "" : "s"})` : summary;
}
