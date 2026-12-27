import "server-only";
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  db,
  duelEvents,
  duels,
  problems,
  problemTries,
  semesters,
  solves,
  tournamentMatches,
  tournamentPlayers,
  tournamentProblems,
  tournaments,
  trackTrainers,
  users,
} from "@/db";
import { evaluateBadges } from "./badges";
import { bustTag, cached } from "./cache";
import * as cf from "./cf";
import { notifyMany } from "./notify";
import { hasCapabilityByUserId } from "./policy";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue } from "./contests-unified-rules";
import {
  notifyTournamentFinished,
  notifyTournamentOpen,
  notifyTournamentRoundLive,
  notifyTournamentStarted,
  SITE,
} from "./discord";
import { spawnTournamentDuel } from "./duels";
import { normalProblem } from "./filters";
import { getKv, setKv } from "./kv";
import { isCurrentHead } from "./semesters";
import { syncProblems } from "./sync";
import {
  buildKnockoutBracket,
  checkEligibility,
  computeSwissStandings,
  pairSwissRound,
  parseTournamentProblemInput,
  pickDifficultyForMatch,
  roundLabel,
  seedPlayers,
  type TournamentDifficulty,
  type TournamentFormat,
} from "./tournament-engine";
import {
  parseVaultOrTournamentProblemLink,
  type VaultJudgingMode,
  type VaultSourceKind,
} from "./problem-vault-rules";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const CREATOR_ROLES = ["committee", "training_managers", "members"] as const;
export type CreatorRole = (typeof CREATOR_ROLES)[number];
const CREATOR_ROLES_KV = "tournaments:creator_roles";

/** Who admins currently allow to create tournaments (committee is always included). */
export async function getTournamentCreatorRoles(): Promise<CreatorRole[]> {
  const raw = await getKv(CREATOR_ROLES_KV);
  if (!raw) return ["committee"];
  try {
    const parsed = JSON.parse(raw) as string[];
    const valid = parsed.filter((r): r is CreatorRole => (CREATOR_ROLES as readonly string[]).includes(r));
    return valid.includes("committee") ? valid : ["committee", ...valid];
  } catch {
    return ["committee"];
  }
}

export async function setTournamentCreatorRoles(roles: CreatorRole[]): Promise<CreatorRole[]> {
  const set = new Set<CreatorRole>(["committee"]);
  for (const r of roles) {
    if ((CREATOR_ROLES as readonly string[]).includes(r)) set.add(r);
  }
  const next = [...set];
  await setKv(CREATOR_ROLES_KV, JSON.stringify(next));
  return next;
}

export async function canCreateTournament(
  user: { id: string; isAdmin: boolean; cfHandle: string | null } | null,
): Promise<boolean> {
  if (!user) return false;
  if (await hasCapabilityByUserId(user, "tournaments.manage")) return true;
  const roles = await getTournamentCreatorRoles();
  if (roles.includes("members") && Boolean(user.cfHandle)) return true;
  if (roles.includes("training_managers")) {
    if (await isCurrentHead(user.id)) return true;
    const [cur] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true)).limit(1);
    if (cur) {
      const [trainer] = await db
        .select({ u: trackTrainers.userId })
        .from(trackTrainers)
        .where(and(eq(trackTrainers.semesterId, cur.id), eq(trackTrainers.userId, user.id)))
        .limit(1);
      if (trainer) return true;
    }
  }
  return false;
}

export async function canManageTournament(
  tournamentId: string,
  user: { id: string; isAdmin: boolean } | null,
): Promise<boolean> {
  if (!user) return false;
  if (await hasCapabilityByUserId(user, "tournaments.manage")) return true;
  const [t] = await db.select({ createdBy: tournaments.createdBy }).from(tournaments).where(eq(tournaments.id, tournamentId));
  return Boolean(t && t.createdBy === user.id);
}

/** Lightweight title lookup for page metadata. */
export async function getTournamentTitle(id: string): Promise<string | null> {
  const [row] = await db.select({ title: tournaments.title }).from(tournaments).where(eq(tournaments.id, id)).limit(1);
  return row?.title ?? null;
}

export type TournamentBanner = {
  tone: "live" | "open" | "champion";
  icon: string;
  text: string;
  href: string;
  cta: string;
};

/**
 * Site-wide banner for active tournaments (live brackets, open registration,
 * or a freshly crowned champion within the last 24 hours).
 */
export const activeTournamentBanner = cached(
  async (): Promise<TournamentBanner | null> => {
    const active = await db
      .select({
        id: tournaments.id,
        title: tournaments.title,
        status: tournaments.status,
        format: tournaments.format,
        maxRating: tournaments.maxRating,
        currentRound: tournaments.currentRound,
        totalRounds: tournaments.totalRounds,
      })
      .from(tournaments)
      .where(or(eq(tournaments.status, "running"), eq(tournaments.status, "registration")))
      .orderBy(desc(tournaments.createdAt))
      .limit(4);

    const running = active.filter((t) => t.status === "running");
    if (running.length === 1) {
      const t = running[0];
      return {
        tone: "live",
        icon: "🔥",
        text: `LIVE TOURNAMENT: ${t.title} — Round ${t.currentRound}/${t.totalRounds || "?"} is underway!`,
        href: `/tournaments/${t.id}`,
        cta: "LIVE TREE ▶",
      };
    }
    if (running.length > 1) {
      return {
        tone: "live",
        icon: "🔥",
        text: `${running.length} TOURNAMENTS LIVE NOW: ${running.map((t) => t.title).join(" · ")}`,
        href: "/tournaments",
        cta: "WATCH LIVE ▶",
      };
    }

    const open = active.filter((t) => t.status === "registration");
    if (open.length === 1) {
      const t = open[0];
      const gate = t.maxRating != null ? ` (≤ ${t.maxRating})` : "";
      return {
        tone: "open",
        icon: "🏆",
        text: `TOURNAMENT REGISTRATION OPEN: ${t.title}${gate} — join the lobby!`,
        href: `/tournaments/${t.id}`,
        cta: "JOIN LOBBY ▶",
      };
    }
    if (open.length > 1) {
      return {
        tone: "open",
        icon: "🏆",
        text: `${open.length} TOURNAMENTS OPEN FOR REGISTRATION: ${open.map((t) => t.title).join(" + ")}`,
        href: "/tournaments",
        cta: "VIEW BRACKETS ▶",
      };
    }

    // Freshly finished champion in the last 24 hours.
    const [recent] = await db
      .select({
        id: tournaments.id,
        title: tournaments.title,
        winnerHandle: users.cfHandle,
      })
      .from(tournaments)
      .leftJoin(users, eq(users.id, tournaments.winnerId))
      .where(
        and(
          eq(tournaments.status, "finished"),
          sql`${tournaments.createdAt} > now() - interval '7 days'`,
          sql`exists (select 1 from ${tournamentMatches} m where m.tournament_id = ${tournaments.id} and m.status = 'finished' and m.created_at > now() - interval '24 hours')`,
        ),
      )
      .orderBy(desc(tournaments.createdAt))
      .limit(1);

    if (recent?.winnerHandle) {
      return {
        tone: "champion",
        icon: "🏆",
        text: `${recent.winnerHandle} won ${recent.title}!`,
        href: `/tournaments/${recent.id}`,
        cta: "VIEW BRACKET ▶",
      };
    }

    return null;
  },
  ["arena:tournament-banner"],
  { revalidate: 60, tags: ["tournaments"] },
);

