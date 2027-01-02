"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { coachings, db, users } from "@/db";
import { logAdmin } from "@/lib/admin";
import { requireMember, requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { acceptOffer, addGoal, addNote, answerRenewal, approveCoach, assign, assignMany, coachRow, declineOffer, deleteBlock, deleteGoal, deleteNote, editAssignment, endPair, getBlockReport, getCoachCapacityConfig, isManager, joinPool, leavePool, markLink, moveAssignment, moveToBlock, openHint, reorderAssignments, saveBlock, saveCoachCapacityConfig, saveContestRules, saveHints, sendOffer, startAssignment, startSelfCoaching, stopSelfCoaching, pairDirectly, setCapacity, star, stopCoaching, tickGoal, unassign, unstar, volunteer, withdrawOffer } from "@/lib/coaching";
import { GOAL_KINDS } from "@/lib/coach-goals-types";
import { addChart, deleteChart, moveChart } from "@/lib/coach-charts";
import { addFeedback, deleteFeedback, deleteTraineeNote, saveTraineeNote } from "@/lib/coach-notebook";
import { CHART_BYS, CHART_COUNTS, CHART_FRAMES, CONTEST_TYPES, contestRulesProblem, HARD_MAX_CAPACITY, HARD_MIN_CAPACITY, MAX_HINTS, normalizeLetterTargets, parseProblem } from "@/lib/coach-stats";
import { answerStillHere, startSession, stopSession } from "@/lib/coach-sessions";
import { deleteTopic, moveTopic, reorderTopics, saveTopic, setTopicStatus, TOPIC_STATUSES } from "@/lib/coach-topics";
import { notifyAdmins, notifyUser } from "@/lib/notify";
import { readNotifyOverrides } from "@/lib/notify-rules";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { dayKey } from "@/lib/scoring";
import { ammanDateTime } from "@/lib/track-input";
import { setArenaUndoToast } from "@/lib/undo-toast";
import { cleanText } from "@/lib/user-text";

// Coaching's actions. Each checks who's asking again (server actions are
// public endpoints, so a hidden button is not enough). Manager actions are
// logged.

export type CoachState = { error?: string; ok?: string } | undefined;

const uuid = z.string().uuid();
// What members write for others to read: trimmed, without invisible direction controls (user-text.ts).
const text = z.string().overwrite(cleanText);
// A block picked in a form: one of the pair's blocks, or "" for none (coaching.ts checks it's theirs).
const block = z.union([z.literal("").transform(() => null), uuid]);
// The same for a learning plan item.
const topic = block;

const refresh = () => {
  revalidatePath("/coach");
  revalidatePath("/coach/manage");
  revalidatePath("/coach/[handle]", "page");
};

function notifyTraineeOfPair(
  pairId: string,
  coach: { id: string; cfHandle: string },
  opts: { title: string; body: string; tab?: string; dedupeKey?: string; form?: FormData },
) {
  const overrides = opts.form ? readNotifyOverrides(opts.form) : {};
  after(async () => {
    const [row] = await db
      .select({ traineeId: coachings.traineeId, handle: users.cfHandle })
      .from(coachings)
      .leftJoin(users, eq(users.id, coachings.traineeId))
      .where(eq(coachings.id, pairId));
    if (!row?.traineeId || row.traineeId === coach.id) return;
    const url = row.handle ? `/coach/${encodeURIComponent(row.handle)}${opts.tab ? `?tab=${opts.tab}` : ""}` : "/coach";
    await notifyUser(row.traineeId, {
      category: "coaching",
      title: overrides.title ?? opts.title,
      body: overrides.body ?? opts.body,
      discordText: overrides.discordText,
      emailTemplate: overrides.emailTemplate,
      emailBannerLabel: overrides.emailBannerLabel,
      emailCtaLabel: overrides.emailCtaLabel,
      url,
      actorId: coach.id,
      dedupeKey: opts.dedupeKey,
    });
  });
}

export async function volunteerAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const hasModeFields = form.has("acceptsModePresent");
  const parsed = z
    .object({
      capacity: z.coerce.number().int().min(HARD_MIN_CAPACITY, "Pick at least 1.").max(HARD_MAX_CAPACITY),
      bio: text.max(500, "Keep it under 500 characters."),
    })
    .safeParse({ capacity: form.get("capacity"), bio: form.get("bio") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await volunteer(me, {
    ...parsed.data,
    acceptsSolo: hasModeFields ? form.get("acceptsSolo") === "on" : undefined,
    acceptsTeams: hasModeFields ? form.get("acceptsTeams") === "on" : undefined,
  });
  if ("ok" in r && r.ok.toLowerCase().includes("approv")) {
    after(async () => {
      await notifyAdmins({
        actorId: me.id,
        title: `New coach application: ${me.cfHandle}`,
        body: `${me.cfHandle} volunteered to coach (capacity: ${parsed.data.capacity}). Review and approve on Coaching Manager.`,
        url: "/coach/manage",
        dedupeKey: `coach:volunteer:${me.id}:${dayKey(new Date())}`,
      });
    });
  }
  refresh();
  return r;
}

export async function stopCoachingAction() {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  await stopCoaching(me.id);
  refresh();
}

export async function startSelfCoachingAction() {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  await startSelfCoaching(me);
  refresh();
}

export async function stopSelfCoachingAction() {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  await stopSelfCoaching(me);
  refresh();
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export async function joinPoolAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const note = text.max(300, "Keep it under 300 characters.").safeParse(form.get("note") ?? "");
  if (!note.success) return { error: note.error.issues[0]?.message ?? "Check the form." };
  const r = await joinPool(me, note.data);
  refresh();
  return r;
}

export async function leavePoolAction() {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  await leavePool(me.id);
  refresh();
}

/** Star or unstar a coach (`on` = "1" stars). */
export async function starAction(form: FormData) {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("coach"));
  if (!id.success) return;
  if (form.get("on") === "1") await star(me.id, id.data);
  else await unstar(me.id, id.data);
  refresh();
}

export async function sendOfferAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const parsed = z
    .object({ trainee: uuid, message: text.max(300, "Keep it under 300 characters.") })
    .safeParse({ trainee: form.get("trainee"), message: form.get("message") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await sendOffer(me, parsed.data.trainee, parsed.data.message);
  if (!("error" in r)) {
    trackServer(me.id, "coach_action", { action: "offer_sent" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  refresh();
  return r;
}

export async function withdrawOfferAction(form: FormData) {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("offer"));
  if (!id.success) return;
  await withdrawOffer(me.id, id.data);
  refresh();
}

export async function acceptOfferAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const id = uuid.safeParse(form.get("offer"));
  if (!id.success) return { error: "That offer is no longer open." };
  const r = await acceptOffer(me.id, id.data);
  if (!("error" in r)) {
    trackServer(me.id, "coach_action", { action: "offer_accepted" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  refresh();
  return r;
}

export async function declineOfferAction(form: FormData) {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("offer"));
  if (!id.success) return;
  await declineOffer(me.id, id.data);
  refresh();
}

/** End a pair: its coach, its trainee or a manager (logged when it's a manager's call). */
export async function endPairAction(form: FormData) {
  const me = await requireUser();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("pair"));
  if (!id.success) return;
  const r = await endPair(me, id.data);
  if ("ok" in r && r.managed) await logAdmin(me, "coaching.end", id.data);
  refresh();
}

/** Answer "keep coaching together this semester?" (either side's END ends the pair). */
export async function answerRenewalAction(form: FormData) {
  const me = await requireMember();
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const parsed = z.object({ pair: uuid, answer: z.enum(["keep", "end"]) }).safeParse({ pair: form.get("pair"), answer: form.get("answer") });
  if (!parsed.success) return;
  await answerRenewal(me, parsed.data.pair, parsed.data.answer);
  refresh();
}

// ---------------------------------------------------------------------------
// The pair's workspace (only the current coach writes; coaching.ts checks)
// ---------------------------------------------------------------------------

export async function assignAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({
      pair: uuid,
      problem: z.string().trim().min(1, "Paste a problem link or ID.").max(300),
      name: text.max(200),
      note: text.max(300, "Keep the note under 300 characters."),
      due: z.string().trim(),
      block,
      topic,
    })
    .safeParse({ pair: form.get("pair"), problem: form.get("problem") ?? "", name: form.get("name") ?? "", note: form.get("note") ?? "", due: form.get("due") ?? "", block: form.get("block") ?? "", topic: form.get("topic") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const dueAt = parsed.data.due ? ammanDateTime(parsed.data.due) : null;
  if (parsed.data.due && !dueAt) return { error: "Pick a due date and time." };
  const r = await assign(me, parsed.data.pair, { ...parsed.data, dueAt, blockId: parsed.data.block, topicId: parsed.data.topic });
  refresh();
  return r;
}

/** Change an assigned problem's link, name, note, due date, and optionally block/topic (an empty due date clears it). */
export async function editAssignmentAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const hasOrganize = form.has("organizePresent");
  const parsed = z
    .object({
      assignment: uuid,
      problem: z.string().trim().min(1, "Paste a problem link or ID.").max(300),
      name: text.max(200),
      note: text.max(300, "Keep the note under 300 characters."),
      due: z.string().trim(),
      block: hasOrganize ? block : z.undefined(),
      topic: hasOrganize ? topic : z.undefined(),
    })
    .safeParse({
      assignment: form.get("assignment"),
      problem: form.get("problem") ?? "",
      name: form.get("name") ?? "",
      note: form.get("note") ?? "",
      due: form.get("due") ?? "",
      block: hasOrganize ? (form.get("block") ?? "") : undefined,
      topic: hasOrganize ? (form.get("topic") ?? "") : undefined,
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const dueAt = parsed.data.due ? ammanDateTime(parsed.data.due) : null;
  if (parsed.data.due && !dueAt) return { error: "Pick a due date and time." };
  const r = await editAssignment(me, parsed.data.assignment, {
    problem: parsed.data.problem,
    name: parsed.data.name,
    note: parsed.data.note,
    dueAt,
    ...(hasOrganize ? { blockId: parsed.data.block ?? null, topicId: parsed.data.topic ?? null } : {}),
  });
  refresh();
  return r;
}

/** Assign a pasted list of problems (up to 30). */
export async function assignListAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({
      pair: uuid,
      list: z.string().trim().min(1, "Paste problem links or IDs.").max(5000, "That's too long: paste up to 30 problems."),
      note: text.max(300, "Keep notes under 300 characters."),
      due: z.string().trim(),
      block,
      topic,
    })
    .safeParse({
      pair: form.get("pair"),
      list: form.get("list") ?? "",
      note: form.get("note") ?? "",
      due: form.get("due") ?? "",
      block: form.get("block") ?? "",
      topic: form.get("topic") ?? "",
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const dueAt = parsed.data.due ? ammanDateTime(parsed.data.due) : null;
  if (parsed.data.due && !dueAt) return { error: "Pick a due date and time." };
  const r = await assignMany(me, parsed.data.pair, parsed.data.list, parsed.data.block, parsed.data.topic, {
    note: parsed.data.note,
    dueAt,
  });
  refresh();
  return r;
}

export async function unassignAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("assignment"));
  if (!id.success) return;
  await unassign(me, id.data);
  refresh();
}

/** Move a problem up or down its list in the set. */
export async function moveAssignmentAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ assignment: uuid, by: z.enum(["-1", "1"]) }).safeParse({ assignment: form.get("assignment"), by: form.get("by") });
  if (!parsed.success) return;
  await moveAssignment(me, parsed.data.assignment, parsed.data.by === "1" ? 1 : -1);
  refresh();
}

/** Save the full order of problems in one block (or outside any block when `blockId` is null). */
export async function reorderAssignmentsAction(pairId: string, blockId: string | null, orderedIds: string[]): Promise<{ ok: boolean; error?: string }> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { ok: false, error: fg.error };
  const me = await requireMember();
  if (!uuid.safeParse(pairId).success) return { ok: false, error: "Invalid coaching pair." };
  if (blockId !== null && !uuid.safeParse(blockId).success) return { ok: false, error: "Invalid block." };
  const validIds = orderedIds.filter((id) => uuid.safeParse(id).success).slice(0, 200);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };
  const res = await reorderAssignments(me, pairId, blockId, validIds);
  if (res.ok) refresh();
  return res;
}

