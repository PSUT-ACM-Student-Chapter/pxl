import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, lte, notInArray, or, sql } from "drizzle-orm";
import {
  contests,
  db,
  judgeJobs,
  minidivEvents,
  minidivPlayers,
  minidivProblems,
  minidivs,
  minidivSubmissions,
  problems,
  problemVault,
  problemVaultUsages,
  solves,
  users,
} from "@/db";
import { sha256Hex } from "./cas";
import * as cf from "./cf";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue } from "./contests-unified-rules";
import { NEWEST_POOL, normalProblem, pickRandom, shuffle } from "./filters";
import { DIVISIONS } from "./gitgud";
import { newUlid } from "./icpc-cluster-clock";
import { isCoordinatorEnabled, pushCoordinatorTicket } from "./icpc-coordinator-client";
import { notifyWorkersOfNewJob } from "./icpc-worker-wakeups";
import {
  formatPlayerDisplayName,
  isValidMinidivLetter,
  MAX_MINIDIV_SOURCE_BYTES,
  MINIDIV_SUBMIT_COOLDOWN_MS,
  normalizeNativeVerdictForStandings,
  parsePolygonVaultIds,
} from "./minidiv-polygon-rules";
import { hasCapabilityByUserId } from "./policy";
import { isFreeVerdict, PENALTY_SEC, UNRATED_BASE } from "./scoring";

// Mini Div: the TLE bot's ;mashup turned into a real timed contest — supporting both
// auto-picked Codeforces rounds and Problem Vault Polygon rounds judged natively on pxl-worker.
// Standings use ICPC rules: solved, then penalty (minutes to accepted + 20 per rejected try before it).

export const COUNTS = [4, 5, 6] as const;
export const DURATIONS = [60, 90, 120, 150] as const;
const POLL_EVERY_MS = 5000;
const PER_TICK = 3;
const GRACE_MS = 5 * 60_000;

/**
 * The "by letter" mode, kept in the `tag` column: "@letters:div2" takes A
 * from a Div. 2 round, B from another Div. 2 round, and so on; plain
 * "@letters" picks a random Div. 1–4 for each letter. Rating and topic don't
 * apply. A pick with an easy and a hard version (C1/C2) brings all of them.
 */
export const LETTERS_MODE = "@letters";
export const LETTER_DIVS = DIVISIONS.filter((d) => d.id !== "edu");
export type LetterDiv = (typeof LETTER_DIVS)[number]["id"];

/** The divisions a by-letter tag draws from (null if it isn't one). */
export function lettersDivs(tag: string | null) {
  if (tag === LETTERS_MODE) return [...LETTER_DIVS];
  const m = tag?.match(/^@letters:(div[1-4])$/);
  return m ? LETTER_DIVS.filter((d) => d.id === m[1]) : null;
}

