import "server-only";
import { and, desc, eq, gte, inArray, isNull, max, sql } from "drizzle-orm";
import {
  coachAssignments,
  coachBlocks,
  coachings,
  db,
  formEngagements,
  formResponses,
  forms,
  hiitChecks,
  hiitDays,
  hiitEditions,
  hiitParticipants,
  problemTries,
  reminderRules,
  semesters,
  solves,
  tournamentPlayers,
  tournaments,
  trackItems,
  trackProblemChecks,
  trackProblems,
  tracks,
  trackStudents,
  users,
} from "@/db";
import { evaluateFormAcceptingState, remainingCapacityInfo } from "./form-capacity";
import {
  collectRegisteredIdentifiers,
  formatEventSchedule,
  isUserRegisteredInForm,
} from "./form-schema";
import { filterIdsByHiitAudience } from "./hiit";
import {
  hiitDayDeadlineAt,
  hiitDayUnlockAt,
  isHiitDayUnlockedAt,
  isHiitManualCheckEligible,
} from "./hiit-rules";
import { notifyMany, notifyUser } from "./notify";
import { policyForUser } from "./policy";
import {
  buildBlockUnsolvedMessage,
  buildCoachInactiveMessage,
  buildFormDeadlineNudgeMessage,
  buildHiitStreakRiskMessage,
  buildTournamentUnregisteredMessage,
  buildTrackLectureIncompleteMessage,
  isReminderKind,
  REMINDER_KINDS,
  type ReminderKind,
} from "./reminder-messages";
import { addDaysKey, dayKey } from "./scoring";

export type ReminderRuleRow = typeof reminderRules.$inferSelect;

export async function getReminderRulesForScope(scopeId: string): Promise<Map<ReminderKind, ReminderRuleRow>> {
  const rows = await db.select().from(reminderRules).where(eq(reminderRules.scopeId, scopeId));
  const map = new Map<ReminderKind, ReminderRuleRow>();
  for (const r of rows) {
    if (isReminderKind(r.kind)) map.set(r.kind, r);
  }
  return map;
}

export async function getReminderRulesForKinds(
  kinds: ReminderKind[],
  scopeIds: string[],
): Promise<Map<string, ReminderRuleRow>> {
  if (!kinds.length || !scopeIds.length) return new Map();
  const rows = await db
    .select()
    .from(reminderRules)
    .where(and(inArray(reminderRules.kind, kinds), inArray(reminderRules.scopeId, scopeIds)));
  const map = new Map<string, ReminderRuleRow>();
  for (const r of rows) map.set(`${r.kind}:${r.scopeId}`, r);
  return map;
}

async function disableRule(id: string) {
  await db.update(reminderRules).set({ enabled: false, updatedAt: new Date() }).where(eq(reminderRules.id, id));
}

export async function upsertReminderRule(input: {
  kind: ReminderKind;
  scopeId: string;
  createdBy: string;
  enabled: boolean;
  cooldownHours: number;
  threshold: number;
  customNote?: string | null;
}) {
  const cooldownHours = Math.max(6, Math.min(336, Math.round(input.cooldownHours)));
  const maxThreshold = input.kind === "form_deadline_nudge" ? 168 : 90;
  const minThreshold = input.kind === "hiit_streak_risk" ? 0 : 1;
  const threshold = Math.max(minThreshold, Math.min(maxThreshold, Math.round(input.threshold)));
  const customNote = (input.customNote ?? "").trim().slice(0, 300) || null;
  await db
    .insert(reminderRules)
    .values({
      kind: input.kind,
      scopeId: input.scopeId,
      createdBy: input.createdBy,
      enabled: input.enabled,
      cooldownHours,
      threshold,
      customNote,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [reminderRules.kind, reminderRules.scopeId],
      set: {
        enabled: input.enabled,
        cooldownHours,
        threshold,
        customNote,
        updatedAt: new Date(),
      },
    });
}

