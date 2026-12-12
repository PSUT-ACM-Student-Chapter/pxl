"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, ideContestSessions } from "@/db";
import { logAdmin } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import {
  archiveContestSession,
  canAccessContestSession,
  canManageGlobalIdeContest,
  canManageIdeContest,
  createContestSession,
  endContestSession,
  extendContestSession,
  reviewParticipant,
} from "@/lib/ide-contest";

export type ContestActionState = { error?: string; ok?: string } | undefined;

const uuidSchema = z.string().uuid();

async function requireContestManager() {
  const user = await requireUser();
  if (!(await canManageIdeContest(user))) redirect("/");
  return user;
}

async function requireSessionAccess(sessionIdRaw: unknown) {
  const me = await requireContestManager();
  const parsed = uuidSchema.safeParse(String(sessionIdRaw ?? "").trim());
  if (!parsed.success) return null;
  const [session] = await db
    .select({
      id: ideContestSessions.id,
      title: ideContestSessions.title,
      createdById: ideContestSessions.createdById,
      scope: ideContestSessions.scope,
      targetTrackSlug: ideContestSessions.targetTrackSlug,
    })
    .from(ideContestSessions)
    .where(eq(ideContestSessions.id, parsed.data));
  if (!session) return null;
  if (!(await canAccessContestSession(me, session))) redirect("/contest-mode");
  return { me, session };
}

export async function startContestSessionAction(_prev: ContestActionState, formData: FormData): Promise<ContestActionState> {
  const me = await requireContestManager();
  const title = String(formData.get("title") ?? "").trim();
  const scopeRaw = String(formData.get("scope") ?? "users");
  const scope = (["global", "users", "track", "minidiv"].includes(scopeRaw) ? scopeRaw : "users") as
    | "global"
    | "users"
    | "track"
    | "minidiv";
  const durationMinutes = Number(formData.get("durationMinutes") ?? 120);
  const retentionDays = Number(formData.get("retentionDays") ?? 14);
  const strictMode = formData.get("strictMode") === "on";
  const restrictions = {
    disableShare: formData.get("disableShare") === "on",
    disableUpload: formData.get("disableUpload") === "on",
    disableDownload: formData.get("disableDownload") === "on",
    disableTemplates: formData.get("disableTemplates") === "on",
    disableExternalPaste: formData.get("disableExternalPaste") === "on",
    disablePresent: formData.get("disablePresent") === "on",
  };
  const targetTrackSlug = String(formData.get("targetTrackSlug") ?? "").trim() || null;
  const targetMinidivRaw = String(formData.get("targetMinidivId") ?? "").trim();
  const targetMinidivId = targetMinidivRaw && uuidSchema.safeParse(targetMinidivRaw).success ? targetMinidivRaw : null;
  const targetUserIds = formData
    .getAll("targetUserIds")
    .map((v) => String(v).trim())
    .filter((v) => uuidSchema.safeParse(v).success);

  if (!title) return { error: "Give this Contest Mode session a title." };
  if (scope === "global" && !(await canManageGlobalIdeContest(me))) {
    return { error: "Only admins, committee members, and heads of training can start a Global Contest Mode." };
  }
  if (scope === "users" && targetUserIds.length === 0) {
    return { error: "Pick at least one student, or switch scope to Track, Mini Div, or Global." };
  }
  if (scope === "track" && !targetTrackSlug) return { error: "Pick a training track." };
  if (scope === "minidiv" && !targetMinidivId) return { error: "Pick a valid Mini Div." };

  let created: Awaited<ReturnType<typeof createContestSession>>;
  try {
    created = await createContestSession({
      title,
      createdById: me.id,
      scope,
      targetUserIds,
      targetTrackSlug,
      targetMinidivId,
      strictMode,
      restrictions,
      durationMinutes: Number.isFinite(durationMinutes) ? durationMinutes : 120,
      retentionDays: Number.isFinite(retentionDays) ? retentionDays : 14,
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not start Contest Mode session." };
  }

  await logAdmin(me, "ide-contest-start", created.title, `scope=${scope}, code=${created.joinCode}`);
  revalidatePath("/contest-mode");
  redirect(`/contest-mode/${created.id}`);
}

export async function endContestSessionAction(formData: FormData) {
  const ctx = await requireSessionAccess(formData.get("sessionId"));
  if (!ctx) return;
  const ended = await endContestSession(ctx.session.id);
  if (ended) await logAdmin(ctx.me, "ide-contest-end", ended.title, ended.id);
  revalidatePath("/contest-mode");
  revalidatePath(`/contest-mode/${ctx.session.id}`);
}

export async function extendContestSessionAction(formData: FormData) {
  const ctx = await requireSessionAccess(formData.get("sessionId"));
  if (!ctx) return;
  const minutes = Number(formData.get("minutes") ?? 30);
  const updated = await extendContestSession(ctx.session.id, Number.isFinite(minutes) ? minutes : 30);
  if (updated) await logAdmin(ctx.me, "ide-contest-extend", updated.title, `+${minutes}m`);
  revalidatePath("/contest-mode");
  revalidatePath(`/contest-mode/${ctx.session.id}`);
}

export async function archiveContestSessionAction(formData: FormData) {
  const ctx = await requireSessionAccess(formData.get("sessionId"));
  if (!ctx) return;
  const archived = await archiveContestSession(ctx.session.id);
  if (archived) await logAdmin(ctx.me, "ide-contest-archive", ctx.session.title, ctx.session.id);
  revalidatePath("/contest-mode");
  revalidatePath(`/contest-mode/${ctx.session.id}`);
}

export async function reviewParticipantAction(formData: FormData) {
  const ctx = await requireSessionAccess(formData.get("sessionId"));
  if (!ctx) return;
  const userIdParsed = uuidSchema.safeParse(String(formData.get("userId") ?? "").trim());
  if (!userIdParsed.success) return;
  const statusRaw = String(formData.get("reviewStatus") ?? "pending");
  const reviewStatus = (["pending", "cleared", "confirmed"].includes(statusRaw) ? statusRaw : "pending") as
    | "pending"
    | "cleared"
    | "confirmed";
  const reviewNote = String(formData.get("reviewNote") ?? "").trim() || null;

  await reviewParticipant({
    sessionId: ctx.session.id,
    userId: userIdParsed.data,
    reviewerId: ctx.me.id,
    reviewStatus,
    reviewNote,
  });
  revalidatePath(`/contest-mode/${ctx.session.id}`);
}
