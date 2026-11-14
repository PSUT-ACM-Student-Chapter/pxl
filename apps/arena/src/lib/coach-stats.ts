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