/** Process any immediately due tournament slot; future slots are picked up by /api/cron/reminders. */
async function startScheduler(tournamentId: string) {
  try {
    await processDueTournamentSlots(tournamentId);
  } catch (e) {
    console.warn("[tournaments] slot check skipped:", (e as Error).message);
  }
}

export type CreateTournamentInput = {
  title: string;
  description?: string;
  format: TournamentFormat;
  maxPlayers: number;
  swissRounds?: number | null;
  minRating?: number | null;
  maxRating?: number | null;
  allowUnrated?: boolean;
  matchDurationMin?: number;
  ratedDuels?: boolean;
  arenaRated?: boolean;
  ideContestMode?: boolean;
  ideStrictMode?: boolean;
  easyMaxRating?: number;
  mediumMaxRating?: number;
  cfFallback?: boolean;
  easyTargetRating?: number;
  mediumTargetRating?: number;
  hardTargetRating?: number;
  regClosesAt?: Date | null;
  startsAt?: Date | null;
  roundIntervalMin?: number;
  deliveryMode?: "online" | "onsite" | "hybrid";
  venue?: string | null;
  problemSource?: "polygon" | "codeforces" | "links" | "mixed";
};

export async function createTournament(creatorId: string, input: CreateTournamentInput): Promise<Result<{ id: string }>> {
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Title is required." };
  if (title.length > 120) return { ok: false, error: "Title must be 120 characters or fewer." };
  const description = (input.description ?? "").trim().slice(0, 500);
  const maxPlayers = Math.min(32, Math.max(4, Math.floor(input.maxPlayers || 16)));
  const minRating = input.minRating != null ? Math.max(0, Math.min(3500, input.minRating)) : null;
  const maxRating = input.maxRating != null ? Math.max(0, Math.min(3500, input.maxRating)) : null;
  if (minRating != null && maxRating != null && minRating > maxRating) {
    return { ok: false, error: "Min rating cannot be greater than Max rating." };
  }
  const easyMax = input.easyMaxRating ?? 1200;
  const medMax = Math.max(easyMax + 100, input.mediumMaxRating ?? 1600);
  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);
  const deliveryMode = normalizeDeliveryMode(input.deliveryMode, "online");

  const [created] = await db
    .insert(tournaments)
    .values({
      title,
      description,
      format: input.format,
      status: "registration",
      maxPlayers,
      swissRounds: input.format === "swiss" ? Math.min(7, Math.max(2, input.swissRounds ?? 4)) : null,
      minRating,
      maxRating,
      allowUnrated: input.allowUnrated ?? true,
      matchDurationMin: Math.min(120, Math.max(15, input.matchDurationMin ?? 45)),
      ratedDuels: input.ratedDuels ?? false,
      arenaRated: input.arenaRated ?? false,
      ideContestMode,
      ideStrictMode,
      easyMaxRating: easyMax,
      mediumMaxRating: medMax,
      cfFallback: input.cfFallback ?? true,
      easyTargetRating: input.easyTargetRating ?? 900,
      mediumTargetRating: input.mediumTargetRating ?? 1300,
      hardTargetRating: input.hardTargetRating ?? 1700,
      regClosesAt: input.regClosesAt ?? null,
      startsAt: input.startsAt ?? null,
      roundIntervalMin: Math.min(1440, Math.max(20, input.roundIntervalMin ?? 60)),
      deliveryMode,
      venue: normalizeVenue(input.venue, deliveryMode),
      problemSource: normalizeProblemSource(input.problemSource, "codeforces"),
      createdBy: creatorId,
    })
    .returning();

  bustTag("tournaments");
  await startScheduler(created.id);
  await notifyTournamentOpen(created).catch((e) => console.error("[tournaments] discord open failed", e));
  return { ok: true, id: created.id };
}

export async function listTournaments() {
  const rows = await db
    .select({
      tournament: tournaments,
      winnerHandle: users.cfHandle,
    })
    .from(tournaments)
    .leftJoin(users, eq(users.id, tournaments.winnerId))
    .orderBy(desc(tournaments.createdAt))
    .limit(50);

  const ids = rows.map((r) => r.tournament.id);
  const [counts, poolCounts] = ids.length
    ? await Promise.all([
        db
          .select({ tournamentId: tournamentPlayers.tournamentId, n: sql<number>`count(*)::int` })
          .from(tournamentPlayers)
          .where(inArray(tournamentPlayers.tournamentId, ids))
          .groupBy(tournamentPlayers.tournamentId),
        db
          .select({
            tournamentId: tournamentProblems.tournamentId,
            difficulty: tournamentProblems.difficulty,
            n: sql<number>`count(*)::int`,
          })
          .from(tournamentProblems)
          .where(inArray(tournamentProblems.tournamentId, ids))
          .groupBy(tournamentProblems.tournamentId, tournamentProblems.difficulty),
      ])
    : [[], []];

  const playerCountById = new Map(counts.map((c) => [c.tournamentId, c.n]));
  const poolById = new Map<string, { easy: number; medium: number; hard: number }>();
  for (const p of poolCounts) {
    if (!p.tournamentId) continue;
    const cur = poolById.get(p.tournamentId) ?? { easy: 0, medium: 0, hard: 0 };
    cur[p.difficulty] = p.n;
    poolById.set(p.tournamentId, cur);
  }

  return rows.map((r) => ({
    ...r.tournament,
    winnerHandle: r.winnerHandle,
    playerCount: playerCountById.get(r.tournament.id) ?? 0,
    pool: poolById.get(r.tournament.id) ?? { easy: 0, medium: 0, hard: 0 },
  }));
}

// ---------------------------------------------------------------------------
// Registration (serialized per tournament so maxPlayers can never be exceeded)
// ---------------------------------------------------------------------------

