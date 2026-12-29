"use server";

import { randomBytes } from "node:crypto";
import { and, count, eq, ilike, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, icpcSubmissions, icpcTeams, judgeJobs } from "@/db";
import { requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import {
  encryptPasscode,
  getIcpcContestBySlug,
  hashPasscode,
  hasIcpcPermission,
} from "@/lib/icpc";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import { clearLoadTestTelemetry, mintLoadTestToken } from "@/lib/icpc-loadtest";
import {
  isLoadTestEnvironmentAllowed,
  LOADTEST_TEAM_USERNAME_PREFIX,
} from "@/lib/icpc-loadtest-core";
import { guardFeatureWrite } from "@/lib/policy";

const PASSCODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateStagingPasscode(): string {
  const bytes = randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += PASSCODE_ALPHABET[bytes[i] % PASSCODE_ALPHABET.length];
    if (i === 3) out += "-";
  }
  return out;
}

export type ProvisionLoadTestTeamsResult =
  | {
      ok: true;
      created: number;
      total: number;
      usernamePrefix: string;
      password: string;
      message: string;
    }
  | { ok: false; error: string };

/**
 * Idempotently provisions `loadtest-team001..N` synthetic guest teams for this staging contest.
 * Uses ONE scrypt hash shared across all synthetic teams so provisioning 300 teams takes <150ms
 * and never spikes VPS CPU. Hard-blocked on production domains.
 */
export async function provisionLoadTestTeamsAction(
  slug: string,
  requestedCount: number,
): Promise<ProvisionLoadTestTeamsResult> {
  const origin = (await baseUrl()).replace(/\/+$/, "");
  if (!isLoadTestEnvironmentAllowed(process.env, [origin])) {
    return { ok: false, error: "Staging Load-Test Studio is disabled in production." };
  }
  const writeGate = await guardFeatureWrite("icpc");
  if (!writeGate.ok) {
    return { ok: false, error: writeGate.error };
  }
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "You need icpc.manage permission for this contest." };
  }

  const targetCount = Math.max(1, Math.min(400, Math.round(Number(requestedCount) || 30)));

  try {
    const password = generateStagingPasscode();
    const [passcodeHash, passcodeEncrypted] = await Promise.all([
      hashPasscode(password),
      Promise.resolve(encryptPasscode(password)),
    ]);

    const { created, total } = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ loginUsername: icpcTeams.loginUsername })
        .from(icpcTeams)
        .where(
          and(
            eq(icpcTeams.contestId, contest.id),
            ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
          ),
        );
      const existingSet = new Set(existingRows.map((r) => r.loginUsername.toLowerCase()));

      // Rotate the shared synthetic password on already-provisioned loadtest-team* rows
      // so pxl-worker loadtest works across all provisioned teams in one command.
      if (existingRows.length > 0) {
        await tx
          .update(icpcTeams)
          .set({ passcodeHash, passcodeEncrypted })
          .where(
            and(
              eq(icpcTeams.contestId, contest.id),
              ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
            ),
          );
      }

      const toInsert: Array<typeof icpcTeams.$inferInsert> = [];
      for (let i = 1; i <= targetCount; i++) {
        const suffix = String(i).padStart(3, "0");
        const loginUsername = `${LOADTEST_TEAM_USERNAME_PREFIX}${suffix}`;
        if (existingSet.has(loginUsername)) continue;
        toInsert.push({
          contestId: contest.id,
          name: `Load Test Team ${suffix}`,
          affiliation: "Staging Load Test",
          category: "guest",
          lab: "LOADTEST",
          seat: `LT-${suffix}`,
          loginUsername,
          passcodeHash,
          passcodeEncrypted,
        });
      }

      // Batch-insert in chunks of 100 and count actual inserted rows (handles concurrent clicks).
      let insertedCount = 0;
      for (let offset = 0; offset < toInsert.length; offset += 100) {
        const chunk = toInsert.slice(offset, offset + 100);
        const inserted = await tx
          .insert(icpcTeams)
          .values(chunk)
          .onConflictDoNothing()
          .returning({ id: icpcTeams.id });
        insertedCount += inserted.length;
      }

      const totalRows = await tx
        .select({ n: count() })
        .from(icpcTeams)
        .where(
          and(
            eq(icpcTeams.contestId, contest.id),
            ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
          ),
        );

      return { created: insertedCount, total: Number(totalRows[0]?.n ?? 0) };
    });

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: `Provisioned ${created} new synthetic load-test teams (${total} total).`,
      details: { created, total, prefix: LOADTEST_TEAM_USERNAME_PREFIX },
    }).catch(() => {});

    revalidatePath(`/icpc/${contest.slug}/admin`, "layout");

    return {
      ok: true,
      created,
      total,
      usernamePrefix: LOADTEST_TEAM_USERNAME_PREFIX,
      password,
      message:
        created > 0
          ? `Provisioned ${created} new synthetic teams (${total} total ready).`
          : `All ${total} synthetic teams already exist — refreshed shared staging passcode.`,
    };
  } catch (err) {
    console.error("[loadtest/provision] failed:", err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      error: "Could not provision synthetic load-test teams.",
    };
  }
}

