import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, handleChecks, problems, ratingChanges, solves, users } from "@/db";
import * as cf from "./cf";
import { clearAutoBadges } from "./badges";
import { handleTaken, syncProblems } from "./sync";
import { claimTleFor } from "./tle-legacy";

// Proving you own a Codeforces handle: we pick a problem, you submit anything
// that fails to compile to it within 10 minutes, we see it via user.status.

export const CHECK_MINUTES = 10;

export type CheckResult = { ok: true } | { ok: false; error: string };

/** Step 1 of linking a handle: pick an 800 problem the member must submit a compile error to. */
export async function startHandleCheck(userId: string, rawHandle: string): Promise<CheckResult> {
  const handle = rawHandle.trim();
  if (!cf.HANDLE_RE.test(handle)) return { ok: false, error: "That doesn't look like a Codeforces handle." };

  let info: cf.CfUser;
  try {
    [info] = await cf.userInfo([handle]);
  } catch (e) {
    if (cf.missingHandle(e)) return { ok: false, error: `No Codeforces user called "${handle}".` };
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }
  if (await handleTaken(info.handle, userId)) {
    return { ok: false, error: "That handle is already linked to another Arena account. Ask an admin if it's yours." };
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(problems);
  if (!n) await syncProblems();
  const [problem] = await db
    .select()
    .from(problems)
    .where(eq(problems.rating, 800))
    .orderBy(sql`random()`)
    .limit(1);
  if (!problem) return { ok: false, error: "Couldn't load problems from Codeforces. Try again in a minute." };

  const now = new Date();
  const values = {
    userId,
    handle: info.handle,
    contestId: problem.contestId,
    problemIndex: problem.index,
    problemName: problem.name,
    startedAt: now,
    expiresAt: new Date(now.getTime() + CHECK_MINUTES * 60_000),
  };
  await db.insert(handleChecks).values(values).onConflictDoUpdate({ target: handleChecks.userId, set: values });
  return { ok: true };
}

/** Step 2: look for that compile error; on success link the handle and wipe the old handle's data. */
export async function confirmHandleCheck(userId: string): Promise<CheckResult> {
  const [check] = await db.select().from(handleChecks).where(eq(handleChecks.userId, userId));
  if (!check) return { ok: false, error: "No check in progress. Start again." };

  let subs: cf.CfSubmission[];
  try {
    subs = await cf.userStatus(check.handle, 1, 30);
  } catch {
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }
  // Allow a little clock skew between us and Codeforces.
  const from = check.startedAt.getTime() / 1000 - 60;
  const to = check.expiresAt.getTime() / 1000 + 60;
  const proof = subs.find(
    (s) =>
      s.problem.contestId === check.contestId &&
      s.problem.index === check.problemIndex &&
      s.verdict === "COMPILATION_ERROR" &&
      s.creationTimeSeconds >= from &&
      s.creationTimeSeconds <= to,
  );
  if (!proof) {
    if (check.expiresAt < new Date()) return { ok: false, error: "Time's up and no compile error was found. Start a new check." };
    const judging = subs.some(
      (s) => s.problem.contestId === check.contestId && s.problem.index === check.problemIndex && s.verdict === "TESTING",
    );
    return {
      ok: false,
      error: judging
        ? "Your submission is still being judged. Check again in a few seconds."
        : "No compile error on that problem yet. Make sure you submitted from the right account.",
    };
  }
  if (await handleTaken(check.handle, userId)) {
    return { ok: false, error: "That handle was just linked to another account." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        cfHandle: check.handle,
        cfHandleLower: check.handle.toLowerCase(),
        cfVerifiedAt: new Date(),
        cfLastSubmissionId: null,
        cfSyncedAt: null,
        lastSolvedAt: null,
      })
      .where(eq(users.id, userId));
    await tx.delete(handleChecks).where(eq(handleChecks.userId, userId));
    // Relinking starts from a clean slate; the import brings back this handle's history.
    await tx.delete(solves).where(eq(solves.userId, userId));
    await tx.delete(ratingChanges).where(eq(ratingChanges.userId, userId));
  });
  await clearAutoBadges(userId);
  // Points from the old TLE bot, if this handle had any.
  await claimTleFor(userId).catch((e) => console.error("tle claim failed", e));
  return { ok: true };
}