/** Write an assignment's hints (blank ones are left out), replacing the ones before. */
export async function saveHintsAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const hint = z.object({
    body: text.max(1000, "Keep each hint under 1000 characters."),
    afterMin: z.coerce.number().int().min(1, "A hint unlocks at least 1 minute after the one before.").max(1440, "A hint unlocks at most 1440 minutes (a day) after the one before."),
  });
  const rows = Array.from({ length: MAX_HINTS }, (_, i) => ({ body: cleanText(String(form.get(`body${i}`) ?? "")), afterMin: form.get(`after${i}`) }));
  const parsed = z.object({ assignment: uuid, hints: z.array(hint) }).safeParse({ assignment: form.get("assignment"), hints: rows.filter((h) => h.body) });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await saveHints(me, parsed.data.assignment, parsed.data.hints);
  refresh();
  return r;
}

/** The trainee starts a problem: its hints start unlocking. */
export async function startAssignmentAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("assignment"));
  if (!id.success) return;
  await startAssignment(me, id.data);
  refresh();
}

/** The trainee marks a plain link done or not done. */
export async function markLinkAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ assignment: uuid, done: z.enum(["1", "0"]) }).safeParse({ assignment: form.get("assignment"), done: form.get("done") });
  if (!parsed.success) return;
  await markLink(me, parsed.data.assignment, parsed.data.done === "1");
  refresh();
}

