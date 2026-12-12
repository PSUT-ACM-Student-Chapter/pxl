"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, ideWorkspaces } from "@/db";
import { isArenaTrashKind } from "@/lib/arena-trash";
import { purgeArenaTrashItem, restoreArenaTrashItem } from "@/lib/arena-trash-server";
import { currentUser } from "@/lib/auth";
import { setArenaUndoToast } from "@/lib/undo-toast";

const uuid = z.string().uuid();

function refreshAllTrashViews() {
  revalidatePath("/trash");
  revalidatePath("/todo");
  revalidatePath("/forms");
  revalidatePath("/training", "layout");
  revalidatePath("/hiit", "layout");
  revalidatePath("/coach", "layout");
}

/** Restore a trashed item from the floating Undo toast or Trash UI. */
export async function restoreArenaTrashAction(kindRaw: string, idRaw: string): Promise<{ ok: boolean; message: string }> {
  const user = await currentUser();
  if (!user) return { ok: false, message: "Sign in first." };
  if (!isArenaTrashKind(kindRaw) || !uuid.safeParse(idRaw).success) {
    return { ok: false, message: "Invalid item." };
  }
  const res = await restoreArenaTrashItem(user, kindRaw, idRaw);
  if (res.ok) refreshAllTrashViews();
  return res;
}

/** Form-action wrapper for restoring a trashed item on /trash or per-feature Trash. */
export async function restoreArenaTrashFormAction(formData: FormData) {
  const kind = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  const res = await restoreArenaTrashAction(kind, id);
  if (res.ok) {
    await setArenaUndoToast({ message: res.message });
  }
}

/** Form-action wrapper for permanently deleting a trashed item. */
export async function purgeArenaTrashFormAction(formData: FormData) {
  const user = await currentUser();
  if (!user) return;
  const kindRaw = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  if (!isArenaTrashKind(kindRaw) || !uuid.safeParse(id).success) return;
  const ok = await purgeArenaTrashItem(user, kindRaw, id);
  if (ok) {
    refreshAllTrashViews();
    await setArenaUndoToast({ message: "Permanently deleted from Trash." });
  }
}

/** Permanently remove a single item from the user's synced IDE Cloud Trash. */
export async function purgeIdeCloudTrashItemAction(formData: FormData) {
  const user = await currentUser();
  if (!user) return;
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return;
  const [row] = await db.select({ trash: ideWorkspaces.trash }).from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id));
  if (!row) return;
  const next = row.trash.filter((item) => item.id !== id);
  if (next.length === row.trash.length) return;
  await db
    .update(ideWorkspaces)
    .set({ trash: next, version: sql`${ideWorkspaces.version} + 1`, updatedAt: new Date() })
    .where(eq(ideWorkspaces.userId, user.id));
  revalidatePath("/trash");
  await setArenaUndoToast({ message: "Removed item from IDE Cloud Trash." });
}
