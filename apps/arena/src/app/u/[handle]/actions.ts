"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, userBadges, users } from "@/db";
import { requireMember } from "@/lib/auth";
import { showcaseLimit } from "@/lib/store";

/** Pin or unpin one of your own earned badges (max 3 pinned, 4 with the store's extra slot). */
export async function toggleShowcase(form: FormData) {
  const me = await requireMember();
  const badgeId = z.string().min(1).max(80).parse(form.get("badge"));
  const pinned = me.showcase.includes(badgeId);
  if (!pinned) {
    const [owned] = await db
      .select()
      .from(userBadges)
      .where(and(eq(userBadges.userId, me.id), eq(userBadges.badgeId, badgeId)));
    if (!owned) return;
  }
  const next = pinned ? me.showcase.filter((b) => b !== badgeId) : [...me.showcase, badgeId].slice(-(await showcaseLimit(me.id)));
  await db.update(users).set({ showcase: next }).where(eq(users.id, me.id));
  revalidatePath(`/u/${me.cfHandle}`);
}