/** The trainee starts a study session on a problem or topic item (a running one stops). */
export async function startSessionAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ what: z.enum(["assignment", "topic"]), id: uuid }).safeParse({ what: form.get("what"), id: form.get("id") });
  if (!parsed.success) return;
  const r = await startSession(me, parsed.data.what, parsed.data.id);
  if (!("error" in r)) {
    trackServer(me.id, "coach_action", { action: "session_started", target: parsed.data.what }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  refresh();
}

/** The trainee stops their running study session. */
export async function stopSessionAction() {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  await stopSession(me);
  refresh();
}

/** The trainee answers "still there?" on the Arena (as with the DM's button). */
export async function stillHereAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("session"));
  if (!id.success) return;
  await answerStillHere(me, id.data);
  refresh();
}

/** The trainee opens an unlocked hint. */
export async function openHintAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("hint"));
  if (!id.success) return;
  const r = await openHint(me, id.data);
  if (!("error" in r)) {
    trackServer(me.id, "coach_action", { action: "hint_opened" }, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  refresh();
}

export async function addGoalAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({
      pair: uuid,
      kind: z.enum(GOAL_KINDS),
      title: text.max(200, "Keep it under 200 characters."),
      due: z.string().trim(),
      block,
    })
    .safeParse({
      pair: form.get("pair"),
      kind: form.get("kind"),
      title: form.get("title") ?? "",
      due: form.get("due") ?? form.get("dueDate") ?? "",
      block: form.get("block") ?? "",
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const dueStr = parsed.data.due;
  let dueAt: Date | null = null;
  if (dueStr) {
    dueAt = /^\d{4}-\d{2}-\d{2}$/.test(dueStr) ? new Date(`${dueStr}T23:59:59+03:00`) : ammanDateTime(dueStr);
    if (!dueAt || Number.isNaN(dueAt.getTime())) return { error: "Pick a valid due date." };
  }

  const targetRaw = String(form.get("target") ?? "");
  const r = await addGoal(me, parsed.data.pair, {
    kind: parsed.data.kind,
    title: parsed.data.title,
    target: targetRaw,
    tleFrom: String(form.get("tleFrom") ?? ""),
    tleTo: String(form.get("tleTo") ?? ""),
    minRating: String(form.get("minRating") ?? ""),
    maxRating: String(form.get("maxRating") ?? ""),
    tag: String(form.get("tag") ?? ""),
    soloOnly: form.get("soloOnly") === "on",
    hiitEditionId: String(form.get("hiitEditionId") ?? ""),
    hiitEditionSlug: String(form.get("hiitEditionSlug") ?? ""),
    hiitEditionName: String(form.get("hiitEditionName") ?? ""),
    hiitMetric: String(form.get("hiitMetric") ?? ""),
    contestMode: String(form.get("contestMode") ?? ""),
    streakMode: String(form.get("streakMode") ?? ""),
    windowDays: String(form.get("windowDays") ?? ""),
    gitgudMetric: String(form.get("gitgudMetric") ?? ""),
    trackId: String(form.get("trackId") ?? ""),
    trackName: String(form.get("trackName") ?? ""),
    trackMetric: String(form.get("trackMetric") ?? ""),
    dueAt,
    blockId: parsed.data.block,
  });
  if ("ok" in r && form.get("notifyTrainee") === "on") {
    const label = r.title || parsed.data.title || `New ${parsed.data.kind} goal`;
    notifyTraineeOfPair(parsed.data.pair, me, {
      title: `${me.cfHandle} set a new coaching goal`,
      body: label,
      tab: "targets",
      form,
    });
  }
  refresh();
  return r;
}

export async function tickGoalAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("goal"));
  if (!id.success) return;
  await tickGoal(me, id.data, form.get("done") === "1");
  refresh();
}

