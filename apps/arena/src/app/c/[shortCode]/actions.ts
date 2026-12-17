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

export type LabLoginState = { error?: string };

// Sliding-window rate limiters (separate bounded Maps so random-username spraying cannot evict IP buckets):
// - 60 attempts/5m per (contest, ip)
// - 15 attempts/5m per (contest, ip, username)
const LOGIN_WINDOW_MS = 5 * 60_000;
const MAX_USER_ATTEMPTS = 15;
const MAX_IP_ATTEMPTS = 60;
const MAX_IP_KEYS = 2000;
const MAX_USER_KEYS = 4000;

function getGlobalAttemptsMap(key: string): Map<string, number[]> {
  const g = globalThis as Record<string, unknown>;
  let map = g[key] as Map<string, number[]> | undefined;
  if (!map) {
    map = new Map<string, number[]>();
    g[key] = map;
  }
  return map;
}

const ipAttempts = getGlobalAttemptsMap("__pxlIcpcTeamLoginIpAttempts__");
const userAttempts = getGlobalAttemptsMap("__pxlIcpcTeamLoginUserAttempts__");
// Constant dummy scrypt hash so unknown usernames take the same verification time.
const DUMMY_HASH =
  "00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000";

function checkAndRecordAttempt(
  store: Map<string, number[]>,
  key: string,
  maxAttempts: number,
  maxTrackedKeys: number,
): boolean {
  const now = Date.now();
  const cutoff = now - LOGIN_WINDOW_MS;
  const recent = (store.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= maxAttempts) {
    store.set(key, recent);
    return false;
  }
  recent.push(now);
  store.delete(key);
  store.set(key, recent);
  if (store.size > maxTrackedKeys) {
    for (const [k, ts] of store) {
      if (ts.every((t) => t <= cutoff)) store.delete(k);
    }
    while (store.size > maxTrackedKeys) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  }
  return true;
}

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

  const ip = await clientIpKey();
  const ipKey = `ip:${contest.id}:${ip}`;
  // Enforce IP limit FIRST before recording any per-username bucket.
  if (!checkAndRecordAttempt(ipAttempts, ipKey, MAX_IP_ATTEMPTS, MAX_IP_KEYS)) {
    return { error: "Too many login attempts from this computer. Please wait a few minutes and try again." };
  }
  const userKey = `u:${contest.id}:${ip}:${username}`;
  if (!checkAndRecordAttempt(userAttempts, userKey, MAX_USER_ATTEMPTS, MAX_USER_KEYS)) {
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

  // Successful logins do not count toward the campus-NAT IP brute-force budget.
  userAttempts.delete(userKey);
  const ipHits = ipAttempts.get(ipKey);
  if (ipHits && ipHits.length > 0) {
    ipHits.pop();
    if (ipHits.length === 0) ipAttempts.delete(ipKey);
  }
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
