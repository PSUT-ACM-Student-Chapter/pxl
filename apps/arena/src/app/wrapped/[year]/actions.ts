"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentUser, requireMember } from "@/lib/auth";
import { tryLock } from "@/lib/kv";
import { checkFeature, currentPolicy } from "@/lib/policy";
import { GOAL_PLEDGES } from "@/lib/wrapped-archetypes";
import { canViewEdition, getClaimTeaser, getOrBuildPersonalWrapped, getWrappedEdition, updateWrappedPreferences } from "@/lib/wrapped";

export type WrappedActionState = { ok?: string; error?: string } | undefined;

function isValidYear(year: number): boolean {
  return Number.isInteger(year) && year >= 2020 && year <= 2040;
}

export async function saveGoalPledgeAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const pledge = String(fd.get("pledge") ?? "").trim().slice(0, 120);
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };
  const valid = pledge === "" || (GOAL_PLEDGES as readonly string[]).includes(pledge) || pledge.length >= 3;
  if (!valid) return { error: "Pick a goal or type at least 3 characters." };

  await updateWrappedPreferences(year, me.id, { goalPledge: pledge || null });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: pledge ? `Saved your ${year + 1} goal pledge!` : "Cleared goal pledge." };
}

export async function toggleWrappedPublicAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const nextPublic = fd.get("isPublic") === "1";
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };

  await updateWrappedPreferences(year, me.id, { isPublic: nextPublic });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return {
    ok: nextPublic
      ? "Your Rewind & Trading Card are now shareable via link!"
      : "Your Rewind is now private (only visible to you).",
  };
}

export async function refreshMyWrappedAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const gate = await checkFeature("wrapped");
  if (!gate.writable) return { error: gate.message ?? "PXL Rewind is currently read-only or unavailable." };
  const me = await requireMember();
  const year = Number(fd.get("year"));
  if (!isValidYear(year)) return { error: "Invalid year." };
  const [edition, policy] = await Promise.all([getWrappedEdition(year), currentPolicy()]);
  if (!canViewEdition(edition, me, policy.can("club.wrapped"))) return { error: "This Rewind edition is not available yet." };

  if (!(await tryLock(`wrapped:refresh:${year}:${me.id}`, 60))) {
    return { error: "You just refreshed — please wait a minute before refreshing again." };
  }

  await getOrBuildPersonalWrapped(year, me.id, { forceRebuild: true, allowOnDemandCf: true });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: "Refreshed your PXL Rewind with the latest Arena & Discord data!" };
}

export async function lookupWrappedHandleAction(fd: FormData) {
  const gate = await checkFeature("wrapped");
  if (!gate.visible) return;
  const year = Number(fd.get("year"));
  const raw = String(fd.get("handle") ?? "").trim().replace(/^@/, "");
  if (!isValidYear(year) || !raw) return;

  const [edition, viewer, policy] = await Promise.all([getWrappedEdition(year), currentUser(), currentPolicy()]);
  if (!canViewEdition(edition, viewer, policy.can("club.wrapped"))) return;

  const found = await getClaimTeaser(year, raw);
  if (found?.kind === "member" && !found.hidden) {
    redirect(`/wrapped/${year}/${encodeURIComponent(found.handle)}`);
  }
  redirect(`/wrapped/${year}/claim/${encodeURIComponent(raw)}`);
}
