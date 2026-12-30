import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, handleChecks, problems, ratingChanges, solves, userCfHandleAliases, users } from "@/db";
import * as cf from "./cf";
import { isPgUniqueViolation, syncAliasesOnHandleChange } from "./cf-handles";
import { isSameAccountHandleVerification } from "./cf-handles-rules";
import { clearAutoBadges } from "./badges";
import { trackServer } from "./posthog-server";
import { handleTaken, syncProblems } from "./sync";
import { claimTleFor } from "./tle-legacy";

// Proving you own a Codeforces handle: we pick a problem, you submit anything
// that fails to compile to it within 10 minutes, we see it via user.status.

export const CHECK_MINUTES = 10;

export type CheckResult =
  | { ok: true; claimed?: boolean }
  | { ok: false; error: string; status?: "no_check" | "cf_down" | "expired" | "judging" | "pending" | "taken" };
type VerifyTrackOpts = { isTestAccount?: boolean; isRelink?: boolean; silentPoll?: boolean };

/** Step 1 of linking a handle: pick an 800 problem the member must submit a compile error to. */
export async function startHandleCheck(
  userId: string,
  rawHandle: string,
  opts?: VerifyTrackOpts,
): Promise<CheckResult> {
  const handle = rawHandle.trim();
  if (!cf.HANDLE_RE.test(handle)) return { ok: false, error: "That doesn't look like a Codeforces handle." };

  let info: cf.CfUser;
  try {
    [info] = await cf.userInfo([handle]);
  } catch (e) {
    if (cf.missingHandle(e)) {
      trackServer(userId, "handle_verification_failed", { stage: "start", reason: "invalid_handle" }, opts);
      return { ok: false, error: `No Codeforces user called "${handle}".` };
    }
    trackServer(userId, "handle_verification_failed", { stage: "start", reason: "cf_down" }, opts);
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }
  if (await handleTaken(info.handle, userId)) {
    trackServer(userId, "handle_verification_failed", { stage: "start", reason: "taken" }, opts);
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
  if (!problem) {
    trackServer(userId, "handle_verification_failed", { stage: "start", reason: "cf_down" }, opts);
    return { ok: false, error: "Couldn't load problems from Codeforces. Try again in a minute." };
  }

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
  trackServer(userId, "handle_verification_started", { is_relink: Boolean(opts?.isRelink) }, opts);
  return { ok: true };
}

/** Step 2: look for that compile error; on success link the handle (preserving history on same-account CF renames). */
export async function confirmHandleCheck(userId: string, opts?: VerifyTrackOpts): Promise<CheckResult> {
  const [check] = await db.select().from(handleChecks).where(eq(handleChecks.userId, userId));
  if (!check) {
    if (!opts?.silentPoll) {
      trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "no_check" }, opts);
    }
    return { ok: false, status: "no_check", error: "No check in progress. Start again." };
  }

  let subs: cf.CfSubmission[];
  try {
    subs = await cf.userStatus(check.handle, 1, 30);
  } catch {
    if (!opts?.silentPoll) {
      trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "cf_down" }, opts);
    }
    return { ok: false, status: "cf_down", error: "Codeforces didn't answer. Try again in a minute." };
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
    if (check.expiresAt < new Date()) {
      trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "timeout" }, opts);
      return { ok: false, status: "expired", error: "Time's up and no compile error was found. Start a new check." };
    }
    const judging = subs.some(
      (s) => s.problem.contestId === check.contestId && s.problem.index === check.problemIndex && s.verdict === "TESTING",
    );
    if (!opts?.silentPoll) {
      trackServer(
        userId,
        "handle_verification_failed",
        { stage: "confirm", reason: judging ? "still_judging" : "not_found" },
        opts,
      );
    }
    return {
      ok: false,
      status: judging ? "judging" : "pending",
      error: judging
        ? "Your submission is still being judged. Check again in a few seconds."
        : "No compile error on that problem yet. Make sure you submitted from the right account.",
    };
  }
  if (await handleTaken(check.handle, userId)) {
    trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "taken" }, opts);
    return { ok: false, status: "taken", error: "That handle was just linked to another account." };
  }

  // Detect whether this re-link is a Codeforces handle rename of the exact same account
  // (e.g. annual New Year Magic rename) so we preserve solves, rating history, and badges.
  const [prevUser] = await db
    .select({ cfHandle: users.cfHandle, cfHandleLower: users.cfHandleLower })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  let verifiedSameAccountRename = false;
  const checkLower = check.handle.toLowerCase();
  if (prevUser?.cfHandle) {
    const prevLower = prevUser.cfHandle.toLowerCase();
    if (prevLower === checkLower) {
      verifiedSameAccountRename = true;
    } else {
      try {
        const [resolved] = await cf.userInfo([prevUser.cfHandle], { checkHistoricHandles: true });
        if (resolved?.handle.toLowerCase() === checkLower) {
          verifiedSameAccountRename = true;
        }
      } catch (e) {
        // Only treat an unresolvable/deleted old handle as a different account; never wipe
        // solves/ratings on a transient Codeforces outage or timeout.
        if (!cf.missingHandle(e)) {
          if (!opts?.silentPoll) {
            trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "cf_down" }, opts);
          }
          return { ok: false, status: "cf_down", error: "Codeforces didn't answer. Try again in a minute." };
        }
      }
    }
  }

  let claimResult: {
    outcome: "claimed" | "already_linked" | "cancelled" | "taken";
    preservedHistory: boolean;
  };
  try {
    claimResult = await db.transaction(async (tx) => {
      // Re-check uniqueness inside the transaction so a concurrent claim during CF HTTP calls cannot throw 23505.
      const [otherOwner] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.cfHandleLower, checkLower), sql`${users.id} <> ${userId}`))
        .limit(1);
      if (otherOwner) return { outcome: "taken" as const, preservedHistory: false };

      // Claim the exact active check atomically before touching users/solves so a concurrent
      // confirmCheck + pollHandleCheck or handle switch cannot link an abandoned handle or wipe solves.
      const removed = await tx
        .delete(handleChecks)
        .where(
          and(
            eq(handleChecks.userId, userId),
            eq(handleChecks.handle, check.handle),
            eq(handleChecks.startedAt, check.startedAt),
          ),
        )
        .returning({ userId: handleChecks.userId });
      if (removed.length === 0) {
        const [current] = await tx
          .select({ cfHandleLower: users.cfHandleLower })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        return {
          outcome: current?.cfHandleLower === checkLower ? ("already_linked" as const) : ("cancelled" as const),
          preservedHistory: false,
        };
      }

      // Re-read current handle inside tx so concurrent sync auto-migration preserves history
      // while concurrent admin unlink still triggers a clean link.
      const [currentUser] = await tx
        .select({ cfHandle: users.cfHandle, cfHandleLower: users.cfHandleLower })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      const preserve = isSameAccountHandleVerification({
        prevHandle: prevUser?.cfHandle,
        currentHandle: currentUser?.cfHandle,
        targetHandle: check.handle,
        verifiedSameAccountRename,
      });

      if (preserve) {
        await tx
          .update(users)
          .set({
            cfHandle: check.handle,
            cfHandleLower: checkLower,
            cfVerifiedAt: new Date(),
          })
          .where(eq(users.id, userId));
        await syncAliasesOnHandleChange(tx, userId, currentUser?.cfHandle, currentUser?.cfHandleLower, check.handle);
        return { outcome: "claimed" as const, preservedHistory: true };
      }

      await tx
        .update(users)
        .set({
          cfHandle: check.handle,
          cfHandleLower: checkLower,
          cfVerifiedAt: new Date(),
          cfLastSubmissionId: null,
          cfSyncedAt: null,
          lastSolvedAt: null,
        })
        .where(eq(users.id, userId));
      // Switching to a different Codeforces account: drop previous aliases and start from a clean slate.
      await tx.delete(userCfHandleAliases).where(eq(userCfHandleAliases.userId, userId));
      await tx.delete(userCfHandleAliases).where(eq(userCfHandleAliases.handleLower, checkLower));
      await tx.delete(solves).where(eq(solves.userId, userId));
      await tx.delete(ratingChanges).where(eq(ratingChanges.userId, userId));
      return { outcome: "claimed" as const, preservedHistory: false };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "taken" }, opts);
      return { ok: false, status: "taken", error: "That handle was just linked to another account." };
    }
    throw err;
  }
  if (claimResult.outcome === "taken") {
    trackServer(userId, "handle_verification_failed", { stage: "confirm", reason: "taken" }, opts);
    return { ok: false, status: "taken", error: "That handle was just linked to another account." };
  }
  if (claimResult.outcome === "already_linked") {
    return { ok: true, claimed: false };
  }
  if (claimResult.outcome === "cancelled") {
    return { ok: false, status: "no_check", error: "No check in progress. Start again." };
  }
  if (!claimResult.preservedHistory) {
    await clearAutoBadges(userId);
  }
  // Points from the old TLE bot, if this handle had any.
  const claimedTle = await claimTleFor(userId).catch((e) => {
    console.error("tle claim failed", e);
    return null;
  });
  const elapsedSec = Math.max(0, Math.round((Date.now() - check.startedAt.getTime()) / 1000));
  trackServer(
    userId,
    "handle_verification_succeeded",
    {
      elapsed_sec: elapsedSec,
      duration_sec: elapsedSec,
      is_relink: Boolean(opts?.isRelink),
      claimed_tle_gp: Boolean(claimedTle),
    },
    { isTestAccount: opts?.isTestAccount, $set: { is_verified: true } },
  );
  return { ok: true, claimed: true };
}
