import { addDaysKey, ammanMidnight, dayKey } from "./scoring";

// The To-do list's pure rules (/todo): block order, exam badges, time left,
// when the exam reminder goes out, and what a member may type. No database,
// so todo-rules.test.ts covers them.

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };
export const TASK_STATUSES = ["todo", "doing", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const LIMITS = { blocks: 100, tasks: 1000, title: 200, blockName: 80, notes: 10_000, links: 20, linkLength: 2000, estimateMin: 6000 } as const;

const RANK: Record<Priority, number> = { high: 3, medium: 2, low: 1 };

// ---------------------------------------------------------------------------
// Sorting: the member picks which key comes first and each key's direction.
// ---------------------------------------------------------------------------

export type SortKey = "date" | "priority";
export type SortDir = "asc" | "desc";
export type Sort = { first: SortKey; dirs: Record<SortKey, SortDir> };

/** Soonest exam first, then high priority first. */
export const DEFAULT_SORT: Sort = { first: "date", dirs: { date: "asc", priority: "desc" } };

/** "date-asc,priority-desc" (as kept in kv) → a Sort; anything else → the default. */
export function parseSort(value: string | null | undefined): Sort {
  const m = /^(date|priority)-(asc|desc),(date|priority)-(asc|desc)$/.exec(value ?? "");
  if (!m || m[1] === m[3]) return DEFAULT_SORT;
  return { first: m[1] as SortKey, dirs: { [m[1]]: m[2], [m[3]]: m[4] } as Record<SortKey, SortDir> };
}

export function formatSort(s: Sort) {
  const second: SortKey = s.first === "date" ? "priority" : "date";
  return `${s.first}-${s.dirs[s.first]},${second}-${s.dirs[second]}`;
}

type Sortable = { priority: Priority; examAt: Date | null; createdAt: Date };

/**
 * Blocks in the member's order. Upcoming exams come first, then exams already
 * over (waiting to be archived, so they never sit above tomorrow's), then blocks
 * with no exam date by priority.
 */
export function sortBlocks<T extends Sortable>(blocks: T[], sort: Sort, now: Date): T[] {
  const group = (b: T) => (!b.examAt ? 2 : b.examAt <= now ? 1 : 0);
  const sign = (k: SortKey) => (sort.dirs[k] === "asc" ? 1 : -1);
  const byDate = (a: T, b: T) => sign("date") * (a.examAt!.getTime() - b.examAt!.getTime());
  const byPriority = (a: T, b: T) => sign("priority") * (RANK[a.priority] - RANK[b.priority]);
  return [...blocks].sort((a, b) => {
    if (group(a) !== group(b)) return group(a) - group(b);
    const keys = !a.examAt ? [byPriority] : sort.first === "date" ? [byDate, byPriority] : [byPriority, byDate];
    for (const k of keys) {
      const d = k(a, b);
      if (d) return d;
    }
    return a.createdAt.getTime() - b.createdAt.getTime();
  });
}

// ---------------------------------------------------------------------------
// Exam dates (Amman calendar days).
// ---------------------------------------------------------------------------

const dayNumber = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10))) / 86_400_000;

/** Calendar days from `now` to `examAt` in Amman (0 = today, 1 = tomorrow, negative = past days). */
export function daysUntil(examAt: Date, now: Date) {
  return dayNumber(dayKey(examAt)) - dayNumber(dayKey(now));
}

export type ExamBadge = "today" | "tomorrow" | "over";

/** TODAY / TOMORROW for an exam in the next two calendar days, "over" once it has started, else null. */
export function examBadge(examAt: Date | null, now: Date): ExamBadge | null {
  if (!examAt) return null;
  if (examAt <= now) return "over";
  const days = daysUntil(examAt, now);
  return days === 0 ? "today" : days === 1 ? "tomorrow" : null;
}

