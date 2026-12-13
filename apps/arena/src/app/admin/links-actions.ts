"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { logAdmin } from "@/lib/admin";
import { getAdminLinks, mutateAdminLinks, resetAdminLinks } from "@/lib/admin-links";
import {
  ADMIN_LINK_CATEGORIES,
  ADMIN_LINK_LIMITS,
  type AdminLink,
  isAdminLinkAudience,
  isAdminLinkCategory,
  makeAdminLinkId,
  moveAdminLink,
  sanitizeAdminLinkUrl,
} from "@/lib/admin-links-model";
import { isTestUser, requireUser } from "@/lib/auth";
import { currentPolicy } from "@/lib/policy";
import { recordTestReaction } from "@/lib/test-accounts";

export type LinkActionState = { error?: string; ok?: string; savedAt?: number } | undefined;

const done = () => revalidatePath("/admin");

/** Match the UI's `policy.isSuper` gate so Policy Engine super-admins and DB admins behave identically. */
async function requireSuperAdmin() {
  const user = await requireUser();
  const policy = await currentPolicy();
  if (!policy.isSuper) redirect("/");
  return user;
}

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/** Add a new external/internal dashboard link or update an existing one by id. */
export async function upsertAdminLinkAction(_prev: LinkActionState, form: FormData): Promise<LinkActionState> {
  const admin = await requireSuperAdmin();
  const editId = str(form, "id");
  const label = str(form, "label").slice(0, ADMIN_LINK_LIMITS.labelMax);
  const rawUrl = str(form, "url");
  const url = sanitizeAdminLinkUrl(rawUrl);
  const description = str(form, "description").slice(0, ADMIN_LINK_LIMITS.descriptionMax);
  const rawCategory = str(form, "category");
  const category = isAdminLinkCategory(rawCategory) ? rawCategory : "other";
  const rawIcon = str(form, "icon").slice(0, ADMIN_LINK_LIMITS.iconMax);
  const icon = rawIcon || (ADMIN_LINK_CATEGORIES.find((c) => c.id === category)?.icon ?? "↗");
  const pinned = form.get("pinned") === "on" || form.get("pinned") === "1";
  const rawAudience = str(form, "audience");
  const audience = isAdminLinkAudience(rawAudience) ? rawAudience : "staff";

  if (!label) return { error: "Give the link a label." };
  if (!url) return { error: "Use an https://, http://, or /path URL." };

  if (isTestUser(admin)) {
    const current = await getAdminLinks();
    const existingIdx = editId ? current.findIndex((l) => l.id === editId) : -1;
    await recordTestReaction(
      admin,
      "admin",
      "admin.links.save",
      `${existingIdx >= 0 ? "Update" : "Add"} admin link "${label}" (${url})`,
      { id: editId || "new", label, url, category, pinned, audience },
    );
    return { ok: `[TEST] Would save "${label}".`, savedAt: Date.now() };
  }

  const outcome = await mutateAdminLinks<{ error?: string; updated?: boolean }>((current) => {
    const existingIdx = editId ? current.findIndex((l) => l.id === editId) : -1;
    if (existingIdx === -1 && current.length >= ADMIN_LINK_LIMITS.maxCount) {
      return { abort: true, result: { error: `Maximum of ${ADMIN_LINK_LIMITS.maxCount} links reached.` } };
    }
    const nextLink: AdminLink = {
      id: existingIdx >= 0 ? current[existingIdx].id : makeAdminLinkId(label, new Set(current.map((l) => l.id))),
      label,
      url,
      description,
      category,
      icon,
      pinned,
      audience,
    };
    const next = [...current];
    if (existingIdx >= 0) next[existingIdx] = nextLink;
    else next.push(nextLink);
    return { next, result: { updated: existingIdx >= 0 } };
  });

  if (outcome.error) return { error: outcome.error };
  await logAdmin(admin, outcome.updated ? "links.update" : "links.add", label, url);
  done();
  return { ok: outcome.updated ? `Updated "${label}".` : `Added "${label}".`, savedAt: Date.now() };
}

/** Remove an admin link by id. */
export async function deleteAdminLinkAction(form: FormData) {
  const admin = await requireSuperAdmin();
  const id = str(form, "id");
  if (!id) return;

  if (isTestUser(admin)) {
    const target = (await getAdminLinks()).find((l) => l.id === id);
    if (!target) return;
    await recordTestReaction(admin, "admin", "admin.links.delete", `Delete admin link "${target.label}"`, { id });
    return;
  }

  const removed = await mutateAdminLinks<string | null>((current) => {
    const target = current.find((l) => l.id === id);
    if (!target) return { abort: true, result: null };
    return { next: current.filter((l) => l.id !== id), result: target.label };
  });

  if (!removed) return;
  await logAdmin(admin, "links.delete", removed);
  done();
}

/** Pin or unpin an admin link so it shows on Overview. */
export async function togglePinAdminLinkAction(form: FormData) {
  const admin = await requireSuperAdmin();
  const id = str(form, "id");
  if (!id) return;

  if (isTestUser(admin)) {
    const target = (await getAdminLinks()).find((l) => l.id === id);
    if (!target) return;
    await recordTestReaction(
      admin,
      "admin",
      "admin.links.pin",
      `${target.pinned ? "Unpin" : "Pin"} admin link "${target.label}"`,
      { id, pinned: !target.pinned },
    );
    return;
  }

  const toggled = await mutateAdminLinks<{ label: string; pinned: boolean } | null>((current) => {
    const target = current.find((l) => l.id === id);
    if (!target) return { abort: true, result: null };
    const nextPinned = !target.pinned;
    return {
      next: current.map((l) => (l.id === id ? { ...l, pinned: nextPinned } : l)),
      result: { label: target.label, pinned: nextPinned },
    };
  });

  if (!toggled) return;
  await logAdmin(admin, toggled.pinned ? "links.pin" : "links.unpin", toggled.label);
  done();
}

/** Move an admin link up or down within its category. */
export async function moveAdminLinkAction(form: FormData) {
  const admin = await requireSuperAdmin();
  const id = str(form, "id");
  const dir = str(form, "direction") === "down" ? "down" : "up";
  if (!id) return;

  if (isTestUser(admin)) {
    const target = (await getAdminLinks()).find((l) => l.id === id);
    if (!target) return;
    await recordTestReaction(admin, "admin", "admin.links.move", `Move admin link "${target.label}" ${dir}`, { id, dir });
    return;
  }

  const movedLabel = await mutateAdminLinks<string | null>((current) => {
    const target = current.find((l) => l.id === id);
    if (!target) return { abort: true, result: null };
    return { next: moveAdminLink(current, id, dir), result: target.label };
  });

  if (!movedLabel) return;
  await logAdmin(admin, "links.reorder", movedLabel, dir);
  done();
}

/** Restore the starter list of admin links. */
export async function resetAdminLinksAction() {
  const admin = await requireSuperAdmin();
  if (isTestUser(admin)) {
    await recordTestReaction(admin, "admin", "admin.links.reset", "Reset admin links to defaults");
    return;
  }
  await resetAdminLinks();
  await logAdmin(admin, "links.reset", "defaults");
  done();
}