export async function registerPlayer(tournamentId: string, userId: string): Promise<Result> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !u.cfHandle) return { ok: false, error: "Link your Codeforces handle first." };

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`treg:${tournamentId}`}))`);
    const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId));
    if (!t) return { ok: false as const, error: "Tournament not found." };
    if (t.status !== "registration") return { ok: false as const, error: "Registration is closed." };

    const now = new Date();
    if (t.regClosesAt && now > t.regClosesAt) return { ok: false as const, error: "Registration window has closed." };

    const elig = checkEligibility(u, t);
    if (!elig.ok) return { ok: false as const, error: elig.reason };

    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tournamentPlayers)
      .where(eq(tournamentPlayers.tournamentId, tournamentId));
    if (n >= t.maxPlayers) return { ok: false as const, error: "This bracket is full." };

    await tx
      .insert(tournamentPlayers)
      .values({
        tournamentId,
        userId,
        ratingAtReg: u.cfRating ?? 0,
      })
      .onConflictDoNothing();
    return { ok: true as const };
  });
}

export async function withdrawPlayer(tournamentId: string, userId: string): Promise<Result> {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId));
  if (!t) return { ok: false, error: "Tournament not found." };
  if (t.status !== "registration") return { ok: false, error: "You can only withdraw before the bracket is locked." };
  await db
    .delete(tournamentPlayers)
    .where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.userId, userId)));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Per-Bracket Problem Bank (Easy / Medium / Hard; CF, Gym, or Group/Polygon)
// ---------------------------------------------------------------------------

export async function addBankProblem(
  managerId: string,
  input: {
    tournamentId: string;
    rawUrlOrKey: string;
    difficulty: TournamentDifficulty;
    customName?: string;
    cfRating?: number | null;
  },
): Promise<Result<{ id: string }>> {
  const parsed = parseVaultOrTournamentProblemLink(input.rawUrlOrKey);
  if (!parsed) {
    return {
      ok: false,
      error: "Paste a Codeforces problemset/Gym/Group URL (or ID like 1950C) or a public https:// problem link.",
    };
  }

  let problemName = (input.customName ?? "").trim();
  let cfRating = input.cfRating ?? null;
  if (parsed.kind === "codeforces" && parsed.contestId < 100000 && !parsed.groupCode) {
    const [known] = await db.select().from(problems).where(eq(problems.key, parsed.problemKey));
    if (known) {
      if (!problemName) problemName = known.name;
      if (cfRating == null) cfRating = known.rating ?? null;
    }
  }
  if (!problemName) problemName = parsed.suggestedTitle;

  const [existing] = await db
    .select({ id: tournamentProblems.id })
    .from(tournamentProblems)
    .where(and(eq(tournamentProblems.tournamentId, input.tournamentId), eq(tournamentProblems.problemKey, parsed.problemKey)))
    .limit(1);
  if (existing) return { ok: false, error: `${parsed.problemKey} is already in this bracket's bank.` };

  const [row] = await db
    .insert(tournamentProblems)
    .values({
      tournamentId: input.tournamentId,
      sourceKind: parsed.kind,
      judgingMode: parsed.judgingMode,
      problemKey: parsed.problemKey,
      problemName,
      problemUrl: parsed.problemUrl,
      contestId: parsed.contestId,
      problemIndex: parsed.problemIndex,
      groupCode: parsed.groupCode,
      difficulty: input.difficulty,
      cfRating,
      addedBy: managerId,
    })
    .returning({ id: tournamentProblems.id });
  return { ok: true, id: row.id };
}

