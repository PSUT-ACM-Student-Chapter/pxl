import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, trainings, users } from "@/db";
import * as cf from "./cf";
import { pickProblem } from "./quests";
import { TRAINING_MODES, type TrainingMode, trainingStep } from "./scoring";

// Training (TLE's ;training): an adaptive ladder against PXL. Solve the problem
// and the next one is 100 harder; skip it and the next is 100 easier.

export type Training = typeof trainings.$inferSelect;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** The member's running training, if any. */
export async function activeTraining(userId: string) {
  const [t] = await db.select().from(trainings).where(and(eq(trainings.userId, userId), eq(trainings.active, true)));
  return t ?? null;
}

async function nextProblem(userId: string, rating: number, seen: string[]) {
  // Walk outwards from the target rating if that exact rating is exhausted.
  for (const r of [rating, rating + 100, rating - 100, rating + 200, rating - 200]) {
    if (r < 800 || r > 3500) continue;
    const p = await pickProblem(userId, r, null, seen);
    if (p) return p;
  }
  return null;
}

/** Start a ladder run in `mode` at `rating`. One run at a time. */
export async function startTraining(userId: string, mode: TrainingMode, rating: number): Promise<Result> {
  if (await activeTraining(userId)) return { ok: false, error: "You already have a training running. End it first." };
  const p = await nextProblem(userId, rating, []);
  if (!p) return { ok: false, error: "No unsolved problem near that rating." };
  const m = TRAINING_MODES[mode];
  try {
    await db.insert(trainings).values({
      userId,
      mode,
      lives: m.lives,
      timeLeftSec: m.clockSec,
      rating: p.rating ?? rating,
      // Highest rating *solved* in this run.
      peakRating: 0,
      problemKey: p.key,
      problemName: p.name,
      seen: [p.key],
    });
  } catch {
    return { ok: false, error: "You already have a training running." };
  }
  return { ok: true };
}

async function advance(t: Training, action: "solved" | "skip", durationSec: number) {
  const step = trainingStep(
    { mode: t.mode, score: t.score, lives: t.lives, timeLeftSec: t.timeLeftSec, rating: t.rating },
    action,
    durationSec,
  );
  const s = step.state;
  const p = step.alive ? await nextProblem(t.userId, s.rating, t.seen) : null;
  await db
    .update(trainings)
    .set({
      score: s.score,
      lives: s.lives,
      timeLeftSec: s.timeLeftSec,
      rating: p?.rating ?? s.rating,
      peakRating: Math.max(t.peakRating, step.outcome === "solved" ? t.rating : 0),
      ...(p ? { problemKey: p.key, problemName: p.name, issuedAt: new Date(), seen: [...t.seen, p.key] } : {}),
      ...(!step.alive || !p ? { active: false, endedAt: new Date() } : {}),
    })
    .where(and(eq(trainings.id, t.id), eq(trainings.active, true)));
  return { outcome: step.outcome, alive: step.alive && Boolean(p), score: s.score };
}

/** "Solved": check Codeforces for an accepted submission after the problem was served. */
export async function trainingSolved(user: { id: string; cfHandle: string }): Promise<Result<{ message: string }>> {
  const t = await activeTraining(user.id);
  if (!t) return { ok: false, error: "No training running." };
  let subs: cf.CfSubmission[];
  try {
    subs = await cf.userStatus(user.cfHandle, 1, 30);
  } catch {
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }
  const ac = subs
    .filter((s) => cf.problemKey(s.problem) === t.problemKey && s.verdict === "OK" && s.creationTimeSeconds * 1000 >= t.issuedAt.getTime() - 60_000)
    .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)[0];
  if (!ac) {
    const judging = subs.some((s) => cf.problemKey(s.problem) === t.problemKey && (!s.verdict || s.verdict === "TESTING"));
    return { ok: false, error: judging ? "Still being judged. Check again in a few seconds." : "No accepted submission on this problem yet." };
  }
  const duration = Math.max(0, ac.creationTimeSeconds - t.issuedAt.getTime() / 1000);
  const r = await advance(t, "solved", duration);
  const msg =
    r.outcome === "too-slow"
      ? "Accepted, but too slow for the clock: −1 life."
      : `Solved! Score ${r.score}. Next one is 100 harder.`;
  return { ok: true, message: r.alive ? msg : `${msg} Game over — final score ${r.score}.` };
}

/** Skip the current problem: −100 and (except infinite) a life. */
export async function trainingSkip(userId: string): Promise<Result<{ message: string }>> {
  const t = await activeTraining(userId);
  if (!t) return { ok: false, error: "No training running." };
  const r = await advance(t, "skip", 0);
  return { ok: true, message: r.alive ? "Skipped. Next one is 100 easier." : `Out of lives. Final score ${r.score}.` };
}

/** Stop the running training (the score still counts). */
export async function endTraining(userId: string) {
  await db.update(trainings).set({ active: false, endedAt: new Date() }).where(and(eq(trainings.userId, userId), eq(trainings.active, true)));
}

/** Best finished-or-running score per member for a mode (TLE's training leaderboard). */
export async function trainingHighscores(mode: TrainingMode, limit = 10) {
  return db
    .select({
      handle: users.cfHandle,
      rating: users.cfRating,
      score: sql<number>`max(${trainings.score})::int`,
      peak: sql<number>`max(${trainings.peakRating})::int`,
    })
    .from(trainings)
    .innerJoin(users, eq(users.id, trainings.userId))
    .where(and(eq(trainings.mode, mode), eq(users.hidden, false), eq(users.banned, false)))
    .groupBy(users.id)
    .orderBy(desc(sql`max(${trainings.score})`), desc(sql`max(${trainings.peakRating})`))
    .limit(limit);
}

/** A member's best score per mode (for badges). */
export async function bestTraining(userId: string) {
  const rows = await db
    .select({ mode: trainings.mode, score: sql<number>`max(${trainings.score})::int` })
    .from(trainings)
    .where(eq(trainings.userId, userId))
    .groupBy(trainings.mode);
  return Object.fromEntries(rows.map((r) => [r.mode, r.score])) as Partial<Record<TrainingMode, number>>;
}
