"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import { submitTournamentMatchCode } from "@/lib/problem-vault";
import { canManageTournament, forceMatchWinner } from "@/lib/tournaments";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MatchActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function submitMatchCodeAction(form: FormData): Promise<MatchActionResult> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const tournamentId = String(form.get("tournamentId") ?? "").trim();
  const matchId = String(form.get("matchId") ?? "").trim();
  if (!UUID_RE.test(tournamentId) || !UUID_RE.test(matchId)) {
    return { ok: false, error: "Invalid match ID." };
  }
  const rawLang = String(form.get("language") ?? "cpp");
  const language: "cpp" | "java" | "python" =
    rawLang === "java" || rawLang === "python" ? rawLang : "cpp";
  const sourceCode = String(form.get("sourceCode") ?? "");

  const res = await submitTournamentMatchCode({
    tournamentId,
    matchId,
    userId: user.id,
    language,
    sourceCode,
  });
  if (!res.ok) return res;
  revalidatePath(`/tournaments/${tournamentId}/match/${matchId}`);
  return { ok: true, message: "Submitted to PXL Worker for judging." };
}

export async function declareMatchWinnerAction(form: FormData): Promise<MatchActionResult> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const tournamentId = String(form.get("tournamentId") ?? "").trim();
  const matchId = String(form.get("matchId") ?? "").trim();
  const winnerId = String(form.get("winnerId") ?? "").trim();
  if (!UUID_RE.test(tournamentId) || !UUID_RE.test(matchId) || !UUID_RE.test(winnerId)) {
    return { ok: false, error: "Invalid match or winner ID." };
  }
  if (!(await canManageTournament(tournamentId, user))) {
    return { ok: false, error: "Only the tournament organizer can record manual winners." };
  }
  // forceMatchWinner validates that matchId belongs to tournamentId and winnerId is playerA or playerB.
  const res = await forceMatchWinner(tournamentId, matchId, winnerId);
  if (!res.ok) return res;
  revalidatePath(`/tournaments/${tournamentId}`);
  revalidatePath(`/tournaments/${tournamentId}/match/${matchId}`);
  return { ok: true, message: "Match winner recorded and bracket updated." };
}