export async function deleteGoalAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("goal"));
  if (!id.success) return;
  const r = await deleteGoal(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved goal to Trash (kept for 30 days).", kind: "coach_goal", id: id.data });
  }
  refresh();
}

export async function addNoteAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({ pair: uuid, body: text.min(1, "Write something first.").max(2000, "Keep it under 2000 characters.") })
    .safeParse({ pair: form.get("pair"), body: form.get("body") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await addNote(me, parsed.data.pair, parsed.data.body);
  refresh();
  return r;
}

export async function deleteNoteAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("note"));
  if (!id.success) return;
  const r = await deleteNote(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved coach note to Trash (kept for 30 days).", kind: "coach_note", id: id.data });
  }
  refresh();
}

/** Write in your own notebook: a note (on a problem if one is named), or (with `note`) edit one; or the cheat sheet. */
export async function saveTraineeNoteAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({ note: uuid.optional(), kind: z.enum(["note", "cheatsheet"]), problem: z.string().trim().max(300), body: text.max(20000, "Keep it under 20000 characters.") })
    .safeParse({ note: form.get("note") ?? undefined, kind: form.get("kind"), problem: form.get("problem") ?? "", body: form.get("body") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { note, kind, problem, body } = parsed.data;
  if (kind !== "cheatsheet" && body.length > 2000) return { error: "Keep a note under 2000 characters." };
  const key = kind === "note" && problem ? parseProblem(problem)?.key : null;
  if (key === undefined) return { error: "That isn't a problem ID or link." };
  const r = await saveTraineeNote(me, { noteId: note, kind: kind === "cheatsheet" ? kind : key ? "problem" : "general", problemKey: key, body });
  refresh();
  return r;
}

export async function deleteTraineeNoteAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("note"));
  if (!id.success) return;
  const r = await deleteTraineeNote(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved notebook note to Trash (kept for 30 days).", kind: "trainee_note", id: id.data });
  }
  refresh();
}

