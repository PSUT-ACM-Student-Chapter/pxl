"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import {
  addTeamCoachAssignment,
  addTeamCoachGoal,
  addTeamCoachNote,
  assignCoachToTeam,
  deleteTeamCoachGoal,
  deleteTeamCoachNote,
  removeTeamCoachAssignment,
  toggleTeamAssignmentDone,
  toggleTeamCoachGoal,
  unassignCoachFromTeam,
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
  const res = await assignCoachToTeam(user, teamId, coachId);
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
    title: String(formData.get("title") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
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
  const done = String(formData.get("done") ?? "") === "true";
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
