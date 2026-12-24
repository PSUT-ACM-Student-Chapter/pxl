import type { SoloItemSource, TeamItemSource } from "./coach-goals-types";

/**
 * Pure authorization & eligibility rules shared between `coaching.ts` and `team-coaching.ts`
 * so critical permission checks and 1:1 opt-in linking stay unit-testable without a database.
 */

export function canMutateSoloItem(params: {
  isCoachOrSelfCoach: boolean;
  isTrainee: boolean;
  source: SoloItemSource;
}): boolean {
  if (params.isCoachOrSelfCoach) return true;
  return params.isTrainee && params.source === "self";
}

export function canMutateTeamAssignment(params: {
  role: "coach" | "manager" | "member";
  source: TeamItemSource;
  kind: string;
  action: "toggle" | "remove";
}): boolean {
  if (params.role === "coach" || params.role === "manager") return true;
  if (params.action === "remove") return params.source === "team";
  // Members may toggle team-added items or non-problem items (e.g. articles/notes),
  // but coach-assigned Codeforces problems tick off automatically via solves.
  return params.source === "team" || params.kind !== "problem";
}

export function canMutateTeamGoal(params: {
  role: "coach" | "manager" | "member";
  source: TeamItemSource;
}): boolean {
  if (params.role === "coach" || params.role === "manager") return true;
  return params.source === "team";
}

/**
 * Decide which eligible team members should be linked 1:1 under `coachId` when opt-in 1:1 linking runs.
 * - Never links the coach to themselves or to an ancestor in the coaching tree (cycle-safe).
 * - Never overwrites an existing active 1:1 coach (counts `skippedExistingCoach` when coached by someone else).
 * - Never silently disrupts teammates who have pending 1:1 offers from other coaches.
 */
export function selectMembersForOneOnOneLink(params: {
  coachId: string;
  eligibleMemberIds: string[];
  activePairs: { coachId: string | null; traineeId: string | null }[];
  pendingSoloOfferTraineeIds: Iterable<string>;
}): { toLink: string[]; skippedExistingCoach: number; skippedPendingOffer: number; skippedCycle: number } {
  const activeCoachOf = new Map<string, string>();
  for (const p of params.activePairs) {
    if (p.traineeId && p.coachId) activeCoachOf.set(p.traineeId, p.coachId);
  }

  const ancestorsOfCoach = new Set<string>([params.coachId]);
  let cur: string | undefined = params.coachId;
  while (cur && activeCoachOf.has(cur)) {
    const next: string = activeCoachOf.get(cur)!;
    if (ancestorsOfCoach.has(next)) break;
    ancestorsOfCoach.add(next);
    cur = next;
  }

  const hasPendingOffer = new Set(params.pendingSoloOfferTraineeIds);
  const toLink: string[] = [];
  let skippedExistingCoach = 0;
  let skippedPendingOffer = 0;
  let skippedCycle = 0;

  for (const traineeId of params.eligibleMemberIds) {
    if (traineeId === params.coachId) continue;
    const existingCoach = activeCoachOf.get(traineeId);
    if (existingCoach) {
      if (existingCoach !== params.coachId) skippedExistingCoach += 1;
      continue;
    }
    if (hasPendingOffer.has(traineeId)) {
      skippedPendingOffer += 1;
      continue;
    }
    if (ancestorsOfCoach.has(traineeId)) {
      skippedCycle += 1;
      continue;
    }
    toLink.push(traineeId);
    activeCoachOf.set(traineeId, params.coachId);
  }

  return { toLink, skippedExistingCoach, skippedPendingOffer, skippedCycle };
}
