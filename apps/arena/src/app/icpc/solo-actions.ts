"use server";

import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { checkRatedEligibility } from "@pxl/rating";
import { db, icpcContests, icpcSubmissionArchives, icpcSubmissions, icpcTeamMembers, icpcTeams } from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import { encryptPasscode, getIcpcContestBySlug, hashPasscode, invalidateIcpcCache } from "@/lib/icpc";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { resolveEffectiveContestState } from "@/lib/icpc-rules";
import { invalidateIncrementalScoreboard } from "@/lib/icpc-scoreboard-delta";
import { guardFeatureWrite } from "@/lib/policy";

export type SoloRegisterResult =
  | { ok: true; category: "official" | "unofficial"; message: string }
  | { ok: false; error: string };

/**
 * 1-click online self-registration for Solo ICPC rounds (`registrationMode === "self_register"`).
 * Uses a deterministic per-(contest, user) `loginUsername` inside a transaction so concurrent
 * double-clicks cannot create duplicate seats, blocks ephemeral test accounts from rated seats,
 * and classifies out-of-band members automatically as `unofficial` (Out of Competition).
 */
export async function selfRegisterSoloIcpcAction(
  slug: string,
  wantRated: boolean,
): Promise<SoloRegisterResult> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  if (user.banned) return { ok: false, error: "Banned accounts cannot register for contests." };

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (contest.participantMode !== "solo" || contest.registrationMode !== "self_register") {
    return { ok: false, error: "Online self-registration is only available for online Solo contests." };
  }

  const effective = await getEffectiveContestState(contest);
  if (effective.status === "draft") {
    return { ok: false, error: "Registration has not opened yet." };
  }
  if (effective.status === "ended" || effective.status === "archived") {
    return { ok: false, error: "This contest has already ended." };
  }

  const testAccount = isTestUser(user);
  const eligibility = contest.arenaRated
    ? testAccount
      ? ({ eligible: false as const, reason: "Ephemeral sandbox test accounts join Out of Competition (Unrated)." })
      : checkRatedEligibility(user.arenaRating, {
          ratedMinRating: contest.ratedMinRating,
          ratedMaxRating: contest.ratedMaxRating,
          allowUnrated: contest.allowUnrated,
        })
    : { eligible: true as const };

  // Unrated Solo rounds register everyone as "official" so they appear ranked on the scoreboard.
  const category: "official" | "unofficial" = !contest.arenaRated
    ? "official"
    : wantRated && eligibility.eligible
      ? "official"
      : "unofficial";

  const passcode = randomBytes(9).toString("base64url");
  const passcodeHash = await hashPasscode(passcode);
  const passcodeEncrypted = encryptPasscode(passcode);
  const displayName = user.cfHandle?.trim() || user.name.trim() || user.email.split("@")[0];
  // Deterministic username hits unique index `icpc_teams_contest_username_uniq` on concurrent clicks.
  const loginUsername = `solo-${user.id}`;

  const txResult = await db.transaction(async (tx) => {
    const [freshContest] = await tx
      .select({
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        isFrozen: icpcContests.isFrozen,
        freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contest.id))
      .limit(1);
    if (!freshContest) {
      return { blocked: "Contest not found." as const };
    }
    const freshEffective = resolveEffectiveContestState(freshContest, Date.now());
    if (freshEffective.status === "draft") {
      return { blocked: "Registration has not opened yet." as const };
    }
    if (freshEffective.status === "ended" || freshEffective.status === "archived") {
      return { blocked: "This contest has already ended." as const };
    }

    const [existing] = await tx
      .select({ teamId: icpcTeams.id, category: icpcTeams.category })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeamMembers.userId, user.id)))
      .limit(1);

    if (existing) {
      return {
        blocked: null,
        alreadyExisted: true as const,
        category: (existing.category === "official" ? "official" : "unofficial") as "official" | "unofficial",
      };
    }

    const inserted = await tx
      .insert(icpcTeams)
      .values({
        contestId: contest.id,
        name: displayName,
        affiliation: user.batch ? `PSUT · Batch ${user.batch}` : "PSUT",
        category,
        loginUsername,
        passcodeHash,
        passcodeEncrypted,
      })
      .onConflictDoNothing({ target: [icpcTeams.contestId, icpcTeams.loginUsername] })
      .returning({ id: icpcTeams.id, category: icpcTeams.category });

    if (inserted.length === 0) {
      const [concurrent] = await tx
        .select({ category: icpcTeams.category })
        .from(icpcTeams)
        .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeams.loginUsername, loginUsername)))
        .limit(1);
      return {
        blocked: null,
        alreadyExisted: true as const,
        category: (concurrent?.category === "official" ? "official" : "unofficial") as "official" | "unofficial",
      };
    }

    await tx.insert(icpcTeamMembers).values({
      teamId: inserted[0].id,
      userId: user.id,
      displayName: user.name,
      email: user.email,
      studentId: user.studentId,
    });

    return { blocked: null, alreadyExisted: false as const, category };
  });

  if (txResult.blocked) {
    return { ok: false, error: txResult.blocked };
  }

  if (txResult.alreadyExisted) {
    return {
      ok: true,
      category: txResult.category,
      message: `You are already registered (${txResult.category === "official" ? (contest.arenaRated ? "Rated" : "Official") : "Out of Competition"}).`,
    };
  }

  invalidateIcpcCache();
  invalidateIncrementalScoreboard(contest.id);
  revalidatePath(`/icpc/${contest.slug}`);

  const msg = !contest.arenaRated
    ? "Registered! You can enter directly with your Arena account when the round begins."
    : category === "official"
      ? "Registered as Rated (Official)! You can enter directly with your Arena account when the round begins."
      : wantRated && !eligibility.eligible
        ? `Registered as Out of Competition (Unrated). ${eligibility.reason}`
        : "Registered as Unrated (Practice / Out of Competition).";

  return { ok: true, category, message: msg };
}