/** "Div. 2" / "random Div. 1–4", for a by-letter tag. */
export function lettersLabel(tag: string | null) {
  const divs = lettersDivs(tag);
  if (!divs) return null;
  return divs.length === 1 ? `by letter · ${divs[0].label}` : "by letter · random Div. 1–4";
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export type Minidiv = typeof minidivs.$inferSelect;

type VaultProblemSnapshot = {
  id: string;
  title: string;
  manifestSha256: string;
  judgeSpecHash: string | null;
  statementPdfHash: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
};

type TxLike = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function loadOrderedNativeVaultProblems(
  tx: TxLike,
  vaultIds: readonly string[],
): Promise<Result<{ items: VaultProblemSnapshot[] }>> {
  const parsed = parsePolygonVaultIds(vaultIds);
  if (!parsed.ok) return parsed;

  const rows = await tx
    .select({
      id: problemVault.id,
      title: problemVault.title,
      judgingMode: problemVault.judgingMode,
      manifestSha256: problemVault.manifestSha256,
      manifestJsonPresent: sql<boolean>`${problemVault.manifestJson} IS NOT NULL`,
      judgeSpecHash: problemVault.judgeSpecHash,
      statementPdfHash: problemVault.statementPdfHash,
      timeLimitMs: problemVault.timeLimitMs,
      memoryLimitMb: problemVault.memoryLimitMb,
    })
    .from(problemVault)
    .where(inArray(problemVault.id, parsed.ids))
    .for("key share");

  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered: VaultProblemSnapshot[] = [];
  for (const id of parsed.ids) {
    const vp = byId.get(id);
    if (!vp) return { ok: false, error: "One of the selected Problem Vault entries no longer exists." };
    if (vp.judgingMode !== "native" || !vp.manifestSha256 || !vp.manifestJsonPresent) {
      return { ok: false, error: `"${vp.title}" is not a native Polygon package ready for judging.` };
    }
    ordered.push({
      id: vp.id,
      title: vp.title,
      manifestSha256: vp.manifestSha256,
      judgeSpecHash: vp.judgeSpecHash,
      statementPdfHash: vp.statementPdfHash,
      timeLimitMs: vp.timeLimitMs,
      memoryLimitMb: vp.memoryLimitMb,
    });
  }
  return { ok: true, items: ordered };
}

/** Schedule a Mini Div; the host joins automatically. At most 2 open rounds per host. */
export async function createMinidiv(
  hostId: string,
  input: {
    title: string;
    problemCount: number;
    durationMin: number;
    ratingOffset: number;
    tag: string | null;
    startsAt: Date;
    deliveryMode?: "online" | "onsite" | "hybrid";
    venue?: string | null;
    problemSource?: "polygon" | "codeforces" | "links" | "mixed";
    vaultProblemIds?: string[];
  },
): Promise<Result<{ id: string }>> {
  const open = await db
    .select({ id: minidivs.id })
    .from(minidivs)
    .where(and(eq(minidivs.hostId, hostId), inArray(minidivs.status, ["lobby", "running"])));
  if (open.length >= 2) return { ok: false, error: "You're already hosting 2 Mini Divs. Let one finish first." };

  const deliveryMode = normalizeDeliveryMode(input.deliveryMode, "online");
  const problemSource = normalizeProblemSource(input.problemSource, "codeforces");

  return db.transaction(async (tx) => {
    let vaultProblems: VaultProblemSnapshot[] = [];
    if (problemSource === "polygon") {
      const loaded = await loadOrderedNativeVaultProblems(tx, input.vaultProblemIds ?? []);
      if (!loaded.ok) return loaded;
      vaultProblems = loaded.items;
    }

    const problemCount = problemSource === "polygon" ? vaultProblems.length : input.problemCount;

    const [md] = await tx
      .insert(minidivs)
      .values({
        hostId,
        title: input.title,
        problemCount,
        durationMin: input.durationMin,
        ratingOffset: input.ratingOffset,
        tag: problemSource === "polygon" ? null : input.tag,
        startsAt: input.startsAt,
        deliveryMode,
        venue: normalizeVenue(input.venue, deliveryMode),
        problemSource,
      })
      .returning({ id: minidivs.id });

    await tx.insert(minidivPlayers).values({ minidivId: md.id, userId: hostId });

    if (problemSource === "polygon" && vaultProblems.length > 0) {
      await tx.insert(minidivProblems).values(
        vaultProblems.map((vp, idx) => ({
          minidivId: md.id,
          letter: String.fromCharCode(65 + idx),
          problemKey: `vault-${vp.id.slice(0, 8)}`,
          problemName: vp.title,
          problemRating: 0,
          vaultProblemId: vp.id,
          manifestSha256: vp.manifestSha256,
          judgeSpecHash: vp.judgeSpecHash ?? vp.manifestSha256,
          statementPdfHash: vp.statementPdfHash,
          timeLimitMs: vp.timeLimitMs,
          memoryLimitMb: vp.memoryLimitMb,
        })),
      );
      await tx
        .insert(problemVaultUsages)
        .values(
          vaultProblems.map((vp) => ({
            vaultProblemId: vp.id,
            targetKind: "minidiv" as const,
            targetId: md.id,
            targetTitle: input.title,
          })),
        )
        .onConflictDoNothing();
    }

    return { ok: true as const, id: md.id };
  });
}

/** Update or reorder the Polygon Vault problem set for a lobby-stage Polygon Mini Div. */
export async function setMinidivVaultProblems(
  minidivId: string,
  hostId: string,
  vaultProblemIds: readonly string[],
): Promise<Result> {
  return db.transaction(async (tx) => {
    const [md] = await tx
      .select()
      .from(minidivs)
      .where(eq(minidivs.id, minidivId))
      .for("update")
      .limit(1);
    if (!md) return { ok: false as const, error: "Mini Div not found." };
    if (md.hostId !== hostId) return { ok: false as const, error: "Only the host can edit the problem set." };
    if (md.status !== "lobby") return { ok: false as const, error: "Problems can only be changed while in the lobby." };
    if (md.problemSource !== "polygon") {
      return { ok: false as const, error: "Only Polygon Mini Divs use a curated Problem Vault set." };
    }

    const loaded = await loadOrderedNativeVaultProblems(tx, vaultProblemIds);
    if (!loaded.ok) return loaded;

    await tx.delete(minidivProblems).where(eq(minidivProblems.minidivId, minidivId));
    await tx
      .delete(problemVaultUsages)
      .where(and(eq(problemVaultUsages.targetKind, "minidiv"), eq(problemVaultUsages.targetId, minidivId)));

    await tx.insert(minidivProblems).values(
      loaded.items.map((vp, idx) => ({
        minidivId,
        letter: String.fromCharCode(65 + idx),
        problemKey: `vault-${vp.id.slice(0, 8)}`,
        problemName: vp.title,
        problemRating: 0,
        vaultProblemId: vp.id,
        manifestSha256: vp.manifestSha256,
        judgeSpecHash: vp.judgeSpecHash ?? vp.manifestSha256,
        statementPdfHash: vp.statementPdfHash,
        timeLimitMs: vp.timeLimitMs,
        memoryLimitMb: vp.memoryLimitMb,
      })),
    );
    await tx
      .insert(problemVaultUsages)
      .values(
        loaded.items.map((vp) => ({
          vaultProblemId: vp.id,
          targetKind: "minidiv" as const,
          targetId: minidivId,
          targetTitle: md.title,
        })),
      )
      .onConflictDoNothing();
    await tx
      .update(minidivs)
      .set({ problemCount: loaded.items.length })
      .where(eq(minidivs.id, minidivId));

    return { ok: true as const };
  });
}

/** Join a lobby (no player limit). Codeforces Mini Divs require a CF handle; Polygon Mini Divs do not. */
export async function joinMinidiv(
  id: string,
  userId: string,
  opts?: { hasCfHandle?: boolean },
): Promise<Result> {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby") return { ok: false, error: "This Mini Div isn't taking players anymore." };
  if (md.problemSource !== "polygon" && opts?.hasCfHandle === false) {
    return { ok: false, error: "Link your Codeforces handle in settings to join Codeforces Mini Divs." };
  }
  await db.insert(minidivPlayers).values({ minidivId: id, userId }).onConflictDoNothing();
  return { ok: true };
}

/** Leave a lobby (the host can't leave; they cancel instead). */
export async function leaveMinidiv(id: string, userId: string) {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby" || md.hostId === userId) return;
  await db.delete(minidivPlayers).where(and(eq(minidivPlayers.minidivId, id), eq(minidivPlayers.userId, userId)));
}

/** The host cancels before the start. */
export async function cancelMinidiv(id: string, userId: string) {
  const didCancel = await db.transaction(async (tx) => {
    const cancelled = await tx
      .update(minidivs)
      .set({ status: "cancelled" })
      .where(and(eq(minidivs.id, id), eq(minidivs.hostId, userId), eq(minidivs.status, "lobby")))
      .returning({ id: minidivs.id });
    if (!cancelled.length) return false;
    await tx
      .delete(problemVaultUsages)
      .where(and(eq(problemVaultUsages.targetKind, "minidiv"), eq(problemVaultUsages.targetId, id)));
    return true;
  });
  if (didCancel) {
    const { endContestSessionForTarget } = await import("./ide-contest");
    await endContestSessionForTarget({ minidivId: id }).catch(() => {});
  }
}

/**
 * Start a lobby now instead of at its start time: for the host or an admin.
 * One player is enough: a solo Mini Div is a timed practice round.
 */
export async function forceStartMinidiv(id: string, by: { id: string; isAdmin: boolean }): Promise<Result> {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby") return { ok: false, error: "This Mini Div isn't in the lobby anymore." };
  if (md.hostId !== by.id && !(await hasCapabilityByUserId(by, "club.games"))) {
    return { ok: false, error: "Only the host or a game moderator can start it early." };
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(minidivPlayers).where(eq(minidivPlayers.minidivId, id));
  if (n < 1) return { ok: false, error: "Nobody is in the lobby." };
  const now = new Date();
  const [moved] = await db
    .update(minidivs)
    .set({ startsAt: now })
    .where(and(eq(minidivs.id, id), eq(minidivs.status, "lobby")))
    .returning();
  if (!moved) return { ok: false, error: "This Mini Div isn't in the lobby anymore." };
  const started = await startIfDue(moved);
  if (started.status === "cancelled") {
    const { endContestSessionForTarget } = await import("./ide-contest");
    await endContestSessionForTarget({ minidivId: id }).catch(() => {});
    return {
      ok: false,
      error:
        md.problemSource === "polygon"
          ? "No native Polygon problems were attached to this Mini Div, so it was cancelled."
          : "Couldn't find enough problems none of you solved, so it was cancelled.",
    };
  }
  const { syncContestWindowForTarget } = await import("./ide-contest");
  await syncContestWindowForTarget({ minidivId: id }, now, md.durationMin).catch(() => {});
  return { ok: true };
}

/** At the start time: pick CF problems (or lock pre-attached Polygon problems) and open the round once. */
async function startIfDue(md: Minidiv) {
  if (md.status !== "lobby" || !md.startsAt || md.startsAt > new Date()) return md;
  const players = await db
    .select({ id: users.id, rating: users.cfRating })
    .from(minidivPlayers)
    .innerJoin(users, eq(users.id, minidivPlayers.userId))
    .where(eq(minidivPlayers.minidivId, md.id));
  // One player is enough (a solo timed round); only an empty lobby is cancelled.
  if (players.length < 1) {
    await db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(minidivs)
        .set({ status: "cancelled" })
        .where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")))
        .returning({ id: minidivs.id });
      if (cancelled) {
        await tx
          .delete(problemVaultUsages)
          .where(and(eq(problemVaultUsages.targetKind, "minidiv"), eq(problemVaultUsages.targetId, md.id)));
      }
    });
    return { ...md, status: "cancelled" as const };
  }

  if (md.problemSource === "polygon") {
    return db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(minidivs)
        .where(eq(minidivs.id, md.id))
        .for("update")
        .limit(1);
      if (!locked || locked.status !== "lobby") return locked ?? md;

      const attached = await tx
        .select({ letter: minidivProblems.letter, manifestSha256: minidivProblems.manifestSha256 })
        .from(minidivProblems)
        .where(eq(minidivProblems.minidivId, locked.id));
      const readyCount = attached.filter((p) => Boolean(p.manifestSha256)).length;
      if (readyCount === 0) {
        const [cancelled] = await tx
          .update(minidivs)
          .set({ status: "cancelled" })
          .where(eq(minidivs.id, locked.id))
          .returning();
        await tx
          .delete(problemVaultUsages)
          .where(and(eq(problemVaultUsages.targetKind, "minidiv"), eq(problemVaultUsages.targetId, locked.id)));
        return cancelled ?? { ...locked, status: "cancelled" as const };
      }

      const [started] = await tx
        .update(minidivs)
        .set({
          status: "running",
          endsAt: new Date((locked.startsAt ?? new Date()).getTime() + locked.durationMin * 60_000),
          playerCount: players.length,
          problemCount: attached.length,
        })
        .where(eq(minidivs.id, locked.id))
        .returning();
      return started ?? locked;
    });
  }

  const divs = lettersDivs(md.tag);
  const picked = divs ? await pickByLetter(md.problemCount, divs, players.map((p) => p.id)) : await pickByRating(md, players);
  if (!picked) {
    await db.update(minidivs).set({ status: "cancelled" }).where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")));
    return { ...md, status: "cancelled" as const };
  }

  return db.transaction(async (tx) => {
    const started = await tx
      .update(minidivs)
      .set({ status: "running", endsAt: new Date(md.startsAt!.getTime() + md.durationMin * 60_000), playerCount: players.length })
      .where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")))
      .returning();
    if (!started.length) return (await tx.select().from(minidivs).where(eq(minidivs.id, md.id)))[0];
    await tx.insert(minidivProblems).values(picked.map((p) => ({ minidivId: md.id, ...p })));
    return started[0];
  });
}

