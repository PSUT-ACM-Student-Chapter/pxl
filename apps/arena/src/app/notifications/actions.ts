"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notify";

const uuid = z.string().uuid();

export async function markRead(form: FormData) {
  const user = await requireUser();
  const parsed = uuid.safeParse(form.get("id"));
  if (!parsed.success) return;
  await markNotificationRead(user.id, parsed.data);
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}

export async function markAllRead() {
  const user = await requireUser();
  await markAllNotificationsRead(user.id);
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
}
