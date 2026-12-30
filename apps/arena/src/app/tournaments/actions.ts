"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db, tournaments } from "@/db";
import { isTestUser, requireMember, requireUser } from "@/lib/auth";
import { currentPolicy, guardFeatureWrite, requireCapability } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { logAdmin } from "@/lib/admin";
import { notifyMany, resolveAudienceIds } from "@/lib/notify";
import { readNotifyOverrides } from "@/lib/notify-rules";
import { recordTestReaction } from "@/lib/test-accounts";
import {
  addBankProblem,
  cancelTournament,
  canCreateTournament,
  CREATOR_ROLES,
  createTournament,
  expandTournamentParticipantUserIds,
  forceMatchWinner,
  lockAndSeedTournament,
  randomizeTournamentOnsiteSeats,
  registerPlayer,
  removeBankProblem,
  respawnMatchDuel,
  setTournamentCreatorRoles,
  setTournamentPlayerTierOverride,
  spawnMatchDuel,
  spawnRoundDuels,
  updateTournamentSettings,
  withdrawPlayer,
  type CreatorRole,
} from "@/lib/tournaments";
import {
  normalizeParticipantMode,
  normalizeSeedBy,
  normalizeSeedingMode,
  normalizeSkillTier,
  type TournamentDifficulty,
  type TournamentFormat,
} from "@/lib/tournament-engine";
import { invalidateUnifiedContestsCache } from "@/lib/contests-unified";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue } from "@/lib/contests-unified-rules";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAIVE_DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

function uuidOrEmpty(v: FormDataEntryValue | null): string {
  const s = String(v ?? "").trim();
  return UUID_RE.test(s) ? s : "";
}