type Pick = { letter: string; problemKey: string; problemName: string; problemRating: number };

/** Around the players' average rating: a spread from easy to hard, lettered A, B, C… (null if there aren't enough). */
async function pickByRating(md: Minidiv, players: { id: string; rating: number | null }[]): Promise<Pick[] | null> {
  const avg = players.reduce((s, p) => s + Math.max(p.rating ?? 0, UNRATED_BASE), 0) / players.length;
  const center = Math.min(3500, Math.max(800, Math.round((avg + md.ratingOffset) / 100) * 100));
  const solvedByAny = db.selectDistinct({ k: solves.problemKey }).from(solves).where(inArray(solves.userId, players.map((p) => p.id)));
  const pool = await db
    .select()
    .from(problems)
    .where(
      and(
        gte(problems.rating, Math.max(800, center - 300)),
        lte(problems.rating, Math.min(3500, center + 300)),
        notInArray(problems.key, solvedByAny),
        md.tag ? sql`${md.tag} = any(${problems.tags})` : undefined,
        normalProblem,
      ),
    )
    .orderBy(sql`random()`)
    .limit(200);
  // A spread from easy to hard: sort by rating and take evenly spaced picks.
  pool.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  const picks: typeof pool = [];
  for (let i = 0; i < md.problemCount && pool.length; i++) {
    const idx = Math.min(pool.length - 1, Math.floor(((i + 0.5) / md.problemCount) * pool.length));
    const [p] = pool.splice(idx, 1);
    picks.push(p);
  }
  picks.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  if (picks.length < md.problemCount) return null;
  return picks.map((p, i) => ({ letter: String.fromCharCode(65 + i), problemKey: p.key, problemName: p.name, problemRating: p.rating ?? center }));
}