export type CleanupLoadTestDataResult =
  | { ok: true; deletedTeams: number; message: string }
  | { ok: false; error: string };

/**
 * Deletes ONLY synthetic `loadtest-team*` guest teams (and their synthetic submissions/judgeJobs)
 * plus clears the in-memory telemetry ring buffer. Real contest teams are untouched.
 */
export async function cleanupLoadTestDataAction(
  slug: string,
): Promise<CleanupLoadTestDataResult> {
  const origin = (await baseUrl()).replace(/\/+$/, "");
  if (!isLoadTestEnvironmentAllowed(process.env, [origin])) {
    return { ok: false, error: "Staging Load-Test Studio is disabled in production." };
  }
  const writeGate = await guardFeatureWrite("icpc");
  if (!writeGate.ok) {
    return { ok: false, error: writeGate.error };
  }
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "You need icpc.manage permission for this contest." };
  }

  try {
    const syntheticRows = await db
      .select({ id: icpcTeams.id })
      .from(icpcTeams)
      .where(
        and(
          eq(icpcTeams.contestId, contest.id),
          ilike(icpcTeams.loginUsername, `${LOADTEST_TEAM_USERNAME_PREFIX}%`),
        ),
      );
    const teamIds = syntheticRows.map((r) => r.id);

    let deletedSubs = 0;
    if (teamIds.length > 0) {
      await db.transaction(async (tx) => {
        const subCountRows = await tx
          .select({ n: count() })
          .from(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, contest.id),
              inArray(icpcSubmissions.teamId, teamIds),
            ),
          );
        deletedSubs = Number(subCountRows[0]?.n ?? 0);

        await tx
          .delete(judgeJobs)
          .where(and(eq(judgeJobs.contestId, contest.id), inArray(judgeJobs.teamId, teamIds)));
        await tx
          .delete(icpcSubmissions)
          .where(
            and(
              eq(icpcSubmissions.contestId, contest.id),
              inArray(icpcSubmissions.teamId, teamIds),
            ),
          );
        await tx
          .delete(icpcTeams)
          .where(and(eq(icpcTeams.contestId, contest.id), inArray(icpcTeams.id, teamIds)));
      });
    }

    clearLoadTestTelemetry(contest.id);

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: `Cleaned up ${teamIds.length} synthetic load-test teams (${deletedSubs} submissions) and cleared telemetry.`,
      details: {
        deletedTeams: teamIds.length,
        deletedSubmissions: deletedSubs,
        prefix: LOADTEST_TEAM_USERNAME_PREFIX,
      },
    }).catch(() => {});

    revalidatePath(`/icpc/${contest.slug}/admin`, "layout");

    return {
      ok: true,
      deletedTeams: teamIds.length,
      message:
        teamIds.length > 0
          ? `Removed ${teamIds.length} synthetic teams and ${deletedSubs} synthetic submissions, and cleared live telemetry.`
          : "Cleared in-memory load-test telemetry (no synthetic teams found).",
    };
  } catch (err) {
    console.error("[loadtest/cleanup] failed:", err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      error: "Could not clean up synthetic load-test data.",
    };
  }
}

export type MintBridgeTokenResult =
  | { ok: true; runToken: string; reportUrl: string; expiresInSec: number }
  | { ok: false; error: string };

export async function mintLoadTestBridgeTokenAction(
  slug: string,
): Promise<MintBridgeTokenResult> {
  const origin = (await baseUrl()).replace(/\/+$/, "");
  if (!isLoadTestEnvironmentAllowed(process.env, [origin])) {
    return { ok: false, error: "Staging Load-Test Studio is disabled in production." };
  }
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "You need icpc.manage permission for this contest." };
  }

  return {
    ok: true,
    runToken: mintLoadTestToken(contest.id, "telemetry"),
    reportUrl: `${origin}/api/icpc/${encodeURIComponent(contest.slug)}/loadtest/telemetry`,
    expiresInSec: 7200,
  };
}
