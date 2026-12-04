"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { GOAL_PLEDGES } from "@/lib/wrapped-archetypes";
import { getClaimTeaser, getOrBuildPersonalWrapped, updateWrappedPreferences } from "@/lib/wrapped";

export type WrappedActionState = { ok?: string; error?: string } | undefined;

export async function saveGoalPledgeAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const pledge = String(fd.get("pledge") ?? "").trim().slice(0, 120);
  if (!Number.isInteger(year)) return { error: "Invalid year." };
  const valid = pledge === "" || (GOAL_PLEDGES as readonly string[]).includes(pledge) || pledge.length >= 3;
  if (!valid) return { error: "Pick a goal or type at least 3 characters." };

  await updateWrappedPreferences(year, me.id, { goalPledge: pledge || null });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: pledge ? `Saved your ${year + 1} goal pledge!` : "Cleared goal pledge." };
}

export async function toggleWrappedPublicAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const me = await requireMember();
  const year = Number(fd.get("year"));
  const nextPublic = fd.get("isPublic") === "1";
  if (!Number.isInteger(year)) return { error: "Invalid year." };

  await updateWrappedPreferences(year, me.id, { isPublic: nextPublic });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return {
    ok: nextPublic
      ? "Your Rewind & Trading Card are now shareable via link!"
      : "Your Rewind is now private (only visible to you).",
  };
}

export async function refreshMyWrappedAction(_prev: WrappedActionState, fd: FormData): Promise<WrappedActionState> {
  const me = await requireMember();
  const year = Number(fd.get("year"));
  if (!Number.isInteger(year)) return { error: "Invalid year." };

  await getOrBuildPersonalWrapped(year, me.id, { forceRebuild: true, allowOnDemandCf: true });
  revalidatePath(`/wrapped/${year}/${me.cfHandle}`);
  return { ok: "Refreshed your PXL Rewind with the latest Codeforces, Arena & Discord data!" };
}

export async function lookupWrappedHandleAction(fd: FormData) {
  const year = Number(fd.get("year"));
  const raw = String(fd.get("handle") ?? "").trim().replace(/^@/, "");
  if (!Number.isInteger(year) || !raw) return;

  const found = await getClaimTeaser(year, raw);
  if (found?.kind === "member" && !found.hidden) {
    redirect(`/wrapped/${year}/${encodeURIComponent(found.handle)}`);
  }
  redirect(`/wrapped/${year}/claim/${encodeURIComponent(raw)}`);
}