/**
 * By letter: each letter from a round of one of `divs` (a random one per
 * letter, trying the others if it has nothing left), unsolved by every player, among the
 * newest rounds. Combined "Div. 1 + Div. 2" rounds count as neither. When
 * the pick is one version of a problem (C1), every version comes along,
 * lettered C1, C2… (null if a letter has nothing anywhere).
 */
async function pickByLetter(count: number, divs: typeof LETTER_DIVS, playerIds: string[]): Promise<Pick[] | null> {
  const solvedByAny = db.selectDistinct({ k: solves.problemKey }).from(solves).where(inArray(solves.userId, playerIds));
  const out: Pick[] = [];
  for (let i = 0; i < count; i++) {
    const letter = String.fromCharCode(65 + i);
    let pick: typeof problems.$inferSelect | null = null;
    for (const div of shuffle(divs)) {
      const newest = await db
        .select({ problem: problems })
        .from(problems)
        .innerJoin(contests, eq(contests.id, problems.contestId))
        .where(
          and(
            sql`${contests.name} ~ ${div.re}`,
            div.id === "div1" || div.id === "div2" ? sql`${contests.name} !~ ${"Div\\. ?1 ?\\+ ?Div\\. ?2"}` : undefined,
            sql`${problems.index} ~ ${`^${letter}[0-9]?$`}`,
            sql`${problems.rating} is not null`,
            notInArray(problems.key, solvedByAny),
            normalProblem,
          ),
        )
        .orderBy(desc(contests.startsAt))
        .limit(NEWEST_POOL);
      pick = pickRandom(newest)?.problem ?? null;
      if (pick) break;
    }
    if (!pick) return null;
    if (pick.index === letter) {
      out.push({ letter, problemKey: pick.key, problemName: pick.name, problemRating: pick.rating ?? 0 });
      continue;
    }
    const versions = await db
      .select()
      .from(problems)
      .where(and(eq(problems.contestId, pick.contestId), sql`${problems.index} ~ ${`^${letter}[0-9]$`}`))
      .orderBy(asc(problems.index));
    for (const v of versions) out.push({ letter: v.index, problemKey: v.key, problemName: v.name, problemRating: v.rating ?? pick.rating ?? 0 });
  }
  return out;
}

