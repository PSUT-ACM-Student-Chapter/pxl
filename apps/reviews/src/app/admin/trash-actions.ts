"use server";

import { and, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, lectures, reviews, roles, trainers } from "@/db";
import { asActor, audit } from "@/lib/audit";
import { currentAdmin, currentTrainer, requireAdmin } from "@/lib/auth";
import { bustTag } from "@/lib/cache";
import { invalidatePolicyCache, requireCapability } from "@/lib/policy";
import { isReviewsTrashKind, type ReviewsTrashKind } from "@/lib/trash";
import { purgeReviewsItem, restoreReviewsItem } from "@/lib/trash-server";
import { setUndoToast } from "@/lib/undo-toast";

/**
 * Restore a trashed item from the floating Undo toast or Trash UI.
 * Re-checks admin or owning-trainer authorization on every call.
 */
export async function restoreReviewsTrashAction(kindRaw: string, idRaw: string): Promise<{ ok: boolean; message: string }> {
  if (!isReviewsTrashKind(kindRaw) || !idRaw) return { ok: false, message: "Invalid item." };
  const kind: ReviewsTrashKind = kindRaw;

  const admin = await currentAdmin();
  if (admin) {
    if (kind === "role") {
      await requireCapability("policy.manage");
    } else if (!z.uuid().safeParse(idRaw).success) {
      return { ok: false, message: "Invalid item ID." };
    }
    const res = await restoreReviewsItem(kind, idRaw);
    if (!res.ok) return { ok: false, message: "Item not found in Trash." };
    await audit(asActor("admin", admin), `${kind}.restore`, { type: kind, id: idRaw, label: res.label ?? idRaw });
    bustTag("archive");
    revalidatePath("/admin", "layout");
    revalidatePath("/trainer", "layout");
    return { ok: true, message: `Restored ${res.label ?? kind}.` };
  }

  // Trainer portal can restore their own trashed lectures.
  const trainer = await currentTrainer();
  if (trainer && kind === "lecture" && z.uuid().safeParse(idRaw).success) {
    const [own] = await db
      .select({ id: lectures.id, title: lectures.title })
      .from(lectures)
      .where(and(eq(lectures.id, idRaw), eq(lectures.trainerId, trainer.id), isNotNull(lectures.deletedAt)));
    if (!own) return { ok: false, message: "Lecture not found in Trash." };
    const res = await restoreReviewsItem("lecture", idRaw);
    if (!res.ok) return { ok: false, message: "Could not restore lecture." };
    await audit(asActor("trainer", trainer), "lecture.restore", { type: "lecture", id: idRaw, label: own.title, trainerId: trainer.id });
    bustTag("archive");
    revalidatePath("/trainer", "layout");
    revalidatePath("/admin", "layout");
    return { ok: true, message: `Restored "${own.title}".` };
  }

  return { ok: false, message: "Unauthorized." };
}

/** Form-action wrapper for restoring a trashed item from a Trash table. */
export async function restoreReviewsTrashFormAction(formData: FormData) {
  const kind = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  const res = await restoreReviewsTrashAction(kind, id);
  if (res.ok) {
    await setUndoToast({ message: res.message });
  }
}

/** Permanently delete a single item from Trash. */
export async function purgeReviewsTrashFormAction(formData: FormData) {
  const kindRaw = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  if (!isReviewsTrashKind(kindRaw) || !id) return;

  const admin = await currentAdmin();
  if (admin) {
    if (kindRaw === "role") {
      await requireCapability("policy.manage");
    } else if (!z.uuid().safeParse(id).success) {
      return;
    }
    const ok = await purgeReviewsItem(kindRaw, id);
    if (ok) {
      await audit(asActor("admin", admin), `${kindRaw}.purge`, { type: kindRaw, id, label: id });
      bustTag("archive");
      revalidatePath("/admin", "layout");
      revalidatePath("/trainer", "layout");
      await setUndoToast({ message: "Permanently deleted from Trash." });
    }
    return;
  }

  const trainer = await currentTrainer();
  if (trainer && kindRaw === "lecture" && z.uuid().safeParse(id).success) {
    const [own] = await db
      .select({ id: lectures.id, title: lectures.title })
      .from(lectures)
      .where(and(eq(lectures.id, id), eq(lectures.trainerId, trainer.id), isNotNull(lectures.deletedAt)));
    if (!own) return;
    await purgeReviewsItem("lecture", id);
    await audit(asActor("trainer", trainer), "lecture.purge", { type: "lecture", id, label: own.title, trainerId: trainer.id });
    bustTag("archive");
    revalidatePath("/trainer", "layout");
    await setUndoToast({ message: `Permanently deleted "${own.title}".` });
  }
}

/** Permanently empty all items in Admin Trash. */
export async function emptyReviewsTrashAction() {
  const admin = await requireAdmin();
  await Promise.all([
    db.delete(reviews).where(isNotNull(reviews.deletedAt)),
    db.delete(lectures).where(isNotNull(lectures.deletedAt)),
    db.delete(trainers).where(isNotNull(trainers.deletedAt)),
    db.delete(roles).where(isNotNull(roles.deletedAt)),
  ]);
  invalidatePolicyCache();
  await audit(asActor("admin", admin), "trash.empty", { type: "trash", id: "all", label: "All Reviews Trash" });
  bustTag("archive");
  revalidatePath("/admin", "layout");
  revalidatePath("/trainer", "layout");
  await setUndoToast({ message: "Trash emptied." });
}
