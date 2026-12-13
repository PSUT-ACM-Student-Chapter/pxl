"use server";

import { and, count, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminRoles, admins, db, lectures, reviews, trainers } from "@/db";
import { asActor, audit, auditMany } from "@/lib/audit";
import { adminCount, checkBootstrapPassword, currentAdmin, endAdminSession, isTestAccount, requireAdmin, startAdminSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { bustTag } from "@/lib/cache";
import { hmac, randomId } from "@/lib/crypto";
import { hashPassword, NewPassword, verifyLogin } from "@/lib/password";
import { requireCapability } from "@/lib/policy";
import { hit, isLimited } from "@/lib/rate-limit";
import { renameSemester, startSemester } from "@/lib/semesters";
import { recordTestReaction, type ReviewsReactionKind } from "@/lib/test-accounts";
import { setUndoToast } from "@/lib/undo-toast";

// Invite links (new accounts and password resets) work once, for this long.
const INVITE_DAYS = 7;
const inviteExpiry = () => new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);

const Email = z.email("Enter a valid email.");

/** "  sami   almajali " → "sami almajali" */
const cleanName = (raw: FormDataEntryValue | null) => String(raw ?? "").trim().replace(/\s+/g, " ");
const cleanEmail = (raw: FormDataEntryValue | null) => String(raw ?? "").trim().toLowerCase();

async function interceptTestAdmin(
  me: { id: string; testExpiresAt?: Date | null; testGroupId?: string | null },
  kind: ReviewsReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
) {
  if (!isTestAccount(me)) return false;
  await recordTestReaction(me.testGroupId ?? me.id, kind, action, summary, payload);
  revalidatePath("/admin", "layout");
  return true;
}

// ---------------------------------------------------------------------------
// Login, first-time setup, admin accounts
// ---------------------------------------------------------------------------

export type LoginState = { error?: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (await isLimited("login")) return { error: "Too many failed attempts. Try again in 15 minutes." };
  const email = cleanEmail(formData.get("email"));
  const password = String(formData.get("password") ?? "");
  const [admin] = await db.select().from(admins).where(eq(admins.email, email));
  const ok = await verifyLogin(password, admin?.passwordHash);
  if (!admin || !ok || !admin.active) {
    await hit("login");
    return { error: "Wrong email or password." };
  }
  await startAdminSession(admin);
  await audit(asActor("admin", admin), "admin.login");
  redirect("/admin");
}

/**
 * First-time setup: while no admin account exists, the shared ADMIN_PASSWORD
 * creates the first one. After that it no longer works.
 */
export async function setupFirstAdmin(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (await isLimited("login")) return { error: "Too many failed attempts. Try again in 15 minutes." };
  if ((await adminCount()) > 0) return { error: "Setup is already done. Log in with your email." };
  if (!(await checkBootstrapPassword(String(formData.get("setupPassword") ?? "")))) {
    await hit("login");
    return { error: "Wrong setup password." };
  }
  const name = cleanName(formData.get("name"));
  if (name.length < 2) return { error: "Enter your name." };
  const email = Email.safeParse(cleanEmail(formData.get("email")));
  if (!email.success) return { error: email.error.issues[0].message };
  const password = NewPassword.safeParse(formData.get("password"));
  if (!password.success) return { error: password.error.issues[0].message };

  const [admin] = await db
    .insert(admins)
    .values({ name, email: email.data, passwordHash: await hashPassword(password.data) })
    .returning();
  await db.insert(adminRoles).values({ adminId: admin.id, roleSlug: "super_admin" }).onConflictDoNothing();
  await startAdminSession(admin);
  await audit(asActor("admin", admin), "admin.setup");
  redirect("/admin");
}

export async function logout() {
  const admin = await currentAdmin();
  if (admin && !isTestAccount(admin)) await audit(asActor("admin", admin), "admin.logout");
  await endAdminSession();
  redirect("/admin/login");
}

export type InviteState = { link?: string; error?: string };

/** Invite another committee member (or reset an admin's password). */
export async function inviteAdmin(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const { admin: me } = await requireCapability("admins.manage");
  const name = cleanName(formData.get("name"));
  const email = Email.safeParse(cleanEmail(formData.get("email")));
  if (!email.success) return { error: email.error.issues[0].message };
  if (await interceptTestAdmin(me, "email", "admin.invite", `Simulated admin invite for ${email.data}`, { name, email: email.data })) {
    return { link: `${await baseUrl()}/admin/invite/TEST-MODE-SIMULATED` };
  }

  // Only the HMAC of the token is stored; the link itself is shown once.
  const token = randomId();
  const invite = { inviteTokenHash: hmac(`admin-invite:${token}`), inviteExpiresAt: inviteExpiry() };
  const [existing] = await db.select().from(admins).where(eq(admins.email, email.data));
  if (existing) {
    await db.update(admins).set({ ...invite, active: true }).where(eq(admins.id, existing.id));
  } else {
    if (name.length < 2) return { error: "Enter their name." };
    const [created] = await db.insert(admins).values({ name, email: email.data, ...invite }).returning({ id: admins.id });
    if (created) {
      await db.insert(adminRoles).values({ adminId: created.id, roleSlug: "super_admin", assignedBy: me.id }).onConflictDoNothing();
    }
  }
  await audit(asActor("admin", me), existing ? "admin.reset_link" : "admin.invite", {
    type: "admin",
    label: existing?.name ?? name,
  });
  revalidatePath("/admin/admins");
  return { link: `${await baseUrl()}/admin/invite/${token}` };
}