/** The coach gives feedback the trainee reads: on a solved problem of the set (`assignment`), or on the pair. */
export async function addFeedbackAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({ pair: uuid, assignment: block, body: text.min(1, "Write something first.").max(2000, "Keep it under 2000 characters.") })
    .safeParse({ pair: form.get("pair"), assignment: form.get("assignment") ?? "", body: form.get("body") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await addFeedback(me, parsed.data.pair, { assignmentId: parsed.data.assignment, body: parsed.data.body });
  refresh();
  return r;
}

export async function deleteFeedbackAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("feedback"));
  if (!id.success) return;
  await deleteFeedback(me, id.data);
  refresh();
}

/** The coach saves a chart on the pair's DASHBOARD. */
export async function addChartAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({ pair: uuid, count: z.enum(CHART_COUNTS), by: z.enum(CHART_BYS), frame: z.enum(CHART_FRAMES) })
    .safeParse({ pair: form.get("pair"), count: form.get("count"), by: form.get("by"), frame: form.get("frame") });
  if (!parsed.success) return { error: "Pick from the menus." };
  const { pair, ...chart } = parsed.data;
  const r = await addChart(me, pair, chart);
  refresh();
  return r;
}

/** Move a chart up (`by` -1) or down (1). */
export async function moveChartAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ chart: uuid, by: z.enum(["-1", "1"]) }).safeParse({ chart: form.get("chart"), by: form.get("by") });
  if (!parsed.success) return;
  await moveChart(me, parsed.data.chart, parsed.data.by === "1" ? 1 : -1);
  refresh();
}

export async function deleteChartAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("chart"));
  if (!id.success) return;
  const r = await deleteChart(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved chart to Trash (kept for 30 days).", kind: "coach_chart", id: id.data });
  }
  refresh();
}

