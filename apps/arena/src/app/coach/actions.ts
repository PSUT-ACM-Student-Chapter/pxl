"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logAdmin } from "@/lib/admin";
import { requireMember, requireUser } from "@/lib/auth";
import { approveCoach, isManager, joinPool, leavePool, MAX_MANAGER_CAPACITY, setCapacity, star, stopCoaching, unstar, volunteer } from "@/lib/coaching";

// Coaching's actions. Each checks who's asking again (server actions are
// public endpoints, so a hidden button is not enough). Manager actions are
// logged.

export type CoachState = { error?: string; ok?: string } | undefined;

const uuid = z.string().uuid();

const refresh = () => {
  revalidatePath("/coach");
  revalidatePath("/coach/manage");
};

export async function volunteerAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const parsed = z
    .object({
      capacity: z.coerce.number().int().min(1, "Pick at least 1.").max(MAX_MANAGER_CAPACITY),
      bio: z.string().trim().max(500, "Keep it under 500 characters."),
    })
    .safeParse({ capacity: form.get("capacity"), bio: form.get("bio") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const r = await volunteer(me, parsed.data);
  refresh();
  return r;
}

export async function stopCoachingAction() {
  const me = await requireMember();
  await stopCoaching(me.id);
  refresh();
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export async function joinPoolAction(_prev: CoachState, form: FormData): Promise<CoachState> {
  const me = await requireMember();
  const note = z.string().trim().max(300, "Keep it under 300 characters.").safeParse(form.get("note") ?? "");
  if (!note.success) return { error: note.error.issues[0]?.message ?? "Check the form." };
  const r = await joinPool(me, note.data);
  refresh();
  return r;
}

export async function leavePoolAction() {
  const me = await requireMember();
  await leavePool(me.id);
  refresh();
}

/** Star or unstar a coach (`on` = "1" stars). */
export async function starAction(form: FormData) {
  const me = await requireMember();
  const id = uuid.safeParse(form.get("coach"));
  if (!id.success) return;
  if (form.get("on") === "1") await star(me.id, id.data);
  else await unstar(me.id, id.data);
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
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  if (!me || !id.success) return;
  await approveCoach(me, id.data);
  await logAdmin(me, "coaching.approve", id.data);
  refresh();
}

/** Decline a volunteer or remove a coach (the same thing: they stop coaching). */
export async function removeCoachAction(form: FormData) {
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  if (!me || !id.success) return;
  await stopCoaching(id.data);
  await logAdmin(me, "coaching.remove", id.data);
  refresh();
}

export async function setCapacityAction(form: FormData) {
  const me = await requireManager();
  const id = uuid.safeParse(form.get("user"));
  const cap = z.coerce.number().int().min(1).max(MAX_MANAGER_CAPACITY).safeParse(form.get("capacity"));
  if (!me || !id.success || !cap.success) return;
  await setCapacity(id.data, cap.data);
  await logAdmin(me, "coaching.capacity", id.data, String(cap.data));
  refresh();
}