export async function removeBankProblem(tournamentId: string, problemId: string): Promise<Result> {
  await db
    .delete(tournamentProblems)
    .where(and(eq(tournamentProblems.id, problemId), eq(tournamentProblems.tournamentId, tournamentId)));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Lock, Auto-Seed, and Generate Bracket / Round 1 (atomic transition)
// ---------------------------------------------------------------------------

export async function lockAndSeedTournament(tournamentId: string): Promise<Result> {
  let discordPayload: { title: string; format: TournamentFormat; playerCount: number; matchups: string[] } | null = null;

  const res = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tlock:${tournamentId}`}))`);
    const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId));
    if (!t) return { ok: false as const, error: "Tournament not found." };
    if (t.status !== "registration" && t.status !== "draft") {
      return { ok: false as const, error: "Tournament is already running or finished." };
    }

    const regRows = await tx
      .select({
        userId: tournamentPlayers.userId,
        registeredAt: tournamentPlayers.registeredAt,
        cfRating: users.cfRating,
        cfHandle: users.cfHandle,
      })
      .from(tournamentPlayers)
      .innerJoin(users, eq(users.id, tournamentPlayers.userId))
      .where(eq(tournamentPlayers.tournamentId, tournamentId));

    if (regRows.length < 2) return { ok: false as const, error: "Need at least 2 registered players to start." };

    const seeded = seedPlayers(
      regRows.map((r) => ({ userId: r.userId, rating: r.cfRating, registeredAt: r.registeredAt })),
    );
    const handleById = new Map(regRows.map((r) => [r.userId, r.cfHandle ?? "unknown"]));
    const seedById = new Map(seeded.map((s) => [s.userId, s.seed]));
    const baseStart = t.startsAt && t.startsAt > new Date() ? t.startsAt : new Date(Date.now() + 2 * 60_000);
    const slotTime = (round: number) => new Date(baseStart.getTime() + (round - 1) * t.roundIntervalMin * 60_000);

    // Atomically claim the status transition before inserting any matches.
    const claimed = await tx
      .update(tournaments)
      .set({ status: "running", currentRound: 1, startsAt: baseStart })
      .where(and(eq(tournaments.id, tournamentId), or(eq(tournaments.status, "registration"), eq(tournaments.status, "draft"))))
      .returning({ id: tournaments.id });
    if (!claimed.length) return { ok: false as const, error: "Tournament is already running or finished." };

    for (const s of seeded) {
      await tx
        .update(tournamentPlayers)
        .set({ seed: s.seed, ratingAtReg: s.effectiveRating })
        .where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.userId, s.userId)));
    }

    let totalRounds = 0;
    let round1Matchups: string[] = [];

    if (t.format === "knockout") {
      const bracket = buildKnockoutBracket(seeded);
      totalRounds = bracket.totalRounds;

      const idByKey = new Map<string, string>();
      for (let r = totalRounds; r >= 1; r--) {
        const roundMatches = bracket.matches.filter((m) => m.round === r);
        for (const m of roundMatches) {
          const nextMatchId =
            m.nextRound != null && m.nextSlotIndex != null ? idByKey.get(`${m.nextRound}:${m.nextSlotIndex}`) ?? null : null;
          const [inserted] = await tx
            .insert(tournamentMatches)
            .values({
              tournamentId,
              round: m.round,
              slot: m.slot,
              playerAId: m.playerAId,
              playerBId: m.playerBId,
              winnerId: m.winnerId,
              status: m.status,
              scheduledAt: slotTime(m.round),
              nextMatchId,
              nextSlot: m.nextSide,
            })
            .returning({ id: tournamentMatches.id });
          idByKey.set(`${m.round}:${m.slot}`, inserted.id);
        }
      }

      round1Matchups = bracket.matches
        .filter((m) => m.round === 1 && (m.playerAId || m.playerBId))
        .map((m) => {
          const a = m.playerAId ? `#${seedById.get(m.playerAId)} **${handleById.get(m.playerAId)}**` : "BYE";
          const b = m.playerBId ? `#${seedById.get(m.playerBId)} **${handleById.get(m.playerBId)}**` : "BYE";
          return `${a} vs ${b}`;
        });
    } else {
      totalRounds = t.swissRounds ?? Math.min(5, Math.max(2, Math.ceil(Math.log2(seeded.length))));
      const pairings = pairSwissRound(
        seeded.map((s) => ({ userId: s.userId, seed: s.seed, points: 0, buchholz: 0 })),
        [],
      );
      for (const p of pairings) {
        const isBye = p.playerBId == null;
        await tx.insert(tournamentMatches).values({
          tournamentId,
          round: 1,
          slot: p.slot,
          playerAId: p.playerAId,
          playerBId: p.playerBId,
          winnerId: isBye ? p.playerAId : null,
          status: isBye ? "bye" : "scheduled",
          scheduledAt: slotTime(1),
        });
        if (isBye) {
          await tx
            .update(tournamentPlayers)
            .set({ points: 2 })
            .where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.userId, p.playerAId)));
        }
      }
      round1Matchups = pairings.map((p) => {
        const a = `#${seedById.get(p.playerAId)} **${handleById.get(p.playerAId)}**`;
        const b = p.playerBId ? `#${seedById.get(p.playerBId)} **${handleById.get(p.playerBId)}**` : "BYE (+1 pt)";
        return `${a} vs ${b}`;
      });
    }

    await tx.update(tournaments).set({ totalRounds }).where(eq(tournaments.id, tournamentId));
    discordPayload = { title: t.title, format: t.format, playerCount: seeded.length, matchups: round1Matchups };
    return {
      ok: true as const,
      contestMeta: t.ideContestMode
        ? {
            title: `Tournament: ${t.title}`,
            createdById: t.createdBy,
            strictMode: t.ideStrictMode,
            startsAt: baseStart,
            durationMinutes: Math.min(1440, Math.max(60, totalRounds * t.roundIntervalMin + t.matchDurationMin)),
          }
        : null,
    };
  });

  if (!res.ok) return res;
  bustTag("tournaments");
  if (res.contestMeta) {
    const { createContestSession } = await import("./ide-contest");
    await createContestSession({
      title: res.contestMeta.title,
      createdById: res.contestMeta.createdById,
      scope: "tournament",
      targetTournamentId: tournamentId,
      strictMode: res.contestMeta.strictMode,
      startsAt: res.contestMeta.startsAt,
      durationMinutes: res.contestMeta.durationMinutes,
    }).catch((e) => console.error("[tournaments] contest mode creation failed", e));
  }
  await startScheduler(tournamentId);
  if (discordPayload) {
    const p = discordPayload as { title: string; format: TournamentFormat; playerCount: number; matchups: string[] };
    await notifyTournamentStarted({ id: tournamentId, ...p }).catch((e) =>
      console.error("[tournaments] discord start failed", e),
    );
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Adaptive Problem Picking & Atomic Duel Spawning
// ---------------------------------------------------------------------------

async function attemptedInDb(userIds: string[]): Promise<Set<string>> {
  const [sRows, tRows] = await Promise.all([
    db.select({ key: solves.problemKey }).from(solves).where(inArray(solves.userId, userIds)),
    db.select({ key: problemTries.problemKey }).from(problemTries).where(inArray(problemTries.userId, userIds)),
  ]);
  const set = new Set<string>();
  for (const r of sRows) set.add(r.key);
  for (const r of tRows) set.add(r.key);
  return set;
}

type PickedProblem = {
  bankId: string | null;
  sourceKind: VaultSourceKind;
  judgingMode: VaultJudgingMode;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  problemUrl: string;
  difficulty: TournamentDifficulty;
  targetRating: number;
};

async function pickProblemForMatch(
  t: typeof tournaments.$inferSelect,
  playerA: { userId: string; ratingAtReg: number },
  playerB: { userId: string; ratingAtReg: number },
): Promise<PickedProblem | null> {
  const difficulty = pickDifficultyForMatch(playerA.ratingAtReg, playerB.ratingAtReg, {
    easyMaxRating: t.easyMaxRating,
    mediumMaxRating: t.mediumMaxRating,
  });
  const targetRating =
    difficulty === "easy" ? t.easyTargetRating : difficulty === "medium" ? t.mediumTargetRating : t.hardTargetRating;
  const tried = await attemptedInDb([playerA.userId, playerB.userId]);
  const playerIds = new Set([playerA.userId, playerB.userId]);

  const poolRows = await db
    .select()
    .from(tournamentProblems)
    .where(
      and(
        eq(tournamentProblems.tournamentId, t.id),
        eq(tournamentProblems.difficulty, difficulty),
        isNull(tournamentProblems.usedInMatchId),
      ),
    )
    .orderBy(sql`random()`);

  const freshPool = poolRows.find(
    (p) =>
      (!p.addedBy || !playerIds.has(p.addedBy)) &&
      (p.sourceKind !== "codeforces" || p.groupCode != null || !tried.has(p.problemKey)),
  );
  if (freshPool) {
    return {
      bankId: freshPool.id,
      sourceKind: freshPool.sourceKind,
      judgingMode: freshPool.judgingMode,
      problemKey: freshPool.problemKey,
      problemName: freshPool.problemName,
      problemRating: freshPool.cfRating,
      problemUrl: freshPool.problemUrl,
      difficulty,
      targetRating,
    };
  }

  if (!t.cfFallback) return null;
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(problems);
  if (!n) await syncProblems().catch(() => {});

  const candidates = await db
    .select()
    .from(problems)
    .where(and(eq(problems.rating, targetRating), normalProblem))
    .orderBy(sql`random()`)
    .limit(150);
  const picked = candidates.find((p) => !tried.has(p.key));
  if (!picked) return null;
  return {
    bankId: null,
    sourceKind: "codeforces",
    judgingMode: "cf_poll",
    problemKey: picked.key,
    problemName: picked.name,
    problemRating: picked.rating ?? targetRating,
    problemUrl: cf.problemUrl(picked.key),
    difficulty,
    targetRating,
  };
}

export async function spawnMatchDuel(matchId: string, expectedTournamentId?: string): Promise<Result<{ duelId: string | null }>> {
  // Serialize per match so concurrent triggers can never double-spawn or share a curated problem.
  const precheck = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tmatch:${matchId}`}))`);
    const where = expectedTournamentId
      ? and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, expectedTournamentId))
      : eq(tournamentMatches.id, matchId);
    const [m] = await tx.select().from(tournamentMatches).where(where);
    if (!m) return { ok: false as const, error: "Match not found." };
    if (!m.playerAId || !m.playerBId) return { ok: false as const, error: "Both players must be set before spawning a match." };
    if (m.status === "live" && (m.duelId || m.tournamentProblemId)) {
      return { ok: true as const, alreadyLive: true as const, alreadyDuelId: m.duelId };
    }
    if (m.status === "finished" || m.status === "bye" || m.status === "cancelled") {
      return { ok: false as const, error: "This match is already closed." };
    }
    return { ok: true as const, match: m };
  });

  if (!precheck.ok) return precheck;
  if ("alreadyLive" in precheck && precheck.alreadyLive) return { ok: true, duelId: precheck.alreadyDuelId ?? null };

  const m = precheck.match!;
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, m.tournamentId));
  if (!t) return { ok: false, error: "Tournament not found." };

  const regPlayers = await db
    .select()
    .from(tournamentPlayers)
    .where(and(eq(tournamentPlayers.tournamentId, t.id), inArray(tournamentPlayers.userId, [m.playerAId!, m.playerBId!])));
  const pA = regPlayers.find((p) => p.userId === m.playerAId) ?? { userId: m.playerAId!, ratingAtReg: 800 };
  const pB = regPlayers.find((p) => p.userId === m.playerBId) ?? { userId: m.playerBId!, ratingAtReg: 800 };

  const picked = await pickProblemForMatch(t, pA, pB);
  if (!picked) {
    return { ok: false, error: "No fresh problem available in this bracket's bank for this match's difficulty tier." };
  }

  // Atomically claim the match & curated problem before inserting the duel or opening native match room.
  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tmatch:${matchId}`}))`);
    const [freshMatch] = await tx.select().from(tournamentMatches).where(eq(tournamentMatches.id, matchId));
    if (!freshMatch) return { ok: false as const, error: "Match not found." };
    if (freshMatch.status === "live" && (freshMatch.duelId || freshMatch.tournamentProblemId)) {
      return { ok: true as const, duelId: freshMatch.duelId ?? null, already: true as const, isNativeRoom: !freshMatch.duelId };
    }

    if (picked.bankId) {
      const claimedProblem = await tx
        .update(tournamentProblems)
        .set({ usedInMatchId: m.id })
        .where(and(eq(tournamentProblems.id, picked.bankId), isNull(tournamentProblems.usedInMatchId)))
        .returning({ id: tournamentProblems.id });
      if (!claimedProblem.length) {
        return { ok: false as const, error: "Problem was just taken by another match. Try spawning again." };
      }
    }

    const now = new Date();
    const endsAt = new Date(now.getTime() + t.matchDurationMin * 60_000);

    // Native Polygon (pxl-worker) or Manual Link match: open directly in Arena's Match Room.
    if (picked.judgingMode !== "cf_poll") {
      await tx
        .update(tournamentMatches)
        .set({
          status: "live",
          difficulty: picked.difficulty,
          judgingMode: picked.judgingMode,
          tournamentProblemId: picked.bankId,
          startedAt: now,
          endsAt,
        })
        .where(eq(tournamentMatches.id, m.id));
      return { ok: true as const, duelId: null, already: false as const, isNativeRoom: true };
    }

    const spawned = await spawnTournamentDuel({
      playerAId: m.playerAId!,
      playerBId: m.playerBId!,
      problemKey: picked.problemKey,
      problemName: picked.problemName,
      problemRating: picked.problemRating,
      problemUrl: picked.problemUrl,
      targetRating: picked.targetRating,
      durationMin: t.matchDurationMin,
      rated: t.ratedDuels,
      ideContestMode: t.ideContestMode,
      ideStrictMode: t.ideStrictMode,
      createdById: t.createdBy,
      contestTitle: `${t.title} — R${m.round} M${m.slot}`,
    });
    if (!spawned.ok) return spawned;

    await tx
      .update(tournamentMatches)
      .set({
        duelId: spawned.id,
        tournamentProblemId: picked.bankId,
        judgingMode: "cf_poll",
        startedAt: now,
        endsAt,
        status: "live",
        difficulty: picked.difficulty,
      })
      .where(eq(tournamentMatches.id, m.id));

    return { ok: true as const, duelId: spawned.id, already: false as const, isNativeRoom: false };
  });

  if (txRes.ok && !txRes.already) {
    const matchUrl = txRes.duelId ? `/duels/${txRes.duelId}` : `/tournaments/${t.id}/match/${m.id}`;
    await notifyMany([m.playerAId!, m.playerBId!], {
      category: "duels",
      title: `Your tournament match is LIVE · ${t.title}`,
      body: `Round ${m.round} match has started (${t.matchDurationMin} min). Jump into the match room now!`,
      url: matchUrl,
      dedupeKey: `tournament:match:${m.id}:${txRes.duelId ?? "room"}`,
    });
  }
  return txRes.ok ? { ok: true, duelId: txRes.duelId } : txRes;
}