/** "today", "tomorrow" or "in 3 days" (only for exams still ahead). */
export function examCountdown(examAt: Date, now: Date) {
  const days = daysUntil(examAt, now);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

// ---------------------------------------------------------------------------
// Time left and progress.
// ---------------------------------------------------------------------------

type Countable = { status: TaskStatus; estimateMin: number | null };

/** Study time still to do (tasks not done), and how many of those have no estimate (so aren't counted). */
export function timeLeft(tasks: Countable[]) {
  const open = tasks.filter((t) => t.status !== "done");
  return {
    open: open.length,
    done: tasks.length - open.length,
    minutes: open.reduce((n, t) => n + (t.estimateMin ?? 0), 0),
    unestimated: open.filter((t) => t.estimateMin == null).length,
  };
}

/** Minutes as "1h 30m", "45m" or "2h". */
export function minutesText(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

// ---------------------------------------------------------------------------
// The exam reminder: 09:00 Amman the day before.
// ---------------------------------------------------------------------------

const REMIND_HOUR = 9;
// The reminders cron runs every 5 minutes; a 2-hour window survives a few missed ticks.
const REMIND_WINDOW_MS = 2 * 3600_000;

export function reminderAt(examAt: Date) {
  return new Date(ammanMidnight(addDaysKey(dayKey(examAt), -1)).getTime() + REMIND_HOUR * 3600_000);
}

/** Inside the send window. An exam set (or moved) after the window has passed gets no reminder. */
export function reminderDue(examAt: Date, now: Date) {
  const at = reminderAt(examAt).getTime();
  return now.getTime() >= at && now.getTime() < at + REMIND_WINDOW_MS && now < examAt;
}

// ---------------------------------------------------------------------------
// What members type.
// ---------------------------------------------------------------------------

/** One line of text, trimmed with inner runs of spaces squashed. */
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

const URL_RE = /^https?:\/\/[^\s]+$/i;

/**
 * Links, one per line, as `Name | https://…` or a bare `https://…` (the format
 * coaching uses). Only http(s). Returns them normalized ("Name | url" or "url").
 */
export function parseLinks(text: string): { links: string[] } | { error: string } {
  const lines = text.split("\n").map(oneLine).filter(Boolean);
  if (lines.length > LIMITS.links) return { error: `At most ${LIMITS.links} links per task.` };
  const links: string[] = [];
  for (const line of lines) {
    const { name, url } = linkParts(line);
    if (!URL_RE.test(url)) return { error: `"${line.slice(0, 60)}" isn't a link: links start with http:// or https://.` };
    if (url.length > LIMITS.linkLength) return { error: "That link is too long." };
    links.push(name ? `${name} | ${url}` : url);
  }
  return { links };
}

/** A stored link line as its name (or null) and URL. The last " | " splits them, so names may contain pipes. */
export function linkParts(line: string) {
  const at = line.lastIndexOf("|");
  if (at < 0) return { name: null, url: line.trim() };
  return { name: line.slice(0, at).trim() || null, url: line.slice(at + 1).trim() };
}

/** What a link shows: its name, else its host. */
export function linkLabel(line: string) {
  const { name, url } = linkParts(line);
  if (name) return name;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * An estimate typed as "90", "45m", "2h", "1h 30m" or "1.5h", in minutes.
 * Empty → null (no estimate); anything else → undefined (not understood).
 */
export function parseEstimate(text: string): number | null | undefined {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  let min: number;
  const hm = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m?)?$/.exec(s);
  if (/^\d+$/.test(s)) min = Number(s);
  else if (hm && (hm[1] || hm[2])) min = Math.round(Number(hm[1] ?? 0) * 60) + Number(hm[2] ?? 0);
  else return undefined;
  return min >= 1 && min <= LIMITS.estimateMin ? min : undefined;
}

// ---------------------------------------------------------------------------
// /todo on Discord: numbers come from one order, so `/todo done 2` ticks
// the second task `/todo list` showed.
// ---------------------------------------------------------------------------

type Listable = { id: string; blockId: string | null; status: TaskStatus; archivedAt: Date | null };

/** Open tasks in the order the website shows them: blocks in the member's sort, each in its ↑/↓ order, then loose tasks. */
export function openInOrder<B extends Sortable & { id: string; archivedAt: Date | null }, T extends Listable>(blocks: B[], tasks: T[], sort: Sort, now: Date) {
  const open = tasks.filter((t) => t.status !== "done" && !t.archivedAt);
  const order = [...sortBlocks(blocks.filter((b) => !b.archivedAt), sort, now).map((b) => b.id), null];
  return order.flatMap((id) => open.filter((t) => t.blockId === id));
}

/** The member's unarchived block with this name (any case and spacing), or null. */
export function findBlock<B extends { name: string; archivedAt: Date | null }>(blocks: B[], name: string) {
  const want = oneLine(name).toLowerCase();
  return blocks.find((b) => !b.archivedAt && oneLine(b.name).toLowerCase() === want) ?? null;
}

/** Discord refuses messages over 2000 characters; replies keep lines up to this, leaving room for a footer. */
export const DISCORD_BUDGET = 1800;

/** The leading lines whose text (one per line) fits in `budget` characters. */
export function fitLines<L extends { text: string }>(lines: L[], budget = DISCORD_BUDGET) {
  const kept: L[] = [];
  let used = 0;
  for (const l of lines) {
    used += l.text.length + 1;
    if (used > budget) break;
    kept.push(l);
  }
  return kept;
}