/** Add a training block, or (with `block`) rename and re-date one. */
export async function saveBlockAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a start and an end date.");
  const parsed = z
    .object({ pair: uuid, block: block.optional(), name: text.min(1, "Name the block.").max(80, "Keep the name under 80 characters."), starts: day, ends: day })
    .safeParse({ pair: form.get("pair"), block: form.get("block") ?? undefined, name: form.get("name") ?? "", starts: form.get("starts") ?? "", ends: form.get("ends") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { pair, name, starts, ends } = parsed.data;
  const isEdit = Boolean(parsed.data.block);
  const r = await saveBlock(me, pair, { blockId: parsed.data.block ?? undefined, name, startsOn: starts, endsOn: ends });
  if ("ok" in r) {
    trackServer(me.id, "coach_action", { action: isEdit ? "block_updated" : "block_created" }, { isTestAccount: Boolean(me.testExpiresAt) });
    if (form.get("notifyTrainee") === "on") {
      notifyTraineeOfPair(pair, me, {
        title: `${me.cfHandle} ${isEdit ? "updated" : "added"} a training block: ${name}`,
        body: `Dates: ${starts} → ${ends} (Amman). Open your coaching plan to view the block.`,
        tab: "plan",
        dedupeKey: `coach:block:${pair}:${name}:${starts}:${Math.floor(Date.now() / 300_000)}`,
        form,
      });
    }
  }
  refresh();
  return r;
}

/** Move a problem (`assignment`) or a goal (`goal`) into a block, or out of any. */
export async function moveToBlockAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ what: z.enum(["assignment", "goal"]), id: uuid, block }).safeParse({ what: form.get("what"), id: form.get("id"), block: form.get("block") ?? "" });
  if (!parsed.success) return;
  await moveToBlock(me, parsed.data.what, parsed.data.id, parsed.data.block);
  refresh();
}

/** Add an item to the learning plan, or (with `topic`) edit one. */
export async function saveTopicAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z
    .object({
      pair: uuid,
      topic: uuid.optional(),
      title: text.min(1, "Name the topic.").max(200, "Keep the title under 200 characters."),
      link: z.string().trim().max(500, "That link is too long."),
      note: text.max(1000, "Keep the note under 1000 characters."),
      block,
    })
    .safeParse({ pair: form.get("pair"), topic: form.get("topic") ?? undefined, title: form.get("title") ?? "", link: form.get("link") ?? "", note: form.get("note") ?? "", block: form.get("block") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const isEdit = Boolean(parsed.data.topic);
  const r = await saveTopic(me, parsed.data.pair, { ...parsed.data, topicId: parsed.data.topic, blockId: parsed.data.block });
  if ("ok" in r) {
    trackServer(me.id, "coach_action", { action: isEdit ? "topic_updated" : "topic_created" }, { isTestAccount: Boolean(me.testExpiresAt) });
    if (form.get("notifyTrainee") === "on") {
      notifyTraineeOfPair(parsed.data.pair, me, {
        title: `${me.cfHandle} ${isEdit ? "updated" : "added"} a learning topic: ${parsed.data.title}`,
        body: parsed.data.note || "Open your coaching Plan tab to view it.",
        tab: "plan",
        form,
      });
    }
  }
  refresh();
  return r;
}

export async function deleteTopicAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const id = uuid.safeParse(form.get("topic"));
  if (!id.success) return;
  const r = await deleteTopic(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved topic to Trash (kept for 30 days).", kind: "coach_topic", id: id.data });
  }
  refresh();
}

/** Move a plan item up (`by` -1) or down (1). */
export async function moveTopicAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ topic: uuid, by: z.enum(["-1", "1"]) }).safeParse({ topic: form.get("topic"), by: form.get("by") });
  if (!parsed.success) return;
  await moveTopic(me, parsed.data.topic, parsed.data.by === "1" ? 1 : -1);
  refresh();
}

/** Save the full order of items in a pair's learning plan. */
export async function reorderTopicsAction(pairId: string, orderedIds: string[]): Promise<{ ok: boolean; error?: string }> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { ok: false, error: fg.error };
  const me = await requireMember();
  if (!uuid.safeParse(pairId).success) return { ok: false, error: "Invalid coaching pair." };
  const validIds = orderedIds.filter((id) => uuid.safeParse(id).success).slice(0, 200);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };
  const res = await reorderTopics(me, pairId, validIds);
  if (res.ok) refresh();
  return res;
}

/** The trainee or their coach sets a plan item's status. */
export async function topicStatusAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireMember();
  const parsed = z.object({ topic: uuid, status: z.enum(TOPIC_STATUSES) }).safeParse({ topic: form.get("topic"), status: form.get("status") });
  if (!parsed.success) return;
  await setTopicStatus(me, parsed.data.topic, parsed.data.status);
  refresh();
}

// ---------------------------------------------------------------------------
// Managers (the head of training, admins)
// ---------------------------------------------------------------------------

