"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  clearIcpcTeamSessionCookie,
  getIcpcContestByShortCode,
  setIcpcTeamSessionCookie,
  verifyPasscode,
} from "@/lib/icpc";

export type LabLoginState = { error?: string };

// Sliding-window rate limiter per (contestId, username): max 15 attempts per 5 min.
const LOGIN_WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 15;
const loginAttempts = new Map<string, number[]>();
// Constant dummy scrypt hash so unknown usernames take the same verification time.
const DUMMY_HASH =
  "00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";

function checkAndRecordAttempt(key: string): boolean {
  const now = Date.now();
  const cutoff = now - LOGIN_WINDOW_MS;
  const recent = (loginAttempts.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= MAX_ATTEMPTS) {
    loginAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  loginAttempts.set(key, recent);
  if (loginAttempts.size > 2000) {
    for (const [k, ts] of loginAttempts) {
      if (ts.every((t) => t <= cutoff)) loginAttempts.delete(k);
    }
  }
  return true;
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

  if (!checkAndRecordAttempt(`${contest.id}:${username}`)) {
    return { error: "Too many login attempts for this team. Please wait a few minutes and try again." };
  }

  const [team] = await db
    .select()
    .from(icpcTeams)
    .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeams.loginUsername, username)))
    .limit(1);

  const ok = await verifyPasscode(passcode, team ? team.passcodeHash : DUMMY_HASH);
  if (!team || !ok) {
    return { error: "Invalid username or passcode. Check your desk sheet and try again." };
  }

  loginAttempts.delete(`${contest.id}:${username}`);
  await setIcpcTeamSessionCookie(contest.id, team.id);
  redirect(`/icpc/${contest.slug}`);
}

export async function teammateArenaLoginAction(shortCode: string): Promise<LabLoginState> {
  const contest = await getIcpcContestByShortCode(shortCode);
  if (!contest) return { error: "Contest code not found." };

  const user = await currentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/c/${contest.shortCode}`)}`);
  }

  const [membership] = await db
    .select({ teamId: icpcTeams.id })
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(eq(icpcTeams.contestId, contest.id), eq(icpcTeamMembers.userId, user.id)))
    .limit(1);

  if (!membership) {
    return { error: "Your Arena account is not linked to a team in this contest. Use your desk username & passcode instead." };
  }

  await setIcpcTeamSessionCookie(contest.id, membership.teamId);
  redirect(`/icpc/${contest.slug}`);
}

export async function teamLogoutAction(redirectTo = "/icpc"): Promise<void> {
  await clearIcpcTeamSessionCookie();
  redirect(redirectTo);
}
