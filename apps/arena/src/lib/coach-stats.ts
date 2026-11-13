// Pure coaching rules (no database or network), tested in coach-stats.test.ts.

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