async function requireManager() {
  const me = await requireUser();
  return (await isManager(me)) ? me : null;
}

export async function approveCoachAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  if (!me || !id.success) return;
  await approveCoach(me, id.data);
  await logAdmin(me, "coaching.approve", id.data);
  after(async () => {
    await notifyUser(id.data, {
      category: "coach_ops",
      title: "You've been approved as a coach!",
      body: "You can now browse the trainee pool and send coaching offers on PXL Arena.",
      url: "/coach?tab=coach",
      actorId: me.id,
      skipRateLimit: true,
      dedupeKey: `coach:approved:${id.data}:${new Date().toISOString().slice(0, 10)}`,
    });
  });
  refresh();
}

/** Decline a volunteer or remove a coach (the same thing: they stop coaching). */
export async function removeCoachAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  if (!me || !id.success) return;
  await stopCoaching(id.data, me.id);
  await logAdmin(me, "coaching.remove", id.data);
  refresh();
}

export async function setCapacityAction(form: FormData) {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return;
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  if (!me || !id.success) return;
  const [config, existing] = await Promise.all([getCoachCapacityConfig(), coachRow(id.data)]);
  const maxAllowed = Math.max(config.maxManagerCapacity, existing && !existing.leftAt ? existing.capacity : 0);
  const cap = z.coerce.number().int().min(HARD_MIN_CAPACITY).max(maxAllowed).safeParse(form.get("capacity"));
  if (!cap.success) return;
  await setCapacity(id.data, cap.data);
  await logAdmin(me, "coaching.capacity", id.data, String(cap.data));
  refresh();
}