function intOrNull(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Parse datetime-local inputs as Asia/Amman (+03:00) so server UTC never shifts scheduled slots by 3 hours. */
function dateOrNull(v: FormDataEntryValue | null): Date | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const normalized = NAIVE_DT_RE.test(s) ? `${s}+03:00` : s;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

function flashUrl(path: string, msg: string, isError = false) {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${isError ? "err" : "ok"}=${encodeURIComponent(msg)}`;
}

async function requireTournamentManager(tournamentId: string) {
  if (!tournamentId) redirect(flashUrl("/tournaments", "Invalid tournament ID.", true));
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) redirect(flashUrl(`/tournaments/${tournamentId}`, write.error, true));
  const [user, policy] = await Promise.all([requireUser(), currentPolicy()]);
  const isStaff = policy.can("tournaments.manage");
  if (!isStaff) {
    const [t] = await db.select({ createdBy: tournaments.createdBy }).from(tournaments).where(eq(tournaments.id, tournamentId));
    if (!t || t.createdBy !== user.id) {
      redirect(flashUrl(`/tournaments/${tournamentId}`, "Only the bracket creator or a tournament manager can do that.", true));
    }
  }
  return { user, isStaff };
}

export async function saveCreatorRolesAction(form: FormData) {
  const { user: admin } = await requireCapability("tournaments.manage");
  const picked = form
    .getAll("roles")
    .map((v) => String(v))
    .filter((v): v is CreatorRole => (CREATOR_ROLES as readonly string[]).includes(v));
  if (isTestUser(admin)) {
    await recordTestReaction(admin, "admin", "tournament.permissions", `Update tournament creator roles: ${picked.join(",")}`, { picked });
    redirect(flashUrl("/tournaments", "[TEST MODE] Simulated updating tournament creator roles."));
  }
  const saved = await setTournamentCreatorRoles(picked);
  await logAdmin(admin, "tournament.permissions", "creators", saved.join(","));
  revalidatePath("/tournaments");
  redirect(flashUrl("/tournaments", "Updated who can create tournaments."));
}

export async function createTournamentAction(form: FormData) {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) redirect(flashUrl("/tournaments", write.error, true));
  const [user, policy] = await Promise.all([requireUser(), currentPolicy()]);
  const isStaff = policy.can("tournaments.manage");
  if (!isStaff && !(await canCreateTournament(user))) {
    redirect(flashUrl("/tournaments", "You don't have permission to create tournaments right now.", true));
  }
  const format: TournamentFormat = form.get("format") === "swiss" ? "swiss" : "knockout";
  const deliveryMode = normalizeDeliveryMode(form.get("deliveryMode"), "online");
  const venue = normalizeVenue(form.get("venue"), deliveryMode);
  const problemSource = normalizeProblemSource(form.get("problemSource"), "codeforces");
  const participantMode = normalizeParticipantMode(form.get("participantMode"));
  const seedingMode = normalizeSeedingMode(form.get("seedingMode"));
  const seedBy = normalizeSeedBy(form.get("seedBy"));
  const res = await createTournament(user.id, {
    title: String(form.get("title") ?? ""),
    description: String(form.get("description") ?? ""),
    format,
    maxPlayers: intOrNull(form.get("maxPlayers")) ?? 16,
    swissRounds: intOrNull(form.get("swissRounds")),
    minRating: intOrNull(form.get("minRating")),
    maxRating: intOrNull(form.get("maxRating")),
    allowUnrated: form.get("allowUnrated") === "on",
    matchDurationMin: intOrNull(form.get("matchDurationMin")) ?? 45,
    ratedDuels: form.get("ratedDuels") === "on",
    arenaRated: form.get("arenaRated") === "on",
    ideContestMode: form.get("ideContestMode") === "on",
    ideStrictMode: form.get("ideContestMode") === "on" && form.get("ideStrictMode") === "on",
    easyMaxRating: intOrNull(form.get("easyMaxRating")) ?? 1200,
    mediumMaxRating: intOrNull(form.get("mediumMaxRating")) ?? 1600,
    cfFallback: form.get("cfFallback") === "on",
    easyTargetRating: intOrNull(form.get("easyTargetRating")) ?? 900,
    mediumTargetRating: intOrNull(form.get("mediumTargetRating")) ?? 1300,
    hardTargetRating: intOrNull(form.get("hardTargetRating")) ?? 1700,
    regClosesAt: dateOrNull(form.get("regClosesAt")),
    startsAt: dateOrNull(form.get("startsAt")),
    roundIntervalMin: intOrNull(form.get("roundIntervalMin")) ?? 60,
    deliveryMode,
    venue,
    problemSource,
    participantMode,
    seedingMode,
    seedBy,
  });
  if (!res.ok) redirect(flashUrl("/tournaments?tab=create", res.error, true));
  const title = String(form.get("title") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  if (isStaff) {
    await logAdmin(user, "tournament.create", res.id, title);
  }
  const overrides = readNotifyOverrides(form);
  if (form.get("notifyMembers") === "on") {
    after(async () => {
      const ids = (await resolveAudienceIds("all")).filter((uid) => uid !== user.id);
      if (!ids.length) return;
      await notifyMany(ids, {
        category: "events",
        title: overrides.title ?? `New Tournament: ${title}`,
        body: overrides.body ?? (description || `Registration is now open for ${title} (${format}). Sign up on PXL Arena!`),
        discordText: overrides.discordText,
        emailTemplate: overrides.emailTemplate ?? "contest",
        emailBannerLabel: overrides.emailBannerLabel,
        emailCtaLabel: overrides.emailCtaLabel,
        url: `/tournaments/${res.id}`,
        actorId: user.id,
        dedupeKey: `tournament:new:${res.id}`,
      });
    });
  }
  invalidateUnifiedContestsCache();
  revalidatePath("/tournaments");
  revalidatePath("/contests");
  redirect(`/tournaments/${res.id}?tab=bank&ok=${encodeURIComponent("Bracket created! Add Easy, Medium & Hard problems for this bracket below.")}`);
}

export async function registerAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const teamId = uuidOrEmpty(form.get("teamId")) || null;
  if (!id) redirect(flashUrl("/tournaments", "Invalid tournament ID.", true));
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) redirect(flashUrl(`/tournaments/${id}`, write.error, true));
  const me = await requireMember();
  const res = await registerPlayer(id, me.id, teamId);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  trackServer(me.id, "tournament_registered", {}, { isTestAccount: Boolean(me.testExpiresAt) });
  redirect(flashUrl(`/tournaments/${id}`, teamId ? "Team registered! Your team will be seeded when the bracket locks." : "Registered! You will be auto-seeded when the bracket locks."));
}

export async function withdrawAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  if (!id) redirect(flashUrl("/tournaments", "Invalid tournament ID.", true));
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) redirect(flashUrl(`/tournaments/${id}`, write.error, true));
  const me = await requireMember();
  const res = await withdrawPlayer(id, me.id);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  redirect(flashUrl(`/tournaments/${id}`, "Withdrawn from tournament."));
}

export async function registerInlineAction(form: FormData): Promise<{ ok?: boolean; error?: string }> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { error: write.error };
  const me = await requireMember();
  const id = uuidOrEmpty(form.get("tournamentId"));
  const teamId = uuidOrEmpty(form.get("teamId")) || null;
  if (!id) return { error: "Invalid tournament ID." };
  const res = await registerPlayer(id, me.id, teamId);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  if (res.ok) {
    trackServer(me.id, "tournament_registered", {}, { isTestAccount: Boolean(me.testExpiresAt) });
  }
  return res.ok ? { ok: true } : { error: res.error };
}

export async function withdrawInlineAction(form: FormData): Promise<{ ok?: boolean; error?: string }> {
  const write = await guardFeatureWrite("tournaments");
  if (!write.ok) return { error: write.error };
  const me = await requireMember();
  const id = uuidOrEmpty(form.get("tournamentId"));
  if (!id) return { error: "Invalid tournament ID." };
  const res = await withdrawPlayer(id, me.id);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  return res.ok ? { ok: true } : { error: res.error };
}

export async function addProblemAction(form: FormData) {
  const tournamentId = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(tournamentId);
  const difficultyRaw = String(form.get("difficulty") ?? "medium");
  const difficulty: TournamentDifficulty =
    difficultyRaw === "easy" || difficultyRaw === "hard" ? difficultyRaw : "medium";
  const rawInput = String(form.get("problem") ?? "");
  const customName = String(form.get("name") ?? "").trim();
  const cfRating = intOrNull(form.get("cfRating"));
  const lines = rawInput
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const back = `/tournaments/${tournamentId}?tab=bank`;
  if (!lines.length) redirect(flashUrl(back, "Paste at least one Codeforces, Gym, or Group URL / ID.", true));

  let added = 0;
  const errors: string[] = [];
  for (const item of lines) {
    const res = await addBankProblem(manager.id, {
      tournamentId,
      rawUrlOrKey: item,
      difficulty,
      customName: lines.length === 1 ? customName : "",
      cfRating: lines.length === 1 ? cfRating : null,
    });
    if (res.ok) added++;
    else errors.push(res.error);
  }

  revalidatePath(`/tournaments/${tournamentId}`);
  revalidatePath("/tournaments");
  if (added === 0) redirect(flashUrl(back, errors[0] ?? "Could not add problems.", true));
  if (isStaff) await logAdmin(manager, "tournament.problem.add", tournamentId, `${difficulty} x${added}`);
  const msg = errors.length
    ? `Added ${added} ${difficulty.toUpperCase()} problem(s) (${errors.length} skipped: ${errors[0]})`
    : `Added ${added} ${difficulty.toUpperCase()} problem${added === 1 ? "" : "s"} to this bracket's bank.`;
  redirect(flashUrl(back, msg));
}

export async function removeProblemAction(form: FormData) {
  const tournamentId = uuidOrEmpty(form.get("tournamentId"));
  const problemId = uuidOrEmpty(form.get("problemId"));
  const { user: manager, isStaff } = await requireTournamentManager(tournamentId);
  const back = `/tournaments/${tournamentId}?tab=bank`;
  if (!problemId) redirect(flashUrl(back, "Invalid problem ID.", true));
  await removeBankProblem(tournamentId, problemId);
  if (isStaff) await logAdmin(manager, "tournament.problem.remove", tournamentId, problemId);
  revalidatePath(back);
  redirect(flashUrl(back, "Removed problem from bracket bank."));
}

export async function lockBracketAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  const res = await lockAndSeedTournament(id);
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.lock", id);
  after(async () => {
    const [[t], recipientIds] = await Promise.all([
      db.select({ title: tournaments.title }).from(tournaments).where(eq(tournaments.id, id)),
      expandTournamentParticipantUserIds(id),
    ]);
    if (!t || !recipientIds.length) return;
    await notifyMany(recipientIds, {
      category: "events",
      title: `Bracket locked & seeded: ${t.title}`,
      body: "Seeds and Round 1 matchups are live! Check your bracket on PXL Arena.",
      url: `/tournaments/${id}`,
      actorId: manager.id,
      skipRateLimit: true,
      dedupeKey: `tournament:locked:${id}`,
    });
  });
  redirect(flashUrl(`/tournaments/${id}`, "Bracket locked and seeded!"));
}