export async function spawnRoundDuels(tournamentId: string, round: number): Promise<Result<{ spawned: number; errors: string[] }>> {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId));
  if (!t) return { ok: false, error: "Tournament not found." };

  const ready = await db
    .select()
    .from(tournamentMatches)
    .where(
      and(
        eq(tournamentMatches.tournamentId, tournamentId),
        eq(tournamentMatches.round, round),
        or(eq(tournamentMatches.status, "scheduled"), eq(tournamentMatches.status, "pending")),
        isNull(tournamentMatches.duelId),
      ),
    )
    .orderBy(asc(tournamentMatches.slot));

  const playerIds = [...new Set(ready.flatMap((m) => [m.playerAId, m.playerBId]).filter((x): x is string => Boolean(x)))];
  const people = playerIds.length
    ? await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, playerIds))
    : [];
  const handleById = new Map(people.map((p) => [p.id, p.handle ?? "player"]));

  let spawned = 0;
  const errors: string[] = [];
  const duelLines: string[] = [];

  for (const m of ready) {
    if (!m.playerAId || !m.playerBId) continue;
    const res = await spawnMatchDuel(m.id, tournamentId);
    if (res.ok) {
      spawned++;
      const watchUrl = res.duelId ? `${SITE}/duels/${res.duelId}` : `${SITE}/tournaments/${t.id}/match/${m.id}`;
      duelLines.push(
        `**${handleById.get(m.playerAId)}** vs **${handleById.get(m.playerBId)}** — [${res.duelId ? "Watch duel" : "Match room"}](${watchUrl})`,
      );
    } else {
      errors.push(res.error);
    }
  }

  if (spawned > 0) {
    await notifyTournamentRoundLive({
      id: t.id,
      title: t.title,
      roundLabel: roundLabel(round, t.totalRounds, t.format),
      duelLines,
    }).catch((e) => console.error("[tournaments] discord round live failed", e));
  }

  return { ok: true, spawned, errors };
}