export async function acceptAdminInvite(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const token = String(formData.get("token") ?? "");
  const password = NewPassword.safeParse(formData.get("password"));
  if (!password.success) return { error: password.error.issues[0].message };
  if (password.data !== formData.get("confirm")) return { error: "Passwords don't match." };
  // Consume the invite in the same statement that sets the password, so a
  // link can only ever be used once.
  const [admin] = await db
    .update(admins)
    .set({
      passwordHash: await hashPassword(password.data),
      inviteTokenHash: null,
      inviteExpiresAt: null,
      sessionVersion: sql`${admins.sessionVersion} + 1`,
    })
    .where(and(eq(admins.inviteTokenHash, hmac(`admin-invite:${token}`)), gt(admins.inviteExpiresAt, new Date()), eq(admins.active, true)))
    .returning();
  if (!admin) return { error: "This invite link is invalid or has expired. Ask another admin for a new one." };
  await startAdminSession(admin);
  await audit(asActor("admin", admin), "admin.password_set");
  redirect("/admin");
}

/** Remove an admin: logged out everywhere, can't log in. You can't remove yourself. */
export async function removeAdmin(formData: FormData) {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  if (id === me.id) throw new Error("You can't remove yourself.");
  if (await interceptTestAdmin(me, "admin", "admin.remove", `Simulated removing admin ${id}`, { id })) return;
  const [removed] = await db
    .update(admins)
    .set({ active: false, passwordHash: null, inviteTokenHash: null, sessionVersion: sql`${admins.sessionVersion} + 1` })
    .where(eq(admins.id, id))
    .returning({ name: admins.name });
  if (removed) await audit(asActor("admin", me), "admin.remove", { type: "admin", id, label: removed.name });
  revalidatePath("/admin/admins");
}

// ---------------------------------------------------------------------------
// Trainers
// ---------------------------------------------------------------------------

export type FormState = { error?: string; ok?: string };

function checkName(name: string) {
  if (name.length < 2) return "Name must be at least 2 characters.";
  if (name.length > 80) return "Name must be 80 characters or fewer.";
  return null;
}

/** Case-insensitive: "Sami" and "sami " are the same trainer. */
async function nameTaken(name: string, exceptId?: string) {
  const [row] = await db
    .select({ id: trainers.id })
    .from(trainers)
    .where(and(sql`lower(${trainers.name}) = lower(${name})`, isNull(trainers.deletedAt), exceptId ? ne(trainers.id, exceptId) : undefined));
  return Boolean(row);
}

export async function createTrainer(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const name = cleanName(formData.get("name"));
  const invalid = checkName(name);
  if (invalid) return { error: invalid };
  if (await interceptTestAdmin(me, "admin", "trainer.create", `Simulated adding trainer "${name}"`, { name })) {
    return { ok: `[TEST MODE] Simulated adding ${name}.` };
  }
  if (await nameTaken(name)) return { error: `A trainer called "${name}" already exists.` };
  const [t] = await db.insert(trainers).values({ name }).returning({ id: trainers.id });
  await audit(asActor("admin", me), "trainer.create", { type: "trainer", id: t.id, label: name, trainerId: t.id });
  revalidatePath("/admin");
  return { ok: `Added ${name}.` };
}

export async function updateTrainer(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const name = cleanName(formData.get("name"));
  const invalid = checkName(name);
  if (invalid) return { error: invalid };
  const active = formData.get("active") === "on";
  if (await interceptTestAdmin(me, "admin", "trainer.update", `Simulated updating trainer "${name}" (active=${active})`, { id, name, active })) {
    return { ok: "[TEST MODE] Simulated saving trainer." };
  }
  if (await nameTaken(name, id)) return { error: `Another trainer is already called "${name}".` };
  const [before] = await db.select().from(trainers).where(and(eq(trainers.id, id), isNull(trainers.deletedAt)));
  if (!before) return { error: "Trainer not found." };
  await db.update(trainers).set({ name, active }).where(and(eq(trainers.id, id), isNull(trainers.deletedAt)));
  const target = { type: "trainer", id, label: name, trainerId: id };
  if (before.name !== name) await audit(asActor("admin", me), "trainer.rename", target, { from: before.name, to: name });
  if (before.active !== active) await audit(asActor("admin", me), active ? "trainer.activate" : "trainer.deactivate", target);
  revalidatePath(`/admin/trainers/${id}`);
  return { ok: "Saved." };
}