function daysBetweenKeys(fromKey: string, toKey: string): number {
  const a = Date.parse(`${fromKey}T00:00:00Z`);
  const b = Date.parse(`${toKey}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

const RULE_CONCURRENCY = 4;

/**
 * Evaluate all enabled smart reminder automations.
 * Called by `/api/cron/sync` and optionally triggered manually by admins.
 * Every send uses a cooldown-bucketed `dedupeKey` so recipients are never spammed.
 */
export async function runReminderAutomations(): Promise<{ rulesChecked: number; notified: number }> {
  const rules = await db.select().from(reminderRules).where(eq(reminderRules.enabled, true));
  if (!rules.length) return { rulesChecked: 0, notified: 0 };

  const now = new Date();
  const today = dayKey(now);
  let notified = 0;

  for (let i = 0; i < rules.length; i += RULE_CONCURRENCY) {
    const chunk = rules.slice(i, i + RULE_CONCURRENCY);
    const counts = await Promise.all(
      chunk.map(async (rule) => {
        if (!isReminderKind(rule.kind)) return 0;
        const bucket = Math.floor(now.getTime() / (Math.max(6, rule.cooldownHours) * 3_600_000));
        try {
          if (rule.kind === "coach_block_unsolved") return await evalCoachBlockUnsolved(rule, today, bucket);
          if (rule.kind === "coach_inactive") return await evalCoachInactive(rule, now, bucket);
          if (rule.kind === "track_lecture_incomplete") return await evalTrackLectureIncomplete(rule, now, bucket);
          if (rule.kind === "tournament_unregistered") return await evalTournamentUnregistered(rule, now, bucket);
          if (rule.kind === "hiit_streak_risk") return await evalHiitStreakRisk(rule, now);
          if (rule.kind === "form_deadline_nudge") return await evalFormDeadlineNudge(rule, now, bucket);
        } catch (e) {
          console.error(`[reminders] rule ${rule.kind}:${rule.scopeId} failed`, (e as Error).message);
        }
        return 0;
      }),
    );
    for (const c of counts) notified += c;
  }

  return { rulesChecked: rules.length, notified };
}

async function getActiveCoachingPair(scopeId: string) {
  const [pair] = await db
    .select({
      id: coachings.id,
      traineeId: coachings.traineeId,
      coachId: coachings.coachId,
      startedAt: coachings.startedAt,
      traineeHandle: users.cfHandle,
    })
    .from(coachings)
    .leftJoin(users, eq(users.id, coachings.traineeId))
    .where(and(eq(coachings.id, scopeId), isNull(coachings.endedAt)));
  if (!pair?.traineeId || !pair.coachId) return null;
  const [coachRow] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, pair.coachId));
  return {
    ...pair,
    traineeId: pair.traineeId,
    coachId: pair.coachId,
    coachHandle: coachRow?.handle ?? coachRow?.name ?? "your coach",
  };
}

async function evalCoachBlockUnsolved(rule: ReminderRuleRow, today: string, bucket: number): Promise<number> {
  const pair = await getActiveCoachingPair(rule.scopeId);
  if (!pair) {
    await disableRule(rule.id);
    return 0;
  }

  const maxEnd = addDaysKey(today, rule.threshold);
  const blocks = await db
    .select()
    .from(coachBlocks)
    .where(
      and(
        eq(coachBlocks.coachingId, pair.id),
        sql`${coachBlocks.startsOn} <= ${today}`,
        sql`${coachBlocks.endsOn} >= ${today}`,
        sql`${coachBlocks.endsOn} <= ${maxEnd}`,
      ),
    );
  if (!blocks.length) return 0;

  const blockIds = blocks.map((b) => b.id);
  const assignments = await db
    .select({ blockId: coachAssignments.blockId, problemKey: coachAssignments.problemKey, doneAt: coachAssignments.doneAt })
    .from(coachAssignments)
    .where(and(eq(coachAssignments.coachingId, pair.id), inArray(coachAssignments.blockId, blockIds), isNull(coachAssignments.removedAt)));
  if (!assignments.length) return 0;

  const keys = [...new Set(assignments.map((a) => a.problemKey))];
  const solvedRows = await db
    .select({ problemKey: solves.problemKey })
    .from(solves)
    .where(and(eq(solves.userId, pair.traineeId), inArray(solves.problemKey, keys)));
  const solvedSet = new Set(solvedRows.map((s) => s.problemKey));

  let sent = 0;
  for (const b of blocks) {
    const inBlock = assignments.filter((a) => a.blockId === b.id);
    if (!inBlock.length) continue;
    const remaining = inBlock.filter((a) => !a.doneAt && !solvedSet.has(a.problemKey)).length;
    if (remaining === 0) continue;

    const daysLeft = Math.max(0, daysBetweenKeys(today, b.endsOn));
    const msg = buildBlockUnsolvedMessage({
      blockName: b.name,
      remaining,
      total: inBlock.length,
      daysLeft,
      coachHandle: pair.coachHandle,
      customNote: rule.customNote,
    });
    const url = pair.traineeHandle ? `/coach/${encodeURIComponent(pair.traineeHandle)}?tab=plan` : "/coach";
    const res = await notifyUser(pair.traineeId, {
      category: "reminders",
      title: msg.title,
      body: msg.body,
      url,
      dedupeKey: `reminder:${rule.id}:${b.id}:${bucket}`,
    });
    sent += res.reached;
  }
  return sent;
}

async function evalCoachInactive(rule: ReminderRuleRow, now: Date, bucket: number): Promise<number> {
  const pair = await getActiveCoachingPair(rule.scopeId);
  if (!pair) {
    await disableRule(rule.id);
    return 0;
  }

  const [last] = await db.select({ latest: max(solves.solvedAt) }).from(solves).where(eq(solves.userId, pair.traineeId));
  const refDate = last?.latest ?? pair.startedAt;
  const daysSinceSolve = Math.floor((now.getTime() - refDate.getTime()) / 86_400_000);
  if (daysSinceSolve < rule.threshold) return 0;

  const msg = buildCoachInactiveMessage({
    daysSinceSolve,
    coachHandle: pair.coachHandle,
    customNote: rule.customNote,
  });
  const url = pair.traineeHandle ? `/coach/${encodeURIComponent(pair.traineeHandle)}?tab=next` : "/coach";
  const res = await notifyUser(pair.traineeId, {
    category: "reminders",
    title: msg.title,
    body: msg.body,
    url,
    dedupeKey: `reminder:${rule.id}:${bucket}`,
  });
  return res.reached;
}

async function evalTrackLectureIncomplete(rule: ReminderRuleRow, now: Date, bucket: number): Promise<number> {
  const [currentSem] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1);
  if (!currentSem) return 0;

  const [[track], students] = await Promise.all([
    db.select({ slug: tracks.slug, name: tracks.name }).from(tracks).where(eq(tracks.slug, rule.scopeId)),
    db
      .select({ userId: trackStudents.userId })
      .from(trackStudents)
      .where(and(eq(trackStudents.semesterId, currentSem.id), eq(trackStudents.trackSlug, rule.scopeId))),
  ]);
  if (!track || !students.length) return 0;

  // Latest published lecture in this track published at least `threshold` days ago
  const cutoffIso = new Date(now.getTime() - rule.threshold * 86_400_000).toISOString();
  const [lecture] = await db
    .select({ id: trackItems.id, title: trackItems.title })
    .from(trackItems)
    .where(
      and(
        eq(trackItems.semesterId, currentSem.id),
        eq(trackItems.trackSlug, track.slug),
        eq(trackItems.kind, "lecture"),
        eq(trackItems.status, "published"),
        isNull(trackItems.deletedAt),
        sql`coalesce(${trackItems.announcedAt}, ${trackItems.happensAt}, ${trackItems.updatedAt}) <= ${cutoffIso}::timestamptz`,
      ),
    )
    .orderBy(desc(trackItems.createdAt))
    .limit(1);
  if (!lecture) return 0;

  const probs = await db
    .select({ id: trackProblems.id, problemKey: trackProblems.problemKey })
    .from(trackProblems)
    .where(eq(trackProblems.itemId, lecture.id));
  if (!probs.length) return 0;

  const studentIds = students.map((s) => s.userId);
  const probIds = probs.map((p) => p.id);
  const cfKeys = probs.map((p) => p.problemKey).filter((k): k is string => Boolean(k));

  const [checks, solvedRows] = await Promise.all([
    db
      .select({ userId: trackProblemChecks.userId, problemId: trackProblemChecks.trackProblemId })
      .from(trackProblemChecks)
      .where(and(inArray(trackProblemChecks.userId, studentIds), inArray(trackProblemChecks.trackProblemId, probIds))),
    cfKeys.length
      ? db
          .select({ userId: solves.userId, problemKey: solves.problemKey })
          .from(solves)
          .where(and(inArray(solves.userId, studentIds), inArray(solves.problemKey, cfKeys)))
      : [],
  ]);

  const checkedByUser = new Map<string, Set<string>>();
  for (const c of checks) {
    const s = checkedByUser.get(c.userId) ?? new Set();
    s.add(c.problemId);
    checkedByUser.set(c.userId, s);
  }
  const solvedByUser = new Map<string, Set<string>>();
  for (const s of solvedRows) {
    const set = solvedByUser.get(s.userId) ?? new Set();
    set.add(s.problemKey);
    solvedByUser.set(s.userId, set);
  }

  // Group incomplete students by solved count so we send batched notifyMany calls (not N+1 notifyUser).
  const bySolved = new Map<number, string[]>();
  for (const uid of studentIds) {
    const uChecks = checkedByUser.get(uid);
    const uSolves = solvedByUser.get(uid);
    let done = 0;
    for (const p of probs) {
      if (uChecks?.has(p.id) || (p.problemKey && uSolves?.has(p.problemKey))) done++;
    }
    if (done >= probs.length) continue;
    const list = bySolved.get(done) ?? [];
    list.push(uid);
    bySolved.set(done, list);
  }

  let sent = 0;
  const url = `/training/${track.slug}/lecture/${lecture.id}`;
  for (const [done, uids] of bySolved) {
    const msg = buildTrackLectureIncompleteMessage({
      trackName: track.name,
      lectureTitle: lecture.title,
      solved: done,
      total: probs.length,
      customNote: rule.customNote,
    });
    const res = await notifyMany(uids, {
      category: "reminders",
      trackSlug: track.slug,
      title: msg.title,
      body: msg.body,
      url,
      dedupeKey: `reminder:${rule.id}:${lecture.id}:${bucket}`,
    });
    sent += res.reached;
  }
  return sent;
}

async function evalTournamentUnregistered(rule: ReminderRuleRow, now: Date, bucket: number): Promise<number> {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, rule.scopeId));
  if (!t || t.status !== "registration") {
    await disableRule(rule.id);
    return 0;
  }
  if (!t.regClosesAt) return 0;

  const hoursLeft = (t.regClosesAt.getTime() - now.getTime()) / 3_600_000;
  if (hoursLeft <= 0 || hoursLeft > rule.threshold) return 0;

  const [registered, candidates] = await Promise.all([
    db.select({ userId: tournamentPlayers.userId }).from(tournamentPlayers).where(eq(tournamentPlayers.tournamentId, t.id)),
    db
      .select({ id: users.id, cfRating: users.cfRating })
      .from(users)
      .where(and(eq(users.banned, false), sql`${users.cfHandle} is not null`)),
  ]);
  const regSet = new Set(registered.map((r) => r.userId));
  if (regSet.size >= t.maxPlayers) return 0;

  const eligibleIds = candidates
    .filter((u) => {
      if (regSet.has(u.id)) return false;
      if (u.cfRating == null) return t.allowUnrated;
      if (t.minRating != null && u.cfRating < t.minRating) return false;
      if (t.maxRating != null && u.cfRating > t.maxRating) return false;
      return true;
    })
    .map((u) => u.id);
  if (!eligibleIds.length) return 0;

  const msg = buildTournamentUnregisteredMessage({
    title: t.title,
    hoursLeft,
    registeredCount: regSet.size,
    maxPlayers: t.maxPlayers,
    customNote: rule.customNote,
  });
  const res = await notifyMany(eligibleIds, {
    category: "reminders",
    title: msg.title,
    body: msg.body,
    url: `/tournaments/${t.id}`,
    dedupeKey: `reminder:${rule.id}:${bucket}`,
  });
  return res.reached;
}

/** Only nudge during the final 8 hours of a day's 24h on-time window (calm evening reminder). */
const HIIT_NUDGE_FINAL_HOURS = 8;

async function evalHiitStreakRisk(rule: ReminderRuleRow, now: Date): Promise<number> {
  if (!(await policyForUser(null)).feature("hiit").visible) return 0;

  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, rule.scopeId), isNull(hiitEditions.deletedAt)));
  if (!edition || edition.status !== "active") {
    await disableRule(rule.id);
    return 0;
  }

  const allDays = await db
    .select()
    .from(hiitDays)
    .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)));
  const unlockedDays = allDays
    .filter((d) => isHiitDayUnlockedAt(now, d.day, edition.unlockTime, d.unlockAtOverride))
    .sort((a, b) => a.dayNumber - b.dayNumber);

  const currentDay = unlockedDays.at(-1);
  if (!currentDay) return 0;

  // Respect configurable Amman unlock time + 24h rolling window: nudge only in the last 8h before cutoff.
  const firstUnlockAt = hiitDayUnlockAt(unlockedDays[0].day, edition.unlockTime, unlockedDays[0].unlockAtOverride);
  const unlockAt = hiitDayUnlockAt(currentDay.day, edition.unlockTime, currentDay.unlockAtOverride);
  const deadlineMs = hiitDayDeadlineAt(currentDay.day, edition.unlockTime, currentDay.unlockAtOverride).getTime();
  const remainingMs = deadlineMs - now.getTime();
  if (remainingMs <= 0 || remainingMs > HIIT_NUDGE_FINAL_HOURS * 3_600_000) return 0;

  const eligibleCheckDayIds = unlockedDays.filter(isHiitManualCheckEligible).map((d) => d.id);
  const cfKeys = [...new Set(unlockedDays.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const eligibleUser = and(eq(users.banned, false), isNull(users.testExpiresAt));

  const [enrolledRows, allChecks, allSolves, activeTryRows] = await Promise.all([
    db
      .select({ userId: hiitParticipants.userId })
      .from(hiitParticipants)
      .innerJoin(users, eq(users.id, hiitParticipants.userId))
      .where(and(eq(hiitParticipants.editionId, edition.id), eligibleUser)),
    eligibleCheckDayIds.length
      ? db
          .select({ userId: hiitChecks.userId, dayId: hiitChecks.hiitDayId })
          .from(hiitChecks)
          .innerJoin(users, eq(users.id, hiitChecks.userId))
          .where(and(inArray(hiitChecks.hiitDayId, eligibleCheckDayIds), eligibleUser))
      : Promise.resolve([]),
    cfKeys.length
      ? db
          .select({ userId: solves.userId, problemKey: solves.problemKey, solvedAt: solves.solvedAt })
          .from(solves)
          .innerJoin(users, eq(users.id, solves.userId))
          .where(and(inArray(solves.problemKey, cfKeys), eligibleUser))
      : Promise.resolve([]),
    currentDay.problemKey
      ? db
          .select({ userId: problemTries.userId })
          .from(problemTries)
          .where(and(eq(problemTries.problemKey, currentDay.problemKey), gte(problemTries.firstAt, unlockAt)))
      : Promise.resolve([]),
  ]);

  const checksByDay = new Map<string, Set<string>>();
  for (const c of allChecks) {
    const s = checksByDay.get(c.dayId) ?? new Set();
    s.add(c.userId);
    checksByDay.set(c.dayId, s);
  }
  const solvesByKey = new Map<string, Set<string>>();
  const campaignActiveSolvers = new Set<string>();
  for (const s of allSolves) {
    const set = solvesByKey.get(s.problemKey) ?? new Set();
    set.add(s.userId);
    solvesByKey.set(s.problemKey, set);
    // Only treat a CF solver as implicitly enrolled if they actually solved during this campaign (not years prior).
    if (s.solvedAt.getTime() >= firstUnlockAt.getTime()) {
      campaignActiveSolvers.add(s.userId);
    }
  }
  const activelySolvingIds = new Set(activeTryRows.map((r) => r.userId));

  const solvedOnDay = (d: (typeof unlockedDays)[number], uid: string) =>
    Boolean(checksByDay.get(d.id)?.has(uid) || (d.problemKey && solvesByKey.get(d.problemKey)?.has(uid)));

  // Enrolled audience: explicit `hiit_participants` ∪ members who solved/checked a day during this campaign.
  const enrolledIds = new Set<string>(enrolledRows.map((r) => r.userId));
  for (const set of checksByDay.values()) for (const uid of set) enrolledIds.add(uid);
  // CF solvers outside a restricted edition's audience never joined it, so they get no nudge.
  for (const uid of await filterIdsByHiitAudience([...campaignActiveSolvers], edition.audience)) enrolledIds.add(uid);

  const dayByNumber = new Map(unlockedDays.map((d) => [d.dayNumber, d]));
  const minThreshold = Math.max(0, rule.threshold);
  const byStreak = new Map<number, string[]>();

  for (const uid of enrolledIds) {
    // Zero spam: skip anyone who already solved today OR is actively submitting right now.
    if (solvedOnDay(currentDay, uid) || activelySolvingIds.has(uid)) continue;

    let streak = 0;
    for (let num = currentDay.dayNumber - 1; num >= 1; num--) {
      const prev = dayByNumber.get(num);
      if (!prev || !solvedOnDay(prev, uid)) break;
      streak++;
    }
    if (streak < minThreshold) continue;
    const list = byStreak.get(streak) ?? [];
    list.push(uid);
    byStreak.set(streak, list);
  }

  let sent = 0;
  for (const [streak, uids] of byStreak) {
    const msg =
      streak > 0
        ? buildHiitStreakRiskMessage({
            editionName: edition.name,
            dayNumber: currentDay.dayNumber,
            dayTitle: currentDay.title,
            streak,
            customNote: rule.customNote,
          })
        : {
            title: `${edition.name} · Day ${currentDay.dayNumber} is still open`,
            body: rule.customNote
              ? `${rule.customNote}\nToday's HIIT problem "${currentDay.title}" is waiting on PXL Arena.`
              : `Today's HIIT problem "${currentDay.title}" is still within its 24h on-time window on PXL Arena.`,
          };
    const res = await notifyMany(uids, {
      category: "reminders",
      title: msg.title,
      body: msg.body,
      url: `/hiit?edition=${encodeURIComponent(edition.slug)}`,
      dedupeKey: `reminder:${rule.id}:${currentDay.id}`,
    });
    sent += res.reached;
  }
  return sent;
}

