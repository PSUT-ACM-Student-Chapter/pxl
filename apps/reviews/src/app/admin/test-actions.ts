"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { admins, db, trainers } from "@/db";
import {
  currentAdmin,
  currentTrainer,
  endTrainerSession,
  isTestAccount,
  requireAdmin,
  restoreReturnAdminSession,
  startTestAdminSession,
  startTestTrainerSession,
} from "@/lib/auth";
import {
  clearTestReactions,
  createReviewsTestAccount,
  deleteTestAccountGroup,
  purgeExpiredTestAccounts,
} from "@/lib/test-accounts";
import { parseReviewsTestConfig } from "@/lib/test-presets";

export type ReviewsTestActionState = { error?: string; ok?: string } | undefined;

export async function createReviewsTestAction(_prev: ReviewsTestActionState, form: FormData): Promise<ReviewsTestActionState> {
  await requireAdmin();
  const config = parseReviewsTestConfig(form);
  const switchNow = form.get("switchNow") !== "0";

  let res;
  try {
    res = await createReviewsTestAccount(config);
  } catch (e) {
    return { error: (e as Error).message };
  }

  revalidatePath("/", "layout");
  if (switchNow) {
    if (res.role === "admin") {
      await startTestAdminSession(res.account);
      redirect("/admin");
    }
    await startTestTrainerSession(res.account);
    redirect("/trainer");
  }
  return { ok: `Created test ${res.role} "${res.account.name}".` };
}

export async function switchReviewsTestAction(form: FormData) {
  await requireAdmin();
  const id = z.uuid().safeParse(form.get("id"));
  const role = form.get("role") === "admin" ? "admin" : "trainer";
  if (!id.success) return;

  if (role === "admin") {
    const [a] = await db.select().from(admins).where(and(eq(admins.id, id.data), isNotNull(admins.testExpiresAt)));
    if (!a || (a.testExpiresAt && a.testExpiresAt <= new Date())) return;
    await startTestAdminSession(a);
    revalidatePath("/", "layout");
    redirect("/admin");
  }

  const [t] = await db.select().from(trainers).where(and(eq(trainers.id, id.data), isNotNull(trainers.testExpiresAt)));
  if (!t || (t.testExpiresAt && t.testExpiresAt <= new Date())) return;
  await startTestTrainerSession(t);
  revalidatePath("/", "layout");
  redirect("/trainer");
}

export async function deleteReviewsTestAction(form: FormData) {
  const [admin, trainer] = await Promise.all([currentAdmin(), currentTrainer()]);
  const groupId = z.uuid().safeParse(form.get("groupId"));
  if (!groupId.success) return;

  const isSelfAdmin = isTestAccount(admin) && (admin?.testGroupId ?? admin?.id) === groupId.data;
  const isSelfTrainer = isTestAccount(trainer) && (trainer?.testGroupId ?? trainer?.id) === groupId.data;
  if (!admin && !isSelfTrainer) redirect("/admin/login");

  await deleteTestAccountGroup(groupId.data);
  if (isSelfTrainer) await endTrainerSession();
  if (isSelfAdmin) {
    const restored = await restoreReturnAdminSession();
    revalidatePath("/", "layout");
    redirect(restored ? "/admin/test-accounts" : "/admin/login");
  }
  revalidatePath("/", "layout");
  if (isSelfTrainer) redirect(admin ? "/admin/test-accounts" : "/");
}

export async function returnFromReviewsTestAction(form: FormData) {
  const mode = form.get("mode");
  if (mode === "trainer") {
    await endTrainerSession();
    revalidatePath("/", "layout");
    const admin = await currentAdmin();
    redirect(admin ? "/admin/test-accounts" : "/");
  }
  const restored = await restoreReturnAdminSession();
  revalidatePath("/", "layout");
  redirect(restored ? "/admin/test-accounts" : "/admin/login");
}

export async function purgeReviewsTestAction() {
  await requireAdmin();
  await purgeExpiredTestAccounts();
  revalidatePath("/admin/test-accounts");
}

export async function clearReviewsReactionsAction(form: FormData) {
  const groupId = z.uuid().safeParse(form.get("groupId"));
  if (!groupId.success) return;
  const [admin, trainer] = await Promise.all([currentAdmin(), currentTrainer()]);
  const ok =
    (isTestAccount(admin) && (admin?.testGroupId ?? admin?.id) === groupId.data) ||
    (isTestAccount(trainer) && (trainer?.testGroupId ?? trainer?.id) === groupId.data);
  if (!ok) return;
  await clearTestReactions(groupId.data);
  revalidatePath("/", "layout");
}
