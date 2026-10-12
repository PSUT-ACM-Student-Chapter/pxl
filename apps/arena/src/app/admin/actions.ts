"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { allowlist, clubBadges, db, kv, ratingChanges, solves, userBadges, users } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { clearAutoBadges } from "@/lib/badges";
import { syncAll } from "@/lib/sync";

export type AdminState = { error?: string; ok?: string } | undefined;

const allowSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  kind: z.enum(["alumni", "trainer"]),
  note: z.string().trim().max(200),
});

export async function addToAllowlist(_prev: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requireAdmin();
  const parsed = allowSchema.safeParse({ email: form.get("email"), kind: form.get("kind"), note: form.get("note") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  await db
    .insert(allowlist)
    .values({ ...parsed.data, note: parsed.data.note || null, addedBy: admin.id })
    .onConflictDoUpdate({ target: allowlist.email, set: { kind: parsed.data.kind, note: parsed.data.note || null } });
  revalidatePath("/admin");
  return { ok: `${parsed.data.email} can now sign in.` };
}

export async function removeFromAllowlist(form: FormData) {
  await requireAdmin();
  await db.delete(allowlist).where(eq(allowlist.email, String(form.get("email"))));
  revalidatePath("/admin");
}

const memberAction = z.enum(["ban", "unban", "hide", "unhide", "make-admin", "remove-admin", "unlink"]);

export async function updateMember(form: FormData) {
  const admin = await requireAdmin();
  const id = z.string().uuid().parse(form.get("id"));
  const action = memberAction.parse(form.get("action"));
  if (id === admin.id && (action === "ban" || action === "remove-admin")) return;
  if (action === "unlink") {
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ cfHandle: null, cfHandleLower: null, cfVerifiedAt: null, cfRating: null, cfMaxRating: null, cfRank: null, cfAvatar: null, cfLastSubmissionId: null, cfSyncedAt: null })
        .where(eq(users.id, id));
      await tx.delete(solves).where(eq(solves.userId, id));
      await tx.delete(ratingChanges).where(eq(ratingChanges.userId, id));
    });
    await clearAutoBadges(id);
  } else {
    const patch = {
      ban: { banned: true },
      unban: { banned: false },
      hide: { hidden: true },
      unhide: { hidden: false },
      "make-admin": { isAdmin: true },
      "remove-admin": { isAdmin: false },
    }[action];
    await db.update(users).set(patch).where(eq(users.id, id));
  }
  revalidatePath("/admin");
}

export async function setSeasonStart(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const raw = String(form.get("date") ?? "");
  if (!raw) {
    await db.delete(kv).where(eq(kv.key, "season:start"));
    revalidatePath("/", "layout");
    return { ok: "Season start reset to the automatic semester date." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: "Pick a date." };
  const value = new Date(`${raw}T00:00:00+03:00`).toISOString();
  await db.insert(kv).values({ key: "season:start", value }).onConflictDoUpdate({ target: kv.key, set: { value, updatedAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: `Season now starts ${raw}.` };
}

export async function syncNow(): Promise<AdminState> {
  await requireAdmin();
  try {
    const r = await syncAll({ daily: true });
    revalidatePath("/", "layout");
    if (r.skipped) return { error: `Skipped: ${r.skipped}.` };
    return {
      ok: `Synced ${r.refreshed}/${r.members} members${r.problems ? `, ${r.problems} problems` : ""}.${r.errors?.length ? ` Errors: ${r.errors.join("; ")}` : ""}`,
    };
  } catch (e) {
    return { error: `Sync failed: ${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Club badges (Marathon finalist, PCPC team…)
// ---------------------------------------------------------------------------

const clubSchema = z.object({
  name: z.string().trim().min(2, "Give it a name.").max(40),
  icon: z.string().trim().min(1, "Pick an icon (one or two characters).").max(2),
  description: z.string().trim().min(3, "Say what it's for.").max(140),
});

export async function createClubBadge(_prev: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const parsed = clubSchema.safeParse({ name: form.get("name"), icon: form.get("icon"), description: form.get("description") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const slug = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!slug) return { error: "Use some letters or numbers in the name." };
  await db
    .insert(clubBadges)
    .values({ slug, ...parsed.data, name: parsed.data.name.toUpperCase() })
    .onConflictDoUpdate({ target: clubBadges.slug, set: { icon: parsed.data.icon, description: parsed.data.description } });
  revalidatePath("/admin");
  return { ok: `Badge "${parsed.data.name.toUpperCase()}" is ready to award.` };
}

export async function awardClubBadge(_prev: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requireAdmin();
  const slug = z.string().min(1).parse(form.get("slug"));
  const handles = String(form.get("handles") ?? "")
    .split(/[\s,;]+/)
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!handles.length) return { error: "Enter at least one handle." };
  const found = await db
    .select({ id: users.id, handle: users.cfHandle, lower: users.cfHandleLower })
    .from(users)
    .where(inArray(users.cfHandleLower, handles));
  const missing = handles.filter((h) => !found.some((f) => f.lower === h));
  if (found.length) {
    await db
      .insert(userBadges)
      .values(found.map((f) => ({ userId: f.id, badgeId: `club:${slug}`, awardedBy: admin.id })))
      .onConflictDoNothing();
  }
  revalidatePath("/admin");
  return found.length
    ? { ok: `Awarded to ${found.map((f) => f.handle).join(", ")}.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}` }
    : { error: `No Arena members with those handles: ${missing.join(", ")}.` };
}

export async function revokeClubBadge(form: FormData) {
  await requireAdmin();
  const slug = z.string().min(1).parse(form.get("slug"));
  const userId = z.string().uuid().parse(form.get("userId"));
  await db.delete(userBadges).where(and(eq(userBadges.userId, userId), eq(userBadges.badgeId, `club:${slug}`)));
  revalidatePath("/admin");
}

export async function deleteClubBadge(form: FormData) {
  await requireAdmin();
  const slug = z.string().min(1).parse(form.get("slug"));
  await db.delete(userBadges).where(eq(userBadges.badgeId, `club:${slug}`));
  await db.delete(clubBadges).where(eq(clubBadges.slug, slug));
  revalidatePath("/admin");
}
