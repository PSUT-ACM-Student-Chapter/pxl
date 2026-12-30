"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import {
  archiveTeamIdeRoom,
  bulkSetTeamsArchived,
  bulkSetTeamsContestLabel,
  cancelTeamInvite,
  createTeam,
  createTeamIdeRoom,
  inviteMemberToTeam,
  joinTeamByCode,
  leaveTeam,
  removeExternalTeamMember,
  removeTeamMember,
  respondToTeamInvite,
  setTeamArchived,
  setTeamContestLabel,
  setTeamJoinCode,
  transferCaptaincy,
  updateTeam,
} from "@/lib/teams";

export type ActionState = { error?: string; ok?: string } | undefined;

function revalidateTeamPaths(slug?: string) {
  revalidatePath("/teams");
  revalidatePath("/teams/manage");
  if (slug) revalidatePath(`/teams/${slug}`);
}

export async function createTeamAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();

  const res = await createTeam(user, {
    name: String(formData.get("name") ?? ""),
    contestLabel: String(formData.get("contestLabel") ?? ""),
    bio: String(formData.get("bio") ?? ""),
    maxSize: String(formData.get("maxSize") ?? "3"),
    visibility: String(formData.get("visibility") ?? "public"),
  });
  if ("error" in res) return { error: res.error };

  trackServer(user.id, "team_action", { action: "created" }, { isTestAccount: Boolean(user.testExpiresAt) });
  revalidateTeamPaths(res.slug);
  redirect(`/teams/${res.slug}`);
}

export async function joinByCodeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();

  const res = await joinTeamByCode(user, String(formData.get("code") ?? ""));
  if ("error" in res) return { error: res.error };

  trackServer(user.id, "team_action", { action: "joined" }, { isTestAccount: Boolean(user.testExpiresAt) });
  revalidateTeamPaths(res.slug);
  redirect(`/teams/${res.slug}`);
}

export async function respondInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const inviteId = String(formData.get("inviteId") ?? "");
  const accept = String(formData.get("decision") ?? "") === "accept";
  const res = await respondToTeamInvite(user, inviteId, accept);
  if ("error" in res) return { error: res.error };
  if (accept) {
    trackServer(user.id, "team_action", { action: "joined" }, { isTestAccount: Boolean(user.testExpiresAt) });
  }
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function updateTeamAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();

  const teamId = String(formData.get("teamId") ?? "");
  const res = await updateTeam(user, teamId, {
    name: String(formData.get("name") ?? ""),
    contestLabel: String(formData.get("contestLabel") ?? ""),
    bio: String(formData.get("bio") ?? ""),
    maxSize: String(formData.get("maxSize") ?? "3"),
    visibility: String(formData.get("visibility") ?? "public"),
  });
  if ("error" in res) return { error: res.error };

  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function inviteMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();

  const teamId = String(formData.get("teamId") ?? "");
  const identifier = String(formData.get("identifier") ?? "");
  const res = await inviteMemberToTeam(user, teamId, identifier);
  if ("error" in res) return { error: res.error };

  trackServer(user.id, "team_action", { action: "invited" }, { isTestAccount: Boolean(user.testExpiresAt) });
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function cancelInviteAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const inviteId = String(formData.get("inviteId") ?? "");
  const res = await cancelTeamInvite(user, teamId, inviteId);
  revalidateTeamPaths("slug" in res ? res.slug : undefined);
}

export async function setJoinCodeAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const mode = String(formData.get("mode") ?? "rotate") === "disable" ? "disable" : "rotate";
  const res = await setTeamJoinCode(user, teamId, mode);
  revalidateTeamPaths("slug" in res ? res.slug : undefined);
}

export async function setTeamArchivedAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const archived = String(formData.get("archived") ?? "") === "true";
  const res = await setTeamArchived(user, teamId, archived);
  revalidateTeamPaths("slug" in res ? res.slug : undefined);
}

export async function removeMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const targetUserId = String(formData.get("targetUserId") ?? "");
  const res = await removeTeamMember(user, teamId, targetUserId);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function removeExternalMemberAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const externalMemberId = String(formData.get("externalMemberId") ?? "");
  const res = await removeExternalTeamMember(user, teamId, externalMemberId);
  revalidateTeamPaths("slug" in res ? res.slug : undefined);
}

export async function transferCaptaincyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const targetUserId = String(formData.get("targetUserId") ?? "");
  const res = await transferCaptaincy(user, teamId, targetUserId);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function leaveTeamAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const res = await leaveTeam(user, teamId);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  redirect("/teams");
}

export async function createIdeRoomAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const title = String(formData.get("title") ?? "");
  const res = await createTeamIdeRoom(user, teamId, title);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function archiveIdeRoomAction(formData: FormData): Promise<void> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return;
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const ideRoomId = String(formData.get("ideRoomId") ?? "");
  const res = await archiveTeamIdeRoom(user, teamId, ideRoomId);
  revalidateTeamPaths("slug" in res ? res.slug : undefined);
}

export async function managerSetContestLabelAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const contestLabel = String(formData.get("contestLabel") ?? "");
  const res = await setTeamContestLabel(user, teamId, contestLabel);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function managerSetTeamArchivedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamId = String(formData.get("teamId") ?? "");
  const archived = String(formData.get("archived") ?? "") === "true";
  const res = await setTeamArchived(user, teamId, archived);
  if ("error" in res) return { error: res.error };
  revalidateTeamPaths(res.slug);
  return { ok: res.ok };
}

export async function managerBulkArchiveAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamIds = formData.getAll("teamId").map(String);
  const archived = String(formData.get("archived") ?? "") === "true";
  const res = await bulkSetTeamsArchived(user, teamIds, archived);
  if ("error" in res) return { error: res.error };
  revalidatePath("/teams");
  revalidatePath("/teams/manage");
  revalidatePath("/teams/[slug]", "page");
  return { ok: res.ok };
}

export async function managerBulkContestLabelAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const gate = await guardFeatureWrite("teams");
  if (!gate.ok) return { error: gate.error };
  const user = await requireUser();
  const teamIds = formData.getAll("teamId").map(String);
  const contestLabel = String(formData.get("contestLabel") ?? "");
  const res = await bulkSetTeamsContestLabel(user, teamIds, contestLabel);
  if ("error" in res) return { error: res.error };
  revalidatePath("/teams");
  revalidatePath("/teams/manage");
  revalidatePath("/teams/[slug]", "page");
  return { ok: res.ok };
}