// ---------------------------------------------------------------------------
// Match Completion, Bracket Advancement, Swiss Next Round & Tournament Finish
// ---------------------------------------------------------------------------

/** Called automatically by duels.ts whenever a duel finishes. */
export async function onTournamentDuelFinished(duelId: string) {
  const [match] = await db.select().from(tournamentMatches).where(eq(tournamentMatches.duelId, duelId)).limit(1);
  if (!match || match.status === "finished" || match.status === "cancelled") return;

  const [duel] = await db.select().from(duels).where(eq(duels.id, duelId));
  if (!duel || duel.status !== "finished") return;

  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, match.tournamentId));
  if (!t) return;

  let winnerId = duel.winnerId;
  let isDraw = winnerId == null;

  // In Knockout, a 0-0 draw cannot advance: break tie by max passed tests, then higher seed.
  if (t.format === "knockout" && !winnerId && match.playerAId && match.playerBId) {
    const events = await db.select().from(duelEvents).where(eq(duelEvents.duelId, duelId));
    const maxA = Math.max(0, ...events.filter((e) => e.userId === match.playerAId).map((e) => e.passedTests));
    const maxB = Math.max(0, ...events.filter((e) => e.userId === match.playerBId).map((e) => e.passedTests));
    if (maxA !== maxB) {
      winnerId = maxA > maxB ? match.playerAId : match.playerBId;
    } else {
      const seeds = await db
        .select({ userId: tournamentPlayers.userId, seed: tournamentPlayers.seed })
        .from(tournamentPlayers)
        .where(
          and(
            eq(tournamentPlayers.tournamentId, t.id),
            inArray(tournamentPlayers.userId, [match.playerAId, match.playerBId]),
          ),
        );
      const sA = seeds.find((s) => s.userId === match.playerAId)?.seed ?? 999;
      const sB = seeds.find((s) => s.userId === match.playerBId)?.seed ?? 999;
      winnerId = sA <= sB ? match.playerAId : match.playerBId;
    }
    isDraw = false;
  }

  await recordMatchOutcome(match.id, winnerId, { isDraw, forfeitedBy: duel.resignedBy });
}