/**
 * Only trainers with no lectures can be deleted (e.g. a duplicate created by
 * mistake). Trainers with history should be deactivated instead, so their
 * reviews are never lost by accident.
 */
export async function deleteTrainer(formData: FormData) {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  if (await interceptTestAdmin(me, "admin", "trainer.delete", `Simulated deleting trainer ${id}`, { id })) return;
  const [{ n }] = await db
    .select({ n: count() })
    .from(lectures)
    .where(and(eq(lectures.trainerId, id), isNull(lectures.deletedAt)));
  if (n > 0) throw new Error("This trainer has lectures. Deactivate them instead of deleting.");
  const [removed] = await db
    .update(trainers)
    .set({ deletedAt: new Date(), active: false })
    .where(and(eq(trainers.id, id), isNull(trainers.deletedAt)))
    .returning({ name: trainers.name });
  if (removed) {
    await audit(asActor("admin", me), "trainer.trash", { type: "trainer", id, label: removed.name, trainerId: id });
    await setUndoToast({
      message: `Moved trainer "${removed.name}" to Trash (kept for 30 days).`,
      kind: "trainer",
      id,
    });
  }
  redirect("/admin");
}

/** Sets the trainer's login email and returns a one-time link to choose a password. */
export async function createInvite(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const email = Email.safeParse(cleanEmail(formData.get("email")));
  if (!email.success) return { error: "Enter a valid email." };
  if (await interceptTestAdmin(me, "email", "trainer.invite", `Simulated trainer invite for ${email.data}`, { id, email: email.data })) {
    return { link: `${await baseUrl()}/invite/TEST-MODE-SIMULATED` };
  }

  const [before] = await db.select().from(trainers).where(and(eq(trainers.id, id), isNull(trainers.deletedAt)));
  if (!before) return { error: "Trainer not found." };
  const token = randomId();
  try {
    await db
      .update(trainers)
      .set({ email: email.data, inviteTokenHash: hmac(`invite:${token}`), inviteExpiresAt: inviteExpiry() })
      .where(and(eq(trainers.id, id), isNull(trainers.deletedAt)));
  } catch {
    // trainers.email is unique.
    return { error: "That email is already used by another trainer." };
  }
  await audit(
    asActor("admin", me),
    before.passwordHash ? "trainer.reset_link" : "trainer.invite",
    { type: "trainer", id, label: before.name, trainerId: id },
    { email: email.data },
  );
  revalidatePath(`/admin/trainers/${id}`);
  return { link: `${await baseUrl()}/invite/${token}` };
}

/** Removes the trainer's password and logs them out everywhere. */
export async function revokeAccess(formData: FormData) {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  if (await interceptTestAdmin(me, "admin", "trainer.revoke", `Simulated revoking access for trainer ${id}`, { id })) return;
  const [t] = await db
    .update(trainers)
    .set({ passwordHash: null, inviteTokenHash: null, inviteExpiresAt: null, sessionVersion: sql`${trainers.sessionVersion} + 1` })
    .where(and(eq(trainers.id, id), isNull(trainers.deletedAt)))
    .returning({ name: trainers.name });
  if (!t) return;
  await audit(asActor("admin", me), "trainer.revoke", { type: "trainer", id, label: t.name, trainerId: id });
  revalidatePath(`/admin/trainers/${id}`);
}

// ---------------------------------------------------------------------------
// Comment moderation
// ---------------------------------------------------------------------------

/**
 * Admin decision on a comment: "visible" shows it to the trainer (approve /
 * unhide), "hidden" keeps it from the trainer. Ratings always count.
 */
export async function moderateComment(formData: FormData) {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const status = z.enum(["visible", "hidden", "held"]).parse(formData.get("status"));
  if (await interceptTestAdmin(me, "moderation", "comment.moderate", `Simulated setting comment ${id} to ${status}`, { id, status })) return;
  const [before] = await db
    .select({ status: reviews.commentStatus, lectureId: reviews.lectureId, title: lectures.title, trainerId: lectures.trainerId })
    .from(reviews)
    .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
    .where(and(eq(reviews.id, id), isNull(reviews.deletedAt), isNull(lectures.deletedAt)));
  if (!before) return;
  await db.update(reviews).set({ commentStatus: status }).where(and(eq(reviews.id, id), isNull(reviews.deletedAt)));
  // A held comment is approved or kept hidden; a decided one is hidden, un-hidden, or returned to held on undo.
  const action =
    status === "held"
      ? "comment.rehold"
      : before.status === "held"
        ? status === "visible" ? "comment.approve" : "comment.keep_hidden"
        : status === "visible" ? "comment.unhide" : "comment.hide";
  // The comment text is deliberately not copied into the log.
  await audit(asActor("admin", me), action, { type: "lecture", id: before.lectureId, label: before.title, trainerId: before.trainerId });
  revalidatePath(`/admin/lectures/${before.lectureId}`);
  revalidatePath("/admin", "layout");
  bustTag("archive");
}

