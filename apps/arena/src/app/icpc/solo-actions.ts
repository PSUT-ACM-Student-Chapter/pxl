"use server";

import { randomBytes } from "node:crypto";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { checkRatedEligibility } from "@pxl/rating";
import {
  db,
  forms,
  icpcContests,
  icpcSubmissionArchives,
  icpcSubmissions,
  icpcTeamMembers,
  icpcTeams,
} from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import { encryptPasscode, getIcpcContestBySlug, hashPasscode, invalidateIcpcCache } from "@/lib/icpc";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { buildIcpcMemberIdentityMatchers } from "@/lib/icpc-form-sync";
import { supportsSoloSelfRegister } from "@/lib/icpc-registration";
import { resolveIcpcContestStatus } from "@/lib/icpc-rules";
import { invalidateIncrementalScoreboard } from "@/lib/icpc-scoreboard-delta";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";

export type SoloRegisterResult =
  | { ok: true; category: "official" | "unofficial"; message: string }
  | { ok: false; error: string };

/**
 * 1-click online self-registration for Solo or Mixed (`both`) ICPC rounds (`registrationMode === "self_register"`).
 * Uses a deterministic per-(contest, user) `loginUsername` inside a transaction so concurrent
 * double-clicks cannot create duplicate seats, blocks duplicate solo+team registration across
 * userId/studentId/email, blocks ephemeral test accounts from rated seats, and classifies
 * out-of-band members automatically as `unofficial` (Out of Competition).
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

  const hasActiveLinkedForm = contest.sourceFormId
    ? await db
        .select({ id: forms.id })
        .from(forms)
        .where(and(eq(forms.id, contest.sourceFormId), isNull(forms.deletedAt), ne(forms.status, "draft")))
        .limit(1)
        .then((rows) => rows.length > 0)
    : false;

  if (!supportsSoloSelfRegister(contest.participantMode, contest.registrationMode, hasActiveLinkedForm)) {
    return {
      ok: false,
      error:
        contest.participantMode === "solo" && hasActiveLinkedForm
          ? "Please complete the linked registration form to register for this contest."
          : "1-click solo self-registration is not enabled for this contest.",
    };
  }

  const effective = await getEffectiveContestState(contest);
  if (effective.status === "draft") {
    return { ok: false, error: "Registration has not opened yet." };
  }
  if (effective.status === "ended" || effective.status === "archived") {
    return { ok: false, error: "This contest has already ended." };
  }

  // Arena Rating only applies to pure Solo rated rounds (not Mixed Team & Solo contests).
  const isRatedRound = contest.participantMode === "solo" && contest.arenaRated;
  const testAccount = isTestUser(user);
  const eligibility = isRatedRound
    ? testAccount
      ? ({ eligible: false as const, reason: "Ephemeral sandbox test accounts join Out of Competition (Unrated)." })
      : checkRatedEligibility(user.arenaRating, {
          ratedMinRating: contest.ratedMinRating,
          ratedMaxRating: contest.ratedMaxRating,
          allowUnrated: contest.allowUnrated,
        })
    : { eligible: true as const };

  const category: "official" | "unofficial" = !isRatedRound
    ? "official"
    : wantRated && eligibility.eligible
      ? "official"
      : "unofficial";

  const displayName = user.cfHandle?.trim() || user.name.trim() || user.email.split("@")[0];
  const loginUsername = `solo-${user.id}`;
  const { effectiveSid, matchers } = buildIcpcMemberIdentityMatchers(user);

  // Fast pre-check before scrypt hashing so repeated clicks from already-registered users burn zero CPU.
  const [preExisting] = await db
    .select({
      teamId: icpcTeams.id,
      teamName: icpcTeams.name,
      category: icpcTeams.category,
      loginUsername: icpcTeams.loginUsername,
    })
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contest.id), or(...matchers)))
    .limit(1);
  if (preExisting) {
    if (preExisting.loginUsername !== loginUsername) {
      return {
        ok: false,
        error: `You are already registered on team "${preExisting.teamName}" in this contest. Withdraw or remove your team entry before registering solo.`,
      };
    }
    const existingCat = preExisting.category === "official" ? "official" : "unofficial";
    return {
      ok: true,
      category: existingCat,
      message: `You are already registered (${existingCat === "official" ? (isRatedRound ? "Rated" : "Official") : "Out of Competition"}).`,
    };
  }

  const passcode = randomBytes(9).toString("base64url");
  const passcodeHash = await hashPasscode(passcode);
  const passcodeEncrypted = encryptPasscode(passcode);

  const txResult = await db.transaction(async (tx) => {
    // Serialize with form-sync inserts for this contest so a user cannot register solo + team simultaneously.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73431, hashtext(${contest.id}))`);

    const [freshContest] = await tx
      .select({
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
        participantMode: icpcContests.participantMode,
        registrationMode: icpcContests.registrationMode,
        activeFormId: forms.id,
      })
      .from(icpcContests)
      .leftJoin(
        forms,
        and(eq(forms.id, icpcContests.sourceFormId), isNull(forms.deletedAt), ne(forms.status, "draft")),
      )
      .where(eq(icpcContests.id, contest.id))
      .limit(1);
    if (!freshContest) {
      return { blocked: "Contest not found." as const };
    }
    if (
      !supportsSoloSelfRegister(
        freshContest.participantMode,
        freshContest.registrationMode,
        Boolean(freshContest.activeFormId),
      )
    ) {
      return { blocked: "1-click solo self-registration is not enabled for this contest." as const };
    }
    const freshStatus = resolveIcpcContestStatus(freshContest.status, freshContest.startsAt, freshContest.endsAt);
    if (freshStatus === "draft") {
      return { blocked: "Registration has not opened yet." as const };
    }
    if (freshStatus === "ended" || freshStatus === "archived") {
      return { blocked: "This contest has already ended." as const };
    }

    const [existing] = await tx
      .select({
        teamId: icpcTeams.id,
        teamName: icpcTeams.name,
        loginUsername: icpcTeams.loginUsername,
        category: icpcTeams.category,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contest.id), or(...matchers)))
      .limit(1);

    if (existing) {
      // Block duplicate solo+team registration clearly if already registered on a team.
      if (existing.loginUsername !== loginUsername) {
        return {
          blocked: `You are already registered on team "${existing.teamName}" for this contest. A student cannot register both solo and on a team.`,
        };
      }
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
      studentId: effectiveSid,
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
      message: `You are already registered (${txResult.category === "official" ? (isRatedRound ? "Rated" : "Official") : "Out of Competition"}).`,
    };
  }

  trackServer(
    user.id,
    "contest_registered",
    { mode: "solo_1click", contest_slug: contest.slug, category },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );
  invalidateIcpcCache();
  invalidateIncrementalScoreboard(contest.id);
  if (contest.promoteInBanner) {
    revalidatePath("/", "layout");
  }
  revalidatePath(`/icpc/${contest.slug}`);
  revalidatePath("/icpc");
  revalidatePath("/contests");

  const msg = !isRatedRound
    ? "Registered! You can enter directly with your Arena account when the contest begins."
    : category === "official"
      ? "Registered as Rated (Official)! You can enter directly with your Arena account when the round begins."
      : wantRated && !eligibility.eligible
        ? `Registered as Out of Competition (Unrated). ${eligibility.reason}`
        : "Registered as Unrated (Practice / Out of Competition).";

  return { ok: true, category, message: msg };
}

/** Withdraw a solo self-registered seat before the contest starts (only when no submissions exist). */
export async function withdrawSoloIcpcAction(
  slug: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (
    (contest.participantMode !== "solo" && contest.participantMode !== "both") ||
    contest.registrationMode !== "self_register"
  ) {
    return { ok: false, error: "Self-withdrawal is only available on open-registration Solo or Mixed contests." };
  }

  const expectedSoloUsername = `solo-${user.id}`;
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73431, hashtext(${contest.id}))`);
    const [fresh] = await tx
      .select({
        status: icpcContests.status,
        startsAt: icpcContests.startsAt,
        endsAt: icpcContests.endsAt,
      })
      .from(icpcContests)
      .where(eq(icpcContests.id, contest.id))
      .limit(1);
    if (!fresh) return { ok: false as const, error: "Contest not found." };

    const effStatus = resolveIcpcContestStatus(fresh.status, fresh.startsAt, fresh.endsAt);
    if (effStatus !== "scheduled" && effStatus !== "draft") {
      return { ok: false as const, error: "You can only withdraw before the contest starts." };
    }

    const [existing] = await tx
      .select({ teamId: icpcTeams.id, loginUsername: icpcTeams.loginUsername })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeamMembers.userId, user.id)))
      .limit(1);
    if (!existing) return { ok: false as const, error: "You are not registered for this contest." };

    // Never delete a multi-member team from the solo withdraw button.
    if (existing.loginUsername !== expectedSoloUsername) {
      return {
        ok: false as const,
        error: "You are registered as part of a team — edit your registration form response or ask an organizer to update your team.",
      };
    }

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
  if (contest.promoteInBanner) {
    revalidatePath("/", "layout");
  }
  revalidatePath(`/icpc/${contest.slug}`);
  revalidatePath("/icpc");
  revalidatePath("/contests");
  return { ok: true, message: "Registration withdrawn." };
}