export async function recordMatchOutcome(
  matchId: string,
  winnerId: string | null,
  opts: {
    isDraw?: boolean;
    forfeitedBy?: string | null;
    requireLive?: boolean;
    expectedTournamentProblemId?: string | null;
    requireNative?: boolean;
  } = {},
): Promise<Result> {
  const isDraw = opts.isDraw ?? winnerId == null;

  // Atomically claim the match completion so concurrent calls can't double-advance or double-pair.
  const statusCond = opts.requireLive
    ? eq(tournamentMatches.status, "live")
    : inArray(tournamentMatches.status, ["pending", "scheduled", "live"]);

  const conditions = [eq(tournamentMatches.id, matchId), statusCond];
  if (opts.expectedTournamentProblemId) {
    conditions.push(eq(tournamentMatches.tournamentProblemId, opts.expectedTournamentProblemId));
  }
  if (opts.requireNative) {
    conditions.push(eq(tournamentMatches.judgingMode, "native"));
  }

  const [m] = await db
    .update(tournamentMatches)
    .set({
      winnerId,
      isDraw,
      forfeitedBy: opts.forfeitedBy ?? null,
      status: "finished",
    })
    .where(and(...conditions))
    .returning();
  if (!m) return { ok: true };

  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, m.tournamentId));
  if (!t) return { ok: false, error: "Tournament not found." };

  let finishedWinnerId: string | null = null;
  let runnerUpId: string | null = null;
  let shouldSchedule = false;

  if (t.format === "knockout") {
    const loserId = winnerId && m.playerAId && m.playerBId ? (winnerId === m.playerAId ? m.playerBId : m.playerAId) : null;
    if (loserId) {
      await db
        .update(tournamentPlayers)
        .set({ eliminated: true })
        .where(and(eq(tournamentPlayers.tournamentId, t.id), eq(tournamentPlayers.userId, loserId)));
    }

    if (m.nextMatchId && m.nextSlot && winnerId) {
      const patch = m.nextSlot === "a" ? { playerAId: winnerId } : { playerBId: winnerId };
      const [updatedNext] = await db
        .update(tournamentMatches)
        .set(patch)
        .where(eq(tournamentMatches.id, m.nextMatchId))
        .returning();
      if (updatedNext && updatedNext.playerAId && updatedNext.playerBId && updatedNext.status === "pending") {
        await db.update(tournamentMatches).set({ status: "scheduled" }).where(eq(tournamentMatches.id, updatedNext.id));
        shouldSchedule = true;
      }
      if (updatedNext && updatedNext.round > t.currentRound) {
        await db.update(tournaments).set({ currentRound: updatedNext.round }).where(eq(tournaments.id, t.id));
        bustTag("tournaments");
      }
    } else if (!m.nextMatchId && winnerId) {
      finishedWinnerId = winnerId;
      runnerUpId = loserId;
    }
  } else {
    // Swiss: serialize standings & next-round generation per tournament.
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`tswiss:${t.id}`}))`);
      const [freshT] = await tx.select().from(tournaments).where(eq(tournaments.id, t.id));
      if (!freshT || freshT.status !== "running") return;

      const [allPlayers, allMatches] = await Promise.all([
        tx.select().from(tournamentPlayers).where(eq(tournamentPlayers.tournamentId, t.id)),
        tx.select().from(tournamentMatches).where(eq(tournamentMatches.tournamentId, t.id)),
      ]);
      const standings = computeSwissStandings(
        allPlayers.map((p) => ({ userId: p.userId, seed: p.seed ?? 999 })),
        allMatches,
      );
      for (const s of standings) {
        await tx
          .update(tournamentPlayers)
          .set({ points: s.points, buchholz: s.buchholz })
          .where(and(eq(tournamentPlayers.tournamentId, t.id), eq(tournamentPlayers.userId, s.userId)));
      }

      const curRoundMatches = allMatches.filter((x) => x.round === freshT.currentRound);
      const allDone =
        curRoundMatches.length > 0 &&
        curRoundMatches.every((x) => x.status === "finished" || x.status === "bye" || x.status === "cancelled");
      if (allDone) {
        if (freshT.currentRound < freshT.totalRounds) {
          const nextRound = freshT.currentRound + 1;
          const baseStart = freshT.startsAt ?? new Date();
          const nextScheduledAt = new Date(baseStart.getTime() + (nextRound - 1) * freshT.roundIntervalMin * 60_000);
          const pairings = pairSwissRound(
            standings.map((s) => ({ userId: s.userId, seed: s.seed, points: s.points, buchholz: s.buchholz })),
            allMatches,
          );
          for (const p of pairings) {
            const isBye = p.playerBId == null;
            await tx.insert(tournamentMatches).values({
              tournamentId: t.id,
              round: nextRound,
              slot: p.slot,
              playerAId: p.playerAId,
              playerBId: p.playerBId,
              winnerId: isBye ? p.playerAId : null,
              status: isBye ? "bye" : "scheduled",
              scheduledAt: nextScheduledAt,
            });
            if (isBye) {
              await tx
                .update(tournamentPlayers)
                .set({ points: sql`${tournamentPlayers.points} + 2` })
                .where(and(eq(tournamentPlayers.tournamentId, t.id), eq(tournamentPlayers.userId, p.playerAId)));
            }
          }
          await tx.update(tournaments).set({ currentRound: nextRound }).where(eq(tournaments.id, t.id));
          shouldSchedule = true;
        } else {
          finishedWinnerId = standings[0]?.userId ?? null;
          runnerUpId = standings[1]?.userId ?? null;
        }
      }
    });
    if (shouldSchedule) bustTag("tournaments");
  }

  if (shouldSchedule) await startScheduler(t.id);

  if (finishedWinnerId) {
    const claimedFinish = await db
      .update(tournaments)
      .set({ status: "finished", winnerId: finishedWinnerId })
      .where(and(eq(tournaments.id, t.id), ne(tournaments.status, "finished")))
      .returning({ id: tournaments.id });

    if (claimedFinish.length) {
      bustTag("tournaments");
      const participants = await db
        .select({ userId: tournamentPlayers.userId })
        .from(tournamentPlayers)
        .where(eq(tournamentPlayers.tournamentId, t.id));
      const handles = await db
        .select({ id: users.id, handle: users.cfHandle })
        .from(users)
        .where(inArray(users.id, [finishedWinnerId, ...(runnerUpId ? [runnerUpId] : [])]));
      const byId = new Map(handles.map((h) => [h.id, h.handle ?? null]));

      await notifyTournamentFinished({
        id: t.id,
        title: t.title,
        winnerHandle: byId.get(finishedWinnerId) ?? null,
        runnerUpHandle: runnerUpId ? byId.get(runnerUpId) ?? null : null,
        playerCount: participants.length,
      }).catch((e) => console.error("[tournaments] discord finish failed", e));

      await evaluateBadges(participants.map((p) => p.userId)).catch((e) =>
        console.error("[tournaments] badge eval failed", e),
      );

      const { endContestSessionForTarget } = await import("./ide-contest");
      await endContestSessionForTarget({ tournamentId: t.id }).catch(() => {});
    }
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Manager Overrides (scoped strictly to tournamentId)
// ---------------------------------------------------------------------------

export async function forceMatchWinner(tournamentId: string, matchId: string, winnerId: string): Promise<Result> {
  const [m] = await db
    .select()
    .from(tournamentMatches)
    .where(and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, tournamentId)));
  if (!m) return { ok: false, error: "Match not found in this bracket." };
  if (winnerId !== m.playerAId && winnerId !== m.playerBId) {
    return { ok: false, error: "Winner must be one of the two players in this match." };
  }
  const loserId = winnerId === m.playerAId ? m.playerBId : m.playerAId;
  return recordMatchOutcome(matchId, winnerId, { isDraw: false, forfeitedBy: loserId });
}

export async function respawnMatchDuel(tournamentId: string, matchId: string): Promise<Result<{ duelId: string | null }>> {
  const [m] = await db
    .select()
    .from(tournamentMatches)
    .where(and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, tournamentId)));
  if (!m) return { ok: false, error: "Match not found in this bracket." };
  if (m.duelId) {
    await db.update(duels).set({ status: "cancelled" }).where(and(eq(duels.id, m.duelId), eq(duels.status, "active")));
  }
  await db
    .update(tournamentMatches)
    .set({ duelId: null, tournamentProblemId: null, startedAt: null, endsAt: null, status: "scheduled" })
    .where(and(eq(tournamentMatches.id, matchId), eq(tournamentMatches.tournamentId, tournamentId)));
  return spawnMatchDuel(matchId, tournamentId);
}

export async function cancelTournament(tournamentId: string): Promise<Result> {
  await db.update(tournaments).set({ status: "cancelled" }).where(eq(tournaments.id, tournamentId));
  bustTag("tournaments");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Scheduled Slot Processor (called by /api/cron/reminders and /api/cron/sync)
// ---------------------------------------------------------------------------

export async function processDueTournamentSlots(
  tournamentId?: string,
): Promise<{ sleepUntil: string } | null> {
  const now = new Date();
  const targetRows = tournamentId
    ? await db.select().from(tournaments).where(eq(tournaments.id, tournamentId))
    : await db
        .select()
        .from(tournaments)
        .where(or(eq(tournaments.status, "registration"), eq(tournaments.status, "running")));

  let earliestNext: Date | null = null;
  const noteNext = (d: Date | null) => {
    if (!d || d <= now) return;
    if (!earliestNext || d < earliestNext) earliestNext = d;
  };

  for (const t of targetRows) {
    if (t.status === "registration") {
      if (t.regClosesAt && t.regClosesAt <= now) {
        const [{ n }] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(tournamentPlayers)
          .where(eq(tournamentPlayers.tournamentId, t.id));
        if (n >= 2) {
          const locked = await lockAndSeedTournament(t.id).catch((e) => {
            console.error("[tournaments] auto-lock failed", t.id, e);
            return { ok: false as const };
          });
          if (locked.ok) {
            const players = await db
              .select({ userId: tournamentPlayers.userId })
              .from(tournamentPlayers)
              .where(eq(tournamentPlayers.tournamentId, t.id));
            if (players.length) {
              await notifyMany(
                players.map((p) => p.userId),
                {
                  category: "events",
                  title: `Bracket locked & seeded: ${t.title}`,
                  body: "Seeds and Round 1 matchups are live! Check your bracket on PXL Arena.",
                  url: `/tournaments/${t.id}`,
                  dedupeKey: `tournament:locked:${t.id}`,
                },
              );
            }
          }
        }
      } else {
        noteNext(t.regClosesAt);
      }
    }

    if (t.status === "running") {
      const due = await db
        .select({ round: tournamentMatches.round })
        .from(tournamentMatches)
        .where(
          and(
            eq(tournamentMatches.tournamentId, t.id),
            eq(tournamentMatches.status, "scheduled"),
            isNull(tournamentMatches.duelId),
            lte(tournamentMatches.scheduledAt, now),
          ),
        );
      const dueRounds = [...new Set(due.map((d) => d.round))].sort((a, b) => a - b);
      for (const r of dueRounds) {
        await spawnRoundDuels(t.id, r).catch((e) => console.error("[tournaments] auto-spawn failed", t.id, r, e));
      }

      // Only look at future timestamps so an overdue pending match never kills the workflow.
      const upcoming = await db
        .select({ scheduledAt: tournamentMatches.scheduledAt })
        .from(tournamentMatches)
        .where(
          and(
            eq(tournamentMatches.tournamentId, t.id),
            or(eq(tournamentMatches.status, "scheduled"), eq(tournamentMatches.status, "pending")),
            isNull(tournamentMatches.duelId),
            gt(tournamentMatches.scheduledAt, now),
          ),
        )
        .orderBy(asc(tournamentMatches.scheduledAt))
        .limit(1);
      noteNext(upcoming[0]?.scheduledAt ?? null);
    }
  }

  return earliestNext ? { sleepUntil: (earliestNext as Date).toISOString() } : null;
}

// ---------------------------------------------------------------------------
// Live Bracket / Standings View (for /tournaments/[id] and /api/tournaments/[id])
// ---------------------------------------------------------------------------

export async function getTournamentView(
  tournamentId: string,
  viewer?: { id: string; isAdmin: boolean } | null,
) {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId));
  if (!t) return null;

  const includePool = Boolean(viewer && (viewer.isAdmin || t.createdBy === viewer.id));

  const [playerRows, matchRows, poolRows] = await Promise.all([
    db
      .select({
        player: tournamentPlayers,
        handle: users.cfHandle,
        name: users.name,
        cfRating: users.cfRating,
        cfMaxRating: users.cfMaxRating,
        avatar: users.cfAvatar,
      })
      .from(tournamentPlayers)
      .innerJoin(users, eq(users.id, tournamentPlayers.userId))
      .where(eq(tournamentPlayers.tournamentId, tournamentId))
      .orderBy(
        sql`${tournamentPlayers.seed} asc nulls last`,
        desc(tournamentPlayers.points),
        desc(tournamentPlayers.buchholz),
        asc(tournamentPlayers.registeredAt),
      ),
    db
      .select()
      .from(tournamentMatches)
      .where(eq(tournamentMatches.tournamentId, tournamentId))
      .orderBy(asc(tournamentMatches.round), asc(tournamentMatches.slot)),
    includePool
      ? db
          .select({
            problem: tournamentProblems,
            addedByHandle: users.cfHandle,
          })
          .from(tournamentProblems)
          .leftJoin(users, eq(users.id, tournamentProblems.addedBy))
          .where(eq(tournamentProblems.tournamentId, tournamentId))
          .orderBy(asc(tournamentProblems.difficulty), desc(tournamentProblems.createdAt))
      : Promise.resolve([]),
  ]);

  const duelIds = matchRows.map((m) => m.duelId).filter((x): x is string => Boolean(x));
  const duelRows = duelIds.length ? await db.select().from(duels).where(inArray(duels.id, duelIds)) : [];
  const duelById = new Map(duelRows.map((d) => [d.id, d]));

  const playerById = new Map(
    playerRows.map((p) => [
      p.player.userId,
      {
        userId: p.player.userId,
        handle: p.handle ?? "unknown",
        name: p.name,
        rating: p.player.ratingAtReg || p.cfRating || 0,
        avatar: p.avatar,
        seed: p.player.seed,
        points: p.player.points,
        buchholz: p.player.buchholz,
        eliminated: p.player.eliminated,
      },
    ]),
  );

  const standings =
    t.format === "swiss"
      ? computeSwissStandings(
          playerRows.map((p) => ({ userId: p.player.userId, seed: p.player.seed ?? 999 })),
          matchRows,
        ).map((s) => ({
          ...s,
          handle: playerById.get(s.userId)?.handle ?? "unknown",
          rating: playerById.get(s.userId)?.rating ?? 0,
          avatar: playerById.get(s.userId)?.avatar ?? null,
        }))
      : [];

  let viewerStatus: { registered: boolean; eligible: boolean; reason?: string } | null = null;
  if (viewer) {
    const registered = playerById.has(viewer.id);
    const [vu] = await db.select().from(users).where(eq(users.id, viewer.id));
    if (!vu?.cfHandle) {
      viewerStatus = { registered, eligible: false, reason: "Link your Codeforces handle first." };
    } else {
      const elig = checkEligibility(vu, t);
      viewerStatus = { registered, eligible: elig.ok, reason: elig.ok ? undefined : elig.reason };
    }
  }

  return {
    tournament: {
      ...t,
      regClosesAt: t.regClosesAt?.toISOString() ?? null,
      startsAt: t.startsAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      winnerHandle: t.winnerId ? playerById.get(t.winnerId)?.handle ?? null : null,
    },
    players: [...playerById.values()],
    standings,
    matches: matchRows.map((m) => {
      const d = m.duelId ? duelById.get(m.duelId) : undefined;
      return {
        id: m.id,
        round: m.round,
        roundLabel: roundLabel(m.round, t.totalRounds || 1, t.format),
        slot: m.slot,
        status: m.status,
        difficulty: m.difficulty,
        scheduledAt: m.scheduledAt?.toISOString() ?? null,
        playerA: m.playerAId ? playerById.get(m.playerAId) ?? null : null,
        playerB: m.playerBId ? playerById.get(m.playerBId) ?? null : null,
        winnerId: m.winnerId,
        isDraw: m.isDraw,
        forfeitedBy: m.forfeitedBy,
        duel: d
          ? {
              id: d.id,
              status: d.status,
              problemKey: d.problemKey,
              problemName: d.problemName,
              problemRating: d.problemRating,
              problemUrl: d.problemUrl ?? (d.problemKey ? cf.problemUrl(d.problemKey) : null),
              startsAt: d.startsAt?.toISOString() ?? null,
              endsAt: d.endsAt?.toISOString() ?? null,
              challengerSolved: Boolean(d.challengerSolvedAt),
              opponentSolved: Boolean(d.opponentSolvedAt),
            }
          : null,
      };
    }),
    pool: poolRows.map((r) => ({
      id: r.problem.id,
      vaultProblemId: r.problem.vaultProblemId,
      sourceKind: r.problem.sourceKind,
      judgingMode: r.problem.judgingMode,
      problemKey: r.problem.problemKey,
      problemName: r.problem.problemName,
      problemUrl: r.problem.problemUrl,
      groupCode: r.problem.groupCode,
      difficulty: r.problem.difficulty,
      cfRating: r.problem.cfRating,
      usedInMatchId: r.problem.usedInMatchId,
      addedByHandle: r.addedByHandle,
    })),
    viewer: viewerStatus,
    serverNow: Date.now(),
  };
}

export type TournamentView = NonNullable<Awaited<ReturnType<typeof getTournamentView>>>;