/** Submit a solution to a live native Polygon Mini Div problem and enqueue a pxl-worker job. */
export async function submitMinidivCode(input: {
  minidivId: string;
  letter: string;
  userId: string;
  language: "cpp" | "java" | "python";
  sourceCode: string;
}): Promise<Result<{ submissionId: string; jobId: string }>> {
  const letter = input.letter.trim().toUpperCase();
  if (!isValidMinidivLetter(letter)) {
    return { ok: false, error: "Invalid problem letter." };
  }
  const code = input.sourceCode;
  if (!code.trim()) return { ok: false, error: "Write or paste your solution before submitting." };
  if (Buffer.byteLength(code, "utf8") > MAX_MINIDIV_SOURCE_BYTES) {
    return { ok: false, error: "Source code exceeds the 128 KB limit." };
  }

  const now = new Date();
  const submissionId = newUlid(now.getTime());
  const jobId = newUlid(now.getTime());
  const sourceSha256 = sha256Hex(code);

  const txRes = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`msub:${input.minidivId}:${input.userId}`}))`);

    const [md] = await tx.select().from(minidivs).where(eq(minidivs.id, input.minidivId)).limit(1);
    if (!md) return { ok: false as const, error: "Mini Div not found." };
    if (md.problemSource !== "polygon") {
      return { ok: false as const, error: "This Mini Div is judged on Codeforces, not the native judge." };
    }
    if (md.status !== "running") return { ok: false as const, error: "This Mini Div is not currently running." };
    if (md.endsAt && now.getTime() > md.endsAt.getTime()) {
      return { ok: false as const, error: "Time is up for this Mini Div." };
    }

    const [player] = await tx
      .select({ userId: minidivPlayers.userId })
      .from(minidivPlayers)
      .where(and(eq(minidivPlayers.minidivId, md.id), eq(minidivPlayers.userId, input.userId)))
      .limit(1);
    if (!player) {
      return { ok: false as const, error: "Only players who joined this Mini Div can submit solutions." };
    }

    const [prob] = await tx
      .select()
      .from(minidivProblems)
      .where(and(eq(minidivProblems.minidivId, md.id), eq(minidivProblems.letter, letter)))
      .limit(1);
    if (!prob || !prob.manifestSha256) {
      return { ok: false as const, error: "Native problem package is not ready for judging." };
    }

    const [latest] = await tx
      .select({ submittedAt: minidivSubmissions.submittedAt })
      .from(minidivSubmissions)
      .where(and(eq(minidivSubmissions.minidivId, md.id), eq(minidivSubmissions.userId, input.userId)))
      .orderBy(desc(minidivSubmissions.submittedAt))
      .limit(1);
    if (latest && now.getTime() - latest.submittedAt.getTime() < MINIDIV_SUBMIT_COOLDOWN_MS) {
      return { ok: false as const, error: "Please wait a few seconds before submitting again." };
    }

    await tx.insert(minidivSubmissions).values({
      id: submissionId,
      minidivId: md.id,
      letter,
      userId: input.userId,
      language: input.language,
      sourceCode: code,
      verdict: "PENDING",
      jobId,
      submittedAt: now,
    });

    await tx.insert(judgeJobs).values({
      id: jobId,
      kind: "submission",
      priority: 1,
      requiredPool: "official",
      status: "queued",
      stage: "queued",
      payloadJson: {
        minidivSubmissionId: submissionId,
        minidivId: md.id,
        letter,
        userId: input.userId,
        manifestSha256: prob.manifestSha256,
        judgeSpecHash: prob.judgeSpecHash ?? prob.manifestSha256,
        sourceSha256,
        language: input.language,
        timeLimitMs: prob.timeLimitMs,
        memoryLimitMb: prob.memoryLimitMb,
      },
      createdAt: now,
      updatedAt: now,
    });

    return { ok: true as const, manifestSha256: prob.manifestSha256 };
  });

  if (!txRes.ok) return txRes;

  if (isCoordinatorEnabled()) {
    void pushCoordinatorTicket({
      jobId,
      kind: "submission",
      contestId: null,
      submissionId: null,
      problemId: null,
      manifestSha256: txRes.manifestSha256,
      sourceSha256,
      teamId: null,
      priority: 1,
      requiredPool: "official",
      attemptEpoch: 0,
    }).catch(() => {});
  }
  notifyWorkersOfNewJob({ requiredPool: "official", contestId: null });
  return { ok: true, submissionId, jobId };
}

/** Finalize a running Mini Div once its grace period has elapsed. */
async function finalizeIfEnded(md: Minidiv, now: number): Promise<Minidiv> {
  if (!md.endsAt || now <= md.endsAt.getTime() + GRACE_MS) return md;
  const { standings } = await standingsOf(md);
  const [done] = await db
    .update(minidivs)
    .set({ status: "finished", winnerId: standings[0]?.solved ? standings[0].userId : null })
    .where(and(eq(minidivs.id, md.id), eq(minidivs.status, "running")))
    .returning();
  if (done) {
    const { evaluateBadges } = await import("./badges");
    await evaluateBadges(standings.map((s) => s.userId)).catch((e) => console.error("[minidiv] badges failed", e));
    return done;
  }
  return md;
}

/** One polling step for a running Mini Div: advance start/finish and poll CF submissions when CF-backed. */
export async function pollMinidiv(id: string): Promise<Minidiv | null> {
  let [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md) return null;
  md = await startIfDue(md);
  if (md.status !== "running" || !md.startsAt || !md.endsAt) return md;
  const now = Date.now();

  // Polygon Mini Divs are judged natively via pxl-worker; only lifecycle transitions run here.
  if (md.problemSource === "polygon") {
    return finalizeIfEnded(md, now);
  }

  const claimed = await db
    .update(minidivs)
    .set({ polledAt: new Date() })
    .where(and(eq(minidivs.id, id), or(sql`${minidivs.polledAt} is null`, lt(minidivs.polledAt, new Date(now - POLL_EVERY_MS)))))
    .returning({ id: minidivs.id });
  if (!claimed.length) return md;

  const probs = await db.select().from(minidivProblems).where(eq(minidivProblems.minidivId, id));
  const byKey = new Map(probs.map((p) => [p.problemKey, p.letter]));
  const batch = await db
    .select({ userId: minidivPlayers.userId, handle: users.cfHandle })
    .from(minidivPlayers)
    .innerJoin(users, eq(users.id, minidivPlayers.userId))
    .where(eq(minidivPlayers.minidivId, id))
    .orderBy(sql`${minidivPlayers.polledAt} asc nulls first`)
    .limit(PER_TICK);
  const from = md.startsAt.getTime() / 1000;
  const to = md.endsAt.getTime() / 1000;

  for (const p of batch) {
    await db
      .update(minidivPlayers)
      .set({ polledAt: new Date() })
      .where(and(eq(minidivPlayers.minidivId, id), eq(minidivPlayers.userId, p.userId)));
    if (!p.handle) continue;
    let subs: cf.CfSubmission[];
    try {
      subs = await cf.userStatus(p.handle, 1, 30);
    } catch {
      continue;
    }
    for (const s of subs) {
      const letter = byKey.get(cf.problemKey(s.problem));
      if (!letter || s.creationTimeSeconds < from || s.creationTimeSeconds > to) continue;
      const verdict = s.verdict ?? "TESTING";
      await db
        .insert(minidivEvents)
        .values({ submissionId: s.id, minidivId: id, userId: p.userId, letter, verdict, passedTests: s.passedTestCount, at: new Date(s.creationTimeSeconds * 1000) })
        .onConflictDoUpdate({ target: minidivEvents.submissionId, set: { verdict, passedTests: s.passedTestCount } });
    }
  }

  return finalizeIfEnded(md, now);
}

type Cell = { acSec: number | null; wrong: number; pending: boolean };

type NormalizedStandingEvent = {
  id: string;
  userId: string;
  letter: string;
  verdict: string;
  passedTests: number;
  at: Date;
};

async function standingsOf(md: Minidiv) {
  const isPolygon = md.problemSource === "polygon";
  const revealed = md.status === "running" || md.status === "finished";
  const [players, rawEvents, strictCtx] = await Promise.all([
    db
      .select({
        userId: users.id,
        handle: users.cfHandle,
        name: users.name,
        rating: users.cfRating,
        equipped: users.equipped,
      })
      .from(minidivPlayers)
      .innerJoin(users, eq(users.id, minidivPlayers.userId))
      .where(eq(minidivPlayers.minidivId, md.id)),
    !revealed
      ? Promise.resolve([] as NormalizedStandingEvent[])
      : isPolygon
        ? db
            .select({
              id: minidivSubmissions.id,
              userId: minidivSubmissions.userId,
              letter: minidivSubmissions.letter,
              verdict: minidivSubmissions.verdict,
              passedTests: minidivSubmissions.passedTests,
              at: minidivSubmissions.submittedAt,
            })
            .from(minidivSubmissions)
            .where(eq(minidivSubmissions.minidivId, md.id))
            .orderBy(asc(minidivSubmissions.submittedAt))
            .then((rows): NormalizedStandingEvent[] =>
              rows.map((r) => ({
                id: r.id,
                userId: r.userId,
                letter: r.letter,
                verdict: normalizeNativeVerdictForStandings(r.verdict),
                passedTests: r.passedTests,
                at: r.at,
              })),
            )
        : db
            .select()
            .from(minidivEvents)
            .where(eq(minidivEvents.minidivId, md.id))
            .orderBy(asc(minidivEvents.at))
            .then((rows): NormalizedStandingEvent[] =>
              rows.map((r) => ({
                id: String(r.submissionId),
                userId: r.userId,
                letter: r.letter,
                verdict: r.verdict,
                passedTests: r.passedTests,
                at: r.at,
              })),
            ),
    revealed
      ? (await import("./ide-contest")).getStrictModeContext({ minidivId: md.id })
      : Promise.resolve({ strictMode: false, verifiedUserIds: new Set<string>() }),
  ]);

  const start = md.startsAt?.getTime() ?? 0;
  const table = players.map((p) => {
    const cells: Record<string, Cell> = {};
    const verifiedInIde = !strictCtx.strictMode || strictCtx.verifiedUserIds.has(p.userId);
    for (const e of rawEvents) {
      if (e.userId !== p.userId) continue;
      const c = (cells[e.letter] ??= { acSec: null, wrong: 0, pending: false });
      if (c.acSec != null) continue;
      if (e.verdict === "OK") {
        // In Strict Mode, a solve only counts if the player wrote a real contest file in PXL IDE.
        if (verifiedInIde) c.acSec = Math.max(0, Math.floor((e.at.getTime() - start) / 1000));
      } else if (e.verdict === "TESTING") c.pending = true;
      else if (!isFreeVerdict(e.verdict) && e.verdict !== "JUDGE_ERROR") c.wrong++;
    }
    const solvedCells = Object.values(cells).filter((c) => c.acSec != null);
    return {
      userId: p.userId,
      handle: formatPlayerDisplayName({ cfHandle: p.handle, name: p.name }),
      hasCfHandle: Boolean(p.handle),
      rating: p.rating,
      equipped: p.equipped,
      cells,
      solved: solvedCells.length,
      penalty: solvedCells.reduce((s, c) => s + c.acSec! + c.wrong * PENALTY_SEC, 0),
      last: Math.max(0, ...solvedCells.map((c) => c.acSec!)),
      strictUnverified: strictCtx.strictMode && !verifiedInIde,
    };
  });
  table.sort((a, b) => b.solved - a.solved || a.penalty - b.penalty || a.last - b.last);
  return { standings: table, events: rawEvents };
}

export type MinidivView = NonNullable<Awaited<ReturnType<typeof minidivView>>>;

/** Everything the Mini Div page shows; problems and submissions stay hidden until the start. */
export async function minidivView(id: string, viewerId?: string, preloaded?: Minidiv | null) {
  let md: Minidiv | undefined = preloaded ?? undefined;
  if (!md) {
    const [fetched] = await db.select().from(minidivs).where(eq(minidivs.id, id));
    if (!fetched) return null;
    md = await startIfDue(fetched);
  }
  const isPolygon = md.problemSource === "polygon";
  const isHost = Boolean(viewerId && viewerId === md.hostId);
  const revealed = md.status === "running" || md.status === "finished";

  const [[host], probs, { standings, events }, myNativeSubs] = await Promise.all([
    db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, md.hostId)).limit(1),
    revealed || (isPolygon && isHost && md.status === "lobby")
      ? db.select().from(minidivProblems).where(eq(minidivProblems.minidivId, id)).orderBy(asc(minidivProblems.letter))
      : Promise.resolve([]),
    standingsOf(md),
    isPolygon && revealed && viewerId
      ? db
          .select({
            id: minidivSubmissions.id,
            letter: minidivSubmissions.letter,
            language: minidivSubmissions.language,
            verdict: minidivSubmissions.verdict,
            maxRuntimeMs: minidivSubmissions.maxRuntimeMs,
            maxMemoryKb: minidivSubmissions.maxMemoryKb,
            passedTests: minidivSubmissions.passedTests,
            totalTests: minidivSubmissions.totalTests,
            compileOutput: sql<string | null>`CASE WHEN ${minidivSubmissions.verdict} IN ('CE', 'COMPILATION_ERROR') THEN ${minidivSubmissions.compileOutput} ELSE NULL END`,
            submittedAt: minidivSubmissions.submittedAt,
          })
          .from(minidivSubmissions)
          .where(and(eq(minidivSubmissions.minidivId, id), eq(minidivSubmissions.userId, viewerId)))
          .orderBy(desc(minidivSubmissions.submittedAt))
          .limit(30)
      : Promise.resolve([]),
  ]);

  const handleOf = new Map(standings.map((s) => [s.userId, s.handle]));
  const startMs = md.startsAt?.getTime() ?? 0;

  return {
    serverNow: Date.now(),
    id: md.id,
    title: md.title,
    status: md.status,
    problemSource: md.problemSource,
    deliveryMode: md.deliveryMode,
    venue: md.venue,
    hostId: md.hostId,
    host: formatPlayerDisplayName({ cfHandle: host?.handle ?? null, name: host?.name ?? null }),
    isHost,
    joined: Boolean(viewerId && standings.some((s) => s.userId === viewerId)),
    problemCount: md.problemCount,
    durationMin: md.durationMin,
    ratingOffset: md.ratingOffset,
    tag: md.tag,
    letters: lettersLabel(md.tag),
    startsAt: md.startsAt?.getTime() ?? null,
    endsAt: md.endsAt?.getTime() ?? null,
    // Strictly hidden from contestants during lobby!
    problems: revealed
      ? probs.map((p) => ({
          letter: p.letter,
          key: p.problemKey,
          name: p.problemName,
          rating: p.problemRating,
          isNative: Boolean(p.manifestSha256),
          hasStatementPdf: Boolean(p.statementPdfHash),
          timeLimitMs: p.timeLimitMs,
          memoryLimitMb: p.memoryLimitMb,
        }))
      : [],
    // Only sent to the host while in lobby so they can preview/edit their Polygon Vault lineup.
    hostLobbyProblems:
      isPolygon && isHost && md.status === "lobby"
        ? probs.map((p) => ({
            letter: p.letter,
            vaultProblemId: p.vaultProblemId,
            name: p.problemName,
            hasStatementPdf: Boolean(p.statementPdfHash),
            timeLimitMs: p.timeLimitMs,
            memoryLimitMb: p.memoryLimitMb,
          }))
        : [],
    mySubmissions: myNativeSubs.map((s) => ({
      id: s.id,
      letter: s.letter,
      language: s.language,
      verdict: s.verdict,
      maxRuntimeMs: s.maxRuntimeMs,
      maxMemoryKb: s.maxMemoryKb,
      passedTests: s.passedTests,
      totalTests: s.totalTests,
      compileOutput: s.compileOutput,
      sec: Math.max(0, Math.floor((s.submittedAt.getTime() - startMs) / 1000)),
    })),
    standings: standings.map((s) => ({ ...s, cells: revealed ? s.cells : {} })),
    feed: revealed
      ? [...events]
          .reverse()
          .slice(0, 40)
          .map((e) => ({
            id: e.id,
            handle: handleOf.get(e.userId) ?? "Player",
            letter: e.letter,
            verdict: e.verdict,
            passedTests: e.passedTests,
            sec: Math.max(0, Math.floor((e.at.getTime() - startMs) / 1000)),
          }))
      : [],
  };
}

/** The 30 most recent Mini Divs with host, player count and winner. */
export async function listMinidivs() {
  const rows = await db.select().from(minidivs).orderBy(desc(minidivs.createdAt)).limit(30);
  const counts = await db
    .select({ id: minidivPlayers.minidivId, n: sql<number>`count(*)::int` })
    .from(minidivPlayers)
    .groupBy(minidivPlayers.minidivId);
  const hosts = rows.length
    ? await db
        .select({ id: users.id, handle: users.cfHandle, name: users.name })
        .from(users)
        .where(inArray(users.id, rows.map((r) => r.hostId)))
    : [];
  const winners = rows.some((r) => r.winnerId)
    ? await db
        .select({ id: users.id, handle: users.cfHandle, name: users.name })
        .from(users)
        .where(inArray(users.id, rows.filter((r) => r.winnerId).map((r) => r.winnerId!)))
    : [];
  return rows.map((r) => {
    const h = hosts.find((x) => x.id === r.hostId);
    const w = winners.find((x) => x.id === r.winnerId);
    return {
      ...r,
      players: counts.find((c) => c.id === r.id)?.n ?? 0,
      host: h ? formatPlayerDisplayName({ cfHandle: h.handle, name: h.name }) : "?",
      winner: w ? formatPlayerDisplayName({ cfHandle: w.handle, name: w.name }) : null,
    };
  });
}

/** Rounds nobody is watching still need to start and finish (called by the sync job). */
export async function pollStaleMinidivs() {
  const due = await db
    .select({ id: minidivs.id })
    .from(minidivs)
    .where(or(and(eq(minidivs.status, "lobby"), lte(minidivs.startsAt, new Date())), eq(minidivs.status, "running")));
  for (const d of due) await pollMinidiv(d.id).catch((e) => console.error("[minidiv] poll failed", d.id, e));
}
