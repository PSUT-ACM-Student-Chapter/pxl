// Pure coaching rules (no database or network), tested in coach-stats.test.ts.
import { progress, type ProgressSolve } from "./progress-rules";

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

/**
 * A Codeforces problem from what a coach typed: an ID ("1950A", "1950 C2",
 * "1950-B") or a problemset, contest or gym link. Null when it isn't one.
 */
export function parseProblem(input: string) {
  const s = input.trim();
  const link = /^(?:https?:\/\/)?(?:[\w-]+\.)?codeforces\.com\/(?:problemset\/problem|contest|gym)\/(\d+)(?:\/problem)?\/([A-Za-z]\d?)(?:[/?#].*)?$/i.exec(s);
  const id = link ?? /^(\d+)\s*[-/ ]?\s*([A-Za-z]\d?)$/.exec(s);
  if (!id) return null;
  const contestId = Number(id[1]);
  const index = id[2].toUpperCase();
  return { key: `${contestId}-${index}`, contestId, index, gym: contestId >= 100000 };
}

export type AssignmentState = "done" | "open" | "overdue";

/** Done once the trainee solved it (whenever that was), overdue once its due time passed. */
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