async function evalFormDeadlineNudge(rule: ReminderRuleRow, now: Date, bucket: number): Promise<number> {
  const [form] = await db.select().from(forms).where(eq(forms.id, rule.scopeId));
  if (form?.deletedAt) return 0;
  if (!form || form.status !== "open" || !form.closesAt) {
    await disableRule(rule.id);
    return 0;
  }

  const hoursLeft = (form.closesAt.getTime() - now.getTime()) / 3_600_000;
  if (hoursLeft <= 0) {
    await disableRule(rule.id);
    return 0;
  }
  if (hoursLeft > rule.threshold) return 0;

  const [responses, engagements, candidates] = await Promise.all([
    db
      .select({
        userId: formResponses.userId,
        answers: formResponses.answers,
        respondentEmail: formResponses.respondentEmail,
        partySize: formResponses.partySize,
      })
      .from(formResponses)
      .where(eq(formResponses.formId, form.id)),
    db
      .select({ userId: formEngagements.userId, stage: formEngagements.stage })
      .from(formEngagements)
      .where(eq(formEngagements.formId, form.id)),
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.banned, false), isNull(users.testExpiresAt))),
  ]);

  const userCount = responses.reduce((sum, r) => sum + (r.partySize || 1), 0);
  const counts = { responseCount: responses.length, userCount };
  const accepting = evaluateFormAcceptingState(form, counts, now);
  if (!accepting.open) {
    // Only permanently disable for non-reversible states (closed/expired/draft);
    // a full form can reopen automatically if a response is deleted.
    if (accepting.reason !== "full") {
      await disableRule(rule.id);
    }
    return 0;
  }

  const registeredByResponse = collectRegisteredIdentifiers(form.schema, responses);
  const stageByUser = new Map<string, "opened" | "started" | "submitted" | "edited" | "deleted">();
  for (const e of engagements) stageByUser.set(e.userId, e.stage);

  const buckets: Record<"started" | "opened" | "unopened", string[]> = {
    started: [],
    opened: [],
    unopened: [],
  };
  for (const u of candidates) {
    if (isUserRegisteredInForm(u.id, u.email, registeredByResponse)) continue;
    const st = stageByUser.get(u.id);
    if (st === "deleted") continue;
    if (st === "started") buckets.started.push(u.id);
    else if (st === "opened") buckets.opened.push(u.id);
    else buckets.unopened.push(u.id);
  }

  const spotsLeft = remainingCapacityInfo(form, counts).nudgeSpotsLeft;
  const schedule = formatEventSchedule(form.schema?.eventDetails);

  let sent = 0;
  for (const engagement of ["started", "opened", "unopened"] as const) {
    const uids = buckets[engagement];
    if (!uids.length) continue;
    const msg = buildFormDeadlineNudgeMessage({
      title: form.title,
      hoursLeft,
      spotsLeft,
      eventWhen: schedule?.when ?? null,
      eventLocation: schedule?.location ?? null,
      engagement,
      category: form.category,
      customNote: rule.customNote,
    });
    const res = await notifyMany(uids, {
      category: "events",
      title: msg.title,
      body: msg.body,
      url: `/forms/${form.slug}`,
      dedupeKey: `reminder:${rule.id}:${bucket}`,
    });
    sent += res.reached;
  }
  return sent;
}

export { REMINDER_KINDS };