/**
 * Remove a review completely (ratings and comment), e.g. spam or a troll.
 * Admin only. Neither the text nor the ratings are copied into the log.
 */
export async function deleteReview(formData: FormData) {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  if (await interceptTestAdmin(me, "moderation", "review.delete", `Simulated deleting review ${id}`, { id })) return;
  const [before] = await db
    .select({ lectureId: reviews.lectureId, title: lectures.title, trainerId: lectures.trainerId })
    .from(reviews)
    .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
    .where(and(eq(reviews.id, id), isNull(reviews.deletedAt)));
  if (!before) return;
  await db.transaction(async (tx) => {
    const trashed = await tx
      .update(reviews)
      .set({ deletedAt: new Date() })
      .where(and(eq(reviews.id, id), isNull(reviews.deletedAt)))
      .returning({ id: reviews.id });
    if (trashed.length) {
      await tx
        .update(lectures)
        .set({ reviewCount: sql`greatest(0, ${lectures.reviewCount} - 1)` })
        .where(eq(lectures.id, before.lectureId));
    }
  });
  await audit(asActor("admin", me), "review.trash", { type: "lecture", id: before.lectureId, label: before.title, trainerId: before.trainerId });
  await setUndoToast({
    message: `Moved review on "${before.title}" to Trash (kept for 30 days).`,
    kind: "review",
    id,
  });
  revalidatePath(`/admin/lectures/${before.lectureId}`);
  revalidatePath(`/trainer/lectures/${before.lectureId}`);
  revalidatePath("/admin", "layout");
  bustTag("archive");
}

// ---------------------------------------------------------------------------
// Semesters
// ---------------------------------------------------------------------------

/**
 * Close the current semester (it stays in the archive) and open the next.
 * Trainers left unticked are deactivated; their history stays.
 */
export async function startNextSemester(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const name = cleanName(formData.get("name"));
  if (name.length < 3 || name.length > 40) return { error: "Name the semester, like Spring 2027 (3–40 characters)." };
  const startsOn = z.iso.date().safeParse(formData.get("startsOn"));
  if (!startsOn.success) return { error: "Pick the date the semester starts." };
  if (formData.get("confirm") !== "on") return { error: "Tick the box to confirm: the current semester will be closed." };
  if (await interceptTestAdmin(me, "admin", "semester.start", `Simulated starting semester "${name}" (${startsOn.data})`, { name, startsOn: startsOn.data })) {
    return { ok: `[TEST MODE] Simulated starting ${name}.` };
  }
  const keep = formData.getAll("keep").map(String).filter((v) => z.uuid().safeParse(v).success);
  const res = await startSemester({ name, startsAt: new Date(`${startsOn.data}T00:00:00+03:00`), keep });
  if (!res.ok) return { error: res.error };
  const actor = asActor("admin", me);
  await auditMany([
    {
      actor,
      action: "semester.start",
      target: { type: "semester", id: res.semester.id, label: name },
      details: { previous: res.previous.name, kept: keep.length, deactivated: res.leaving.length },
    },
    ...res.leaving.map((t) => ({
      actor,
      action: "trainer.deactivate",
      target: { type: "trainer", id: t.id, label: t.name, trainerId: t.id },
      details: { reason: `new semester (${name})` },
    })),
  ]);
  revalidatePath("/admin");
  return { ok: `${name} has started. ${res.previous.name} is in the archive${res.leaving.length ? `; ${res.leaving.length} trainer(s) deactivated` : ""}.` };
}

export async function renameSemesterAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const name = cleanName(formData.get("name"));
  if (name.length < 3 || name.length > 40) return { error: "3–40 characters, like Fall 2026." };
  if (await interceptTestAdmin(me, "admin", "semester.rename", `Simulated renaming semester ${id} to "${name}"`, { id, name })) {
    return { ok: "[TEST MODE] Simulated renaming semester." };
  }
  const res = await renameSemester(id, name);
  if (!res.ok) return { error: res.error };
  await audit(asActor("admin", me), "semester.rename", { type: "semester", id, label: name });
  revalidatePath("/admin");
  return { ok: "Renamed." };
}
