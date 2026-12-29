"use server";

import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  clearIcpcTeamSessionCookie,
  findOrLinkIcpcTeamForUser,
  getIcpcContestByShortCode,
  setIcpcTeamSessionCookie,
  verifyPasscode,
} from "@/lib/icpc";
import { getTrustedClientIp } from "@/lib/icpc-judge-invite-core";
import { getIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import { getSharedTeamLoginRateLimiter } from "@/lib/icpc-team-login-limit";

export type LabLoginState = { error?: string };

// Constant dummy scrypt hash so unknown usernames take the same verification time.
const DUMMY_HASH =
  "00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";

async function clientIpKey(): Promise<string> {
  return getTrustedClientIp(await headers());
}

export async function teamPasscodeLoginAction(
  shortCode: string,
  _prev: LabLoginState,
  formData: FormData,
): Promise<LabLoginState> {
  const contest = await getIcpcContestByShortCode(shortCode);
  if (!contest) return { error: "Contest code not found." };

  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const passcode = String(formData.get("passcode") ?? "").trim();
  if (!username || !passcode) {
    return { error: "Enter both your team username and passcode." };
  }

  const [ip, scaling] = await Promise.all([clientIpKey(), getIcpcScalingSettings()]);
  const limiter = getSharedTeamLoginRateLimiter();

  // Atomically reserve per-username verification slot (blocking parallel brute-force/scrypt DoS)
  // while keeping the campus-NAT IP bucket strictly failure-only so 300 teams never block each other.
  const acquired = limiter.tryAcquire({
    contestId: contest.id,
    ip,
    username,
    maxIpAttempts: scaling.natLoginIpCap,
    maxUserAttempts: scaling.teamLoginUserCap,
  });
  if (!acquired.allowed) {
    if (acquired.reason === "ip") {
      return { error: "Too many failed login attempts from this network. Please wait a few minutes and try again." };
    }
    return { error: "Too many failed login attempts for this team. Please wait a few minutes and try again." };
  }

  let verifiedTeamId: string | null = null;
  try {
    const [team] = await db
      .select()
      .from(icpcTeams)
      .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeams.loginUsername, username)))
      .limit(1);

    const ok = await verifyPasscode(passcode, team ? team.passcodeHash : DUMMY_HASH);
    if (!team || !ok) {
      // Only track per-username failure buckets for real teams so random-username spraying cannot evict lockouts.
      limiter.recordFailure({ contestId: contest.id, ip, username, recordUser: Boolean(team) });
      return { error: "Invalid username or passcode. Check your desk sheet and try again." };
    }

    // Successful logins clear the per-team failure counter and never consume campus-NAT IP budget.
    limiter.recordSuccess({ contestId: contest.id, username });
    verifiedTeamId = team.id;
  } finally {
    acquired.release();
  }

  await setIcpcTeamSessionCookie(contest.id, verifiedTeamId);
  redirect(`/icpc/${contest.slug}`);
}

export async function teammateArenaLoginAction(shortCode: string): Promise<LabLoginState> {
  const contest = await getIcpcContestByShortCode(shortCode);
  if (!contest) return { error: "Contest code not found." };

  const user = await currentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/c/${contest.shortCode}`)}`);
  }

  const team = await findOrLinkIcpcTeamForUser(contest.id, user);
  if (!team) {
    return { error: "Your Arena account is not linked to a team in this contest. Use your desk username & passcode instead." };
  }

  await setIcpcTeamSessionCookie(contest.id, team.id);
  redirect(`/icpc/${contest.slug}`);
}

export async function teamLogoutAction(redirectTo = "/icpc"): Promise<void> {
  await clearIcpcTeamSessionCookie();
  const safe = typeof redirectTo === "string" && redirectTo.startsWith("/") && !redirectTo.startsWith("//")
    ? redirectTo
    : "/icpc";
  redirect(safe);
}
