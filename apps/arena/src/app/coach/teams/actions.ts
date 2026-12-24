"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import {
  acceptTeamOffer,
  addTeamAssignmentList,
  addTeamCoachAssignment,
  addTeamCoachGoal,
  addTeamCoachNote,
  assignCoachToTeam,
  declineTeamOffer,
  deleteTeamCoachGoal,
  deleteTeamCoachNote,
  joinTeamPool,
  leaveTeamPool,
  removeTeamCoachAssignment,
  sendTeamOffer,
  starTeamCoach,
  toggleTeamAssignmentDone,
  toggleTeamCoachGoal,
  unassignCoachFromTeam,
  unstarTeamCoach,
  withdrawTeamOffer,
} from "@/lib/team-coaching";
import { createTeamIdeRoom } from "@/lib/teams";

export type TeamCoachingActionState = { error?: string; ok?: string } | undefined;

function revalidateTeamCoaching(slug?: string) {
  revalidatePath("/coach");
  revalidatePath("/coach/manage");
  revalidatePath("/teams");
  if (slug) {
    revalidatePath(`/coach/teams/${slug}`);
    revalidatePath(`/teams/${slug}`);
  }
}

export async function assignTeamCoachAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const coachId = String(formData.get("coachId") ?? "");
  const linkMembersOneOnOne = formData.get("linkMembersOneOnOne") === "on";
  const res = await assignCoachToTeam(user, teamId, coachId, { linkMembersOneOnOne });
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function unassignTeamCoachAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const coachId = String(formData.get("coachId") ?? "");
  const res = await unassignCoachFromTeam(user, teamId, coachId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function addTeamAssignmentAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const res = await addTeamCoachAssignment(user, teamId, {
    kind: String(formData.get("kind") ?? "problem"),
    title: String(formData.get("title") ?? ""),
    problemOrUrl: String(formData.get("problemOrUrl") ?? ""),
    note: String(formData.get("note") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
  });
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function addTeamAssignmentListAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const list = String(formData.get("list") ?? "");
  const res = await addTeamAssignmentList(user, teamId, list);
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function toggleTeamAssignmentAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const done = String(formData.get("done") ?? "") === "true";
  const res = await toggleTeamAssignmentDone(user, teamId, assignmentId, done);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function removeTeamAssignmentAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const res = await removeTeamCoachAssignment(user, teamId, assignmentId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function addTeamGoalAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const res = await addTeamCoachGoal(user, teamId, {
    kind: String(formData.get("kind") ?? "custom"),
    title: String(formData.get("title") ?? ""),
    target: String(formData.get("target") ?? ""),
    tleFrom: String(formData.get("tleFrom") ?? ""),
    tleTo: String(formData.get("tleTo") ?? ""),
    minRating: String(formData.get("minRating") ?? ""),
    maxRating: String(formData.get("maxRating") ?? ""),
    tag: String(formData.get("tag") ?? ""),
    soloOnly: formData.get("soloOnly") === "on",
    hiitEditionId: String(formData.get("hiitEditionId") ?? ""),
    hiitEditionSlug: String(formData.get("hiitEditionSlug") ?? ""),
    hiitEditionName: String(formData.get("hiitEditionName") ?? ""),
    hiitMetric: String(formData.get("hiitMetric") ?? ""),
    contestMode: String(formData.get("contestMode") ?? ""),
    streakMode: String(formData.get("streakMode") ?? ""),
    windowDays: String(formData.get("windowDays") ?? ""),
    gitgudMetric: String(formData.get("gitgudMetric") ?? ""),
    trackId: String(formData.get("trackId") ?? ""),
    trackName: String(formData.get("trackName") ?? ""),
    trackMetric: String(formData.get("trackMetric") ?? ""),
    teamRule: String(formData.get("teamRule") ?? "team_total"),
    dueDate: String(formData.get("dueDate") ?? formData.get("due") ?? ""),
  });
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function toggleTeamGoalAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const goalId = String(formData.get("goalId") ?? "");
  const done = String(formData.get("done") ?? "") === "true" || String(formData.get("done") ?? "") === "1";
  const res = await toggleTeamCoachGoal(user, teamId, goalId, done);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function deleteTeamGoalAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const goalId = String(formData.get("goalId") ?? "");
  const res = await deleteTeamCoachGoal(user, teamId, goalId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function addTeamNoteAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const res = await addTeamCoachNote(user, teamId, {
    body: String(formData.get("body") ?? ""),
    visibility: String(formData.get("visibility") ?? "shared"),
  });
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function deleteTeamNoteAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const noteId = String(formData.get("noteId") ?? "");
  const res = await deleteTeamCoachNote(user, teamId, noteId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function createTeamCoachingIdeRoomAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const [coachGate, teamsGate] = await Promise.all([
    guardFeatureWrite("coaching"),
    guardFeatureWrite("teams"),
  ]);
  if (!coachGate.ok) return { error: coachGate.error };
  if (!teamsGate.ok) return { error: teamsGate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const title = String(formData.get("title") ?? "");
  const res = await createTeamIdeRoom(user, teamId, title);
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

// ---------------------------------------------------------------------------
// Team Coaching Pool Actions (#509)
// ---------------------------------------------------------------------------

export async function joinTeamPoolAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const note = String(formData.get("note") ?? "");
  const res = await joinTeamPool(user, teamId, note);
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function leaveTeamPoolAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const res = await leaveTeamPool(user, teamId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function starTeamCoachAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const coachId = String(formData.get("coachId") ?? "");
  const on = String(formData.get("on") ?? "") === "1";
  const res = on ? await starTeamCoach(user, teamId, coachId) : await unstarTeamCoach(user, teamId, coachId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}

export async function sendTeamOfferAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const message = String(formData.get("message") ?? "");
  const res = await sendTeamOffer(user, teamId, message);
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function withdrawTeamOfferAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const offerId = String(formData.get("offerId") ?? "");
  await withdrawTeamOffer(user.id, offerId);
  revalidateTeamCoaching();
}

export async function acceptTeamOfferAction(
  _prev: TeamCoachingActionState,
  formData: FormData,
): Promise<TeamCoachingActionState> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const offerId = String(formData.get("offerId") ?? "");
  const linkMembersOneOnOne = formData.get("linkMembersOneOnOne") === "on";
  const res = await acceptTeamOffer(user, offerId, { linkMembersOneOnOne });
  if ("error" in res) return { error: res.error };
  revalidateTeamCoaching(res.slug);
  return { ok: res.ok };
}

export async function declineTeamOfferAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("coaching");
  if (!gate.ok) return;
  const user = await requireUser();
  const offerId = String(formData.get("offerId") ?? "");
  const res = await declineTeamOffer(user, offerId);
  revalidateTeamCoaching("slug" in res ? res.slug : undefined);
}
