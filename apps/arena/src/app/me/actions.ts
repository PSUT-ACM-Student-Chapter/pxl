"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db, handleChecks, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { importMember } from "@/lib/sync";
import { confirmHandleCheck, startHandleCheck } from "@/lib/verify";

export type FormState = { error?: string; ok?: string } | undefined;

export async function startCheck(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const res = await startHandleCheck(user.id, String(form.get("handle") ?? ""));
  revalidatePath("/me");
  return res.ok ? undefined : { error: res.error };
}

export async function confirmCheck(): Promise<FormState> {
  const user = await requireUser();
  const res = await confirmHandleCheck(user.id);
  if (!res.ok) return { error: res.error };
  // Importing a long Codeforces history can take a few seconds: do it after responding.
  after(async () => {
    try {
      await importMember(user.id);
      await evaluateBadges([user.id]);
    } catch (e) {
      console.error("[me] import failed", e);
    }
  });
  revalidatePath("/", "layout");
  return { ok: "Handle verified! PXL is importing your Codeforces history — refresh in a few seconds." };
}

export async function cancelCheck() {
  const user = await requireUser();
  await db.delete(handleChecks).where(eq(handleChecks.userId, user.id));
  revalidatePath("/me");
}

const settingsSchema = z.object({
  batch: z.union([z.literal(""), z.coerce.number().int().min(2000).max(2100)]),
  hidden: z.boolean(),
});

export async function saveSettings(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = settingsSchema.safeParse({ batch: String(form.get("batch") ?? ""), hidden: form.get("hidden") === "on" });
  if (!parsed.success) return { error: "Batch must be a year like 2024." };
  await db
    .update(users)
    .set({ batch: parsed.data.batch === "" ? null : parsed.data.batch, hidden: parsed.data.hidden })
    .where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

export async function logoutEverywhere() {
  const user = await requireUser();
  await db.update(users).set({ sessionVersion: user.sessionVersion + 1 }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
}