/** Withdraw from a Solo self-registered contest before it starts (only when no submissions exist). */
export async function withdrawSoloIcpcAction(
  slug: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (contest.participantMode !== "solo" || contest.registrationMode !== "self_register") {
    return { ok: false, error: "Self-withdrawal is only available on self-registered Solo contests." };
  }

  const outcome = await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        freezeMinutesBeforeEnd: icpcContests.freezeMinutesBeforeEnd,
        isFrozen: icpcContests.isFrozen,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contest.id))
      .limit(1);
    if (!fresh) return { ok: false as const, error: "Contest not found." };

    const eff = resolveEffectiveContestState(fresh);
    if (eff.status !== "scheduled" && eff.status !== "draft") {
      return { ok: false as const, error: "You can only withdraw before the contest starts." };
    }

    const [existing] = await tx
      .select({ teamId: icpcTeams.id })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeamMembers.userId, user.id)))
      .limit(1);
    if (!existing) return { ok: false as const, error: "You are not registered for this contest." };

    const [nativeSub, archiveSub] = await Promise.all([
      tx
        .select({ id: icpcSubmissions.id })
        .from(icpcSubmissions)
        .where(and(eq(icpcSubmissions.contestId, contest.id), eq(icpcSubmissions.teamId, existing.teamId)))
        .limit(1),
      tx
        .select({ id: icpcSubmissionArchives.id })
        .from(icpcSubmissionArchives)
        .where(and(eq(icpcSubmissionArchives.contestId, contest.id), eq(icpcSubmissionArchives.teamId, existing.teamId)))
        .limit(1),
    ]);
    if (nativeSub.length > 0 || archiveSub.length > 0) {
      return { ok: false as const, error: "Cannot withdraw after submitting." };
    }

    await tx.delete(icpcTeams).where(eq(icpcTeams.id, existing.teamId));
    return { ok: true as const };
  });

  if (!outcome.ok) return outcome;

  invalidateIcpcCache();
  invalidateIncrementalScoreboard(contest.id);
  revalidatePath(`/icpc/${contest.slug}`);
  return { ok: true, message: "Registration withdrawn." };
}