export async function saveCapacityConfigAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireManager();
  if (!me) return { error: "Only coaching managers can update capacity limits." };
  const capField = z.coerce
    .number()
    .int("Use whole numbers.")
    .min(HARD_MIN_CAPACITY, `Minimum is ${HARD_MIN_CAPACITY}.`)
    .max(HARD_MAX_CAPACITY, `Maximum is ${HARD_MAX_CAPACITY}.`);
  const parsed = z
    .object({
      defaultCapacity: capField,
      maxSelfCapacity: capField,
      maxManagerCapacity: capField,
    })
    .safeParse({
      defaultCapacity: form.get("defaultCapacity"),
      maxSelfCapacity: form.get("maxSelfCapacity"),
      maxManagerCapacity: form.get("maxManagerCapacity"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the capacity limits." };
  const { defaultCapacity, maxSelfCapacity, maxManagerCapacity } = parsed.data;
  if (defaultCapacity > maxSelfCapacity) {
    return { error: "Default capacity cannot exceed the coach self-serve maximum." };
  }
  if (maxSelfCapacity > maxManagerCapacity) {
    return { error: "Coach self-serve maximum cannot exceed the manager maximum." };
  }
  const saved = await saveCoachCapacityConfig({ defaultCapacity, maxSelfCapacity, maxManagerCapacity });
  await logAdmin(
    me,
    "coaching.capacity_config",
    null,
    `default ${saved.defaultCapacity} · self max ${saved.maxSelfCapacity} · manager max ${saved.maxManagerCapacity}`,
  );
  refresh();
  return { ok: "Capacity limits saved." };
}

export async function pairDirectlyAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireManager();
  if (!me) return { error: "Only the head of training can pair members." };
  const handle = z.string().trim().min(1, "Enter both handles.").max(64);
  const parsed = z.object({ coach: handle, trainee: handle }).safeParse({ coach: form.get("coach") ?? "", trainee: form.get("trainee") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await pairDirectly(me, parsed.data.coach, parsed.data.trainee);
  if ("ok" in r) await logAdmin(me, "coaching.pair", parsed.data.trainee, `coach ${parsed.data.coach}`);
  refresh();
  return r;
}

/** Save both Bare Minimum and Stretch contest rules together in one unified submit. */
export async function saveContestRulesAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const offsetField = z.coerce.number().int().min(-500, "At most 500 below the peak.").max(500, "At most 500 above the peak.");
  const daysField = z.coerce.number().int().min(1, "At least 1 day.").max(30, "At most 30 days.");
  const parsed = z
    .object({
      pair: uuid,
      mode: z.enum(["rating", "letter"]).default("letter"),
      days: daysField,
      minOn: z.boolean(),
      minOffset: offsetField,
      stretchOn: z.boolean(),
      stretchOffset: offsetField,
      stretchCount: z.coerce.number().int().min(1, "At least 1 problem.").max(10, "At most 10 problems."),
    })
    .safeParse({
      pair: form.get("pair"),
      mode: form.get("mode") || "letter",
      days: form.get("days") ?? 7,
      minOn: form.get("min_on") === "on",
      minOffset: form.get("min_offset") ?? 0,
      stretchOn: form.get("stretch_on") === "on",
      stretchOffset: form.get("stretch_offset") ?? 100,
      stretchCount: form.get("stretch_count") ?? 1,
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { pair, mode, days, minOn, minOffset, stretchOn, stretchOffset, stretchCount } = parsed.data;

  const minTargets =
    mode === "letter"
      ? normalizeLetterTargets(Object.fromEntries(CONTEST_TYPES.map(({ id }) => [id, form.get(`min_target_${id}`)])))
      : null;
  const stretchTargets =
    mode === "letter"
      ? normalizeLetterTargets(Object.fromEntries(CONTEST_TYPES.map(({ id }) => [id, form.get(`stretch_target_${id}`)])))
      : null;

  const why = contestRulesProblem({
    mode,
    minOn,
    minOffset,
    minTargets,
    stretchOn,
    stretchOffset,
    stretchTargets,
  });
  if (why) return { error: why };

  const r = await saveContestRules(me, pair, [
    { rule: "minimum", input: { on: minOn, count: 1, offset: minOffset, days, targets: minTargets } },
    { rule: "stretch", input: { on: stretchOn, count: stretchCount, offset: stretchOffset, days, targets: stretchTargets } },
  ]);
  if ("error" in r) return r;

  trackServer(
    me.id,
    "coach_action",
    { action: "contest_rules_saved", mode, min_on: minOn, stretch_on: stretchOn },
    { isTestAccount: Boolean(me.testExpiresAt) },
  );
  refresh();
  return r;
}

/** Load a single started block's during-vs-before progress report on demand. */
export async function loadBlockReportAction(pairId: string, blockId: string) {
  const me = await requireUser();
  const parsed = z.object({ pairId: uuid, blockId: uuid }).safeParse({ pairId, blockId });
  if (!parsed.success) return { error: "Invalid block." } as const;
  return getBlockReport(me, parsed.data.pairId, parsed.data.blockId, new Date(await serverNow()));
}

/** Result-returning wrappers for unified @pxl/ui confirmation dialogs and inline controls. */
export async function deleteBlockResultAction(blockId: string): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const id = uuid.safeParse(blockId);
  if (!id.success) return { error: "Invalid block." };
  const r = await deleteBlock(me, id.data);
  if ("ok" in r) {
    trackServer(me.id, "coach_action", { action: "block_deleted" }, { isTestAccount: Boolean(me.testExpiresAt) });
    refresh();
  }
  return r;
}

export async function deleteTopicResultAction(topicId: string): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const id = uuid.safeParse(topicId);
  if (!id.success) return { error: "Invalid topic." };
  const r = await deleteTopic(me, id.data);
  if ("ok" in r) {
    await setArenaUndoToast({ message: "Moved topic to Trash (kept for 30 days).", kind: "coach_topic", id: id.data });
    refresh();
  }
  return r;
}

export async function unassignResultAction(assignmentId: string): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const id = uuid.safeParse(assignmentId);
  if (!id.success) return { error: "Invalid problem." };
  const r = await unassign(me, id.data);
  if ("ok" in r) refresh();
  return r;
}

export async function topicStatusResultAction(topicId: string, status: string): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z.object({ topic: uuid, status: z.enum(TOPIC_STATUSES) }).safeParse({ topic: topicId, status });
  if (!parsed.success) return { error: "Invalid topic status." };
  const r = await setTopicStatus(me, parsed.data.topic, parsed.data.status);
  if ("ok" in r) refresh();
  return r;
}

export async function moveTopicResultAction(topicId: string, by: "-1" | "1"): Promise<CoachState> {
  const fg = await guardFeatureWrite("coaching");
  if (!fg.ok) return { error: fg.error };
  const me = await requireMember();
  const parsed = z.object({ topic: uuid, by: z.enum(["-1", "1"]) }).safeParse({ topic: topicId, by });
  if (!parsed.success) return { error: "Invalid move." };
  const r = await moveTopic(me, parsed.data.topic, parsed.data.by === "1" ? 1 : -1);
  if ("ok" in r) refresh();
  return r;
}