export async function spawnRoundAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  const round = intOrNull(form.get("round")) ?? 1;
  const res = await spawnRoundDuels(id, round);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.spawn_round", id, `round=${round} spawned=${res.spawned}`);
  const msg = res.errors.length
    ? `Spawned ${res.spawned} match(es), ${res.errors.length} failed: ${res.errors[0]}`
    : `Spawned ${res.spawned} Arena match${res.spawned === 1 ? "" : "es"} for Round ${round}!`;
  redirect(flashUrl(`/tournaments/${id}`, msg, res.spawned === 0 && res.errors.length > 0));
}

export async function spawnMatchAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const matchId = uuidOrEmpty(form.get("matchId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  if (!matchId) redirect(flashUrl(`/tournaments/${id}`, "Invalid match ID.", true));
  const res = await spawnMatchDuel(matchId, id);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.spawn_match", matchId, res.duelId);
  redirect(flashUrl(`/tournaments/${id}`, "Match spawned!"));
}

export async function respawnMatchAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const matchId = uuidOrEmpty(form.get("matchId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  if (!matchId) redirect(flashUrl(`/tournaments/${id}`, "Invalid match ID.", true));
  const res = await respawnMatchDuel(id, matchId);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.respawn_match", matchId, res.duelId);
  redirect(flashUrl(`/tournaments/${id}`, "Respawned match with a fresh problem."));
}

export async function forceWinnerAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const matchId = uuidOrEmpty(form.get("matchId"));
  const winnerId = uuidOrEmpty(form.get("winnerId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  if (!matchId || !winnerId) redirect(flashUrl(`/tournaments/${id}`, "Invalid match or player ID.", true));
  const res = await forceMatchWinner(id, matchId, winnerId);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(`/tournaments/${id}`, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.force_winner", matchId, winnerId);
  redirect(flashUrl(`/tournaments/${id}`, "Match winner recorded."));
}

export async function cancelTournamentAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  await cancelTournament(id);
  if (isStaff) await logAdmin(manager, "tournament.cancel", id);
  after(async () => {
    const [[t], recipientIds] = await Promise.all([
      db.select({ title: tournaments.title }).from(tournaments).where(eq(tournaments.id, id)),
      expandTournamentParticipantUserIds(id),
    ]);
    if (!t || !recipientIds.length) return;
    await notifyMany(recipientIds, {
      category: "events",
      title: `Tournament cancelled: ${t.title}`,
      body: `${t.title} has been cancelled by the organizer.`,
      url: `/tournaments/${id}`,
      actorId: manager.id,
      skipRateLimit: true,
      dedupeKey: `tournament:cancelled:${id}`,
    });
  });
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  redirect(flashUrl(`/tournaments/${id}`, "Tournament cancelled."));
}

export async function updateTournamentSettingsAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  const back = `/tournaments/${id}?tab=manage`;
  const rawSeeding = form.get("seedingMode");
  const seedingMode = rawSeeding != null ? normalizeSeedingMode(rawSeeding) : undefined;
  const rawSeedBy = form.get("seedBy");
  const seedBy = rawSeedBy != null ? normalizeSeedBy(rawSeedBy) : undefined;
  const problemRule = form.get("problemRule") === "round_escalating" ? "round_escalating" : "tier_matrix";
  const teamTierDerivation = form.get("teamTierDerivation") === "avg" ? "avg" : "max";
  const publicVisible = form.get("publicVisible") === "on";
  const res = await updateTournamentSettings(id, {
    seedingMode,
    seedBy,
    tierConfig: {
      easyLabel: String(form.get("easyLabel") ?? "").trim(),
      mediumLabel: String(form.get("mediumLabel") ?? "").trim(),
      hardLabel: String(form.get("hardLabel") ?? "").trim(),
      publicVisible,
      problemRule,
      teamTierDerivation,
    },
  });
  revalidatePath(`/tournaments/${id}`);
  revalidatePath("/tournaments");
  if (!res.ok) redirect(flashUrl(back, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.settings", id, `${res.seedingMode}/${res.seedBy}/${problemRule}`);
  redirect(flashUrl(back, "Saved tier labels, matching rules, and draw settings."));
}

export async function setPlayerTierOverrideAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const entryUserId = uuidOrEmpty(form.get("entryUserId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  const back = `/tournaments/${id}?tab=manage`;
  if (!entryUserId) redirect(flashUrl(back, "Invalid participant ID.", true));
  const tierOverride = normalizeSkillTier(form.get("tierOverride"));
  const res = await setTournamentPlayerTierOverride(id, entryUserId, tierOverride);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(back, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.tier_override", entryUserId, tierOverride ?? "auto");
  redirect(flashUrl(back, tierOverride ? `Updated participant tier override to ${tierOverride.toUpperCase()}.` : "Cleared tier override (back to Auto)."));
}

export async function randomizeSeatsAction(form: FormData) {
  const id = uuidOrEmpty(form.get("tournamentId"));
  const { user: manager, isStaff } = await requireTournamentManager(id);
  const back = `/tournaments/${id}?tab=manage`;
  const seatSpec = String(form.get("seatSpec") ?? "").trim();
  const stageSpec = String(form.get("stageSpec") ?? "").trim();
  const res = await randomizeTournamentOnsiteSeats(id, seatSpec, stageSpec);
  revalidatePath(`/tournaments/${id}`);
  if (!res.ok) redirect(flashUrl(back, res.error, true));
  if (isStaff) await logAdmin(manager, "tournament.randomize_seats", id, `players=${res.assignedPlayers} matches=${res.assignedMatches}`);
  redirect(flashUrl(back, `Randomized onsite seats for ${res.assignedPlayers} participant(s) across ${res.assignedMatches} match(es)!`));
}
