"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import {
  addLinkToVault,
  attachVaultProblemToTournament,
  canAccessProblemVault,
  deleteVaultProblem,
} from "@/lib/problem-vault";
import { normalizeVaultDifficulty } from "@/lib/problem-vault-rules";
import { guardFeatureWrite } from "@/lib/policy";
import { canManageTournament } from "@/lib/tournaments";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VaultActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function addVaultLinkAction(form: FormData): Promise<VaultActionResult> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  if (!(await canAccessProblemVault(user))) {
    return { ok: false, error: "You don't have permission to manage the Problem Vault." };
  }
  const rawLink = String(form.get("rawLink") ?? "").trim();
  const title = String(form.get("title") ?? "").trim();
  const difficulty = normalizeVaultDifficulty(form.get("difficulty"), "medium");
  const topics = String(form.get("topics") ?? "");
  const notes = String(form.get("notes") ?? "");
  const rawRating = String(form.get("cfRating") ?? "").trim();
  const cfRating = rawRating && Number.isFinite(Number(rawRating)) ? Math.max(0, Math.min(4000, Math.round(Number(rawRating)))) : null;

  const res = await addLinkToVault({
    rawLink,
    title: title || undefined,
    difficulty,
    topics,
    notes,
    cfRating,
    addedBy: user.id,
  });
  if (!res.ok) return res;
  revalidatePath("/contests/vault");
  return { ok: true, message: "Added problem to the vault." };
}

export async function deleteVaultProblemAction(form: FormData): Promise<void> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) redirect(`/contests/vault?err=${encodeURIComponent(write.error)}`);
  const user = await requireUser();
  if (!(await canAccessProblemVault(user))) redirect("/contests/vault");
  const id = String(form.get("vaultProblemId") ?? "").trim();
  if (!UUID_RE.test(id)) redirect("/contests/vault");
  const res = await deleteVaultProblem(id, user);
  revalidatePath("/contests/vault");
  if (!res.ok) redirect(`/contests/vault?err=${encodeURIComponent(res.error)}`);
}

export async function attachVaultProblemAction(form: FormData): Promise<VaultActionResult> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  if (!(await canAccessProblemVault(user))) {
    return { ok: false, error: "Only staff with Problem Vault access can attach vault problems." };
  }
  const tournamentId = String(form.get("tournamentId") ?? "").trim();
  const vaultProblemId = String(form.get("vaultProblemId") ?? "").trim();
  if (!UUID_RE.test(tournamentId) || !UUID_RE.test(vaultProblemId)) {
    return { ok: false, error: "Invalid tournament or problem ID." };
  }
  if (!(await canManageTournament(tournamentId, user))) {
    return { ok: false, error: "Only the bracket creator or a tournament manager can edit this problem bank." };
  }
  const difficultyOverride = normalizeVaultDifficulty(form.get("difficulty"), "medium");
  const res = await attachVaultProblemToTournament({
    tournamentId,
    vaultProblemId,
    difficultyOverride,
    addedBy: user.id,
  });
  if (!res.ok) return res;
  revalidatePath(`/tournaments/${tournamentId}`);
  revalidatePath("/contests/vault");
  return { ok: true, message: "Added problem from vault to bracket bank." };
}
