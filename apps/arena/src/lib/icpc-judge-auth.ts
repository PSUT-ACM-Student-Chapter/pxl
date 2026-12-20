import "server-only";
import { and, eq, gt, ne } from "drizzle-orm";
import { db, icpcContests, icpcJudgeRequests, icpcStaff, kv, users } from "@/db";
import { currentUser, isTestUser, type User } from "./auth";
import { hasAnyIcpcPermission, hasIcpcPermission } from "./icpc";
import { getActiveIcpcJudgeSeat, getContestJudgeInviteConfig } from "./icpc-judge-invite";
import { icpcRolePolicyKvKey, parseIcpcRolePolicy, resolveStaffCapabilities } from "./icpc-roles";
import { hasActiveContestDomjudgeGrant } from "./judge-access";
import { resolveDomjudgeUrl } from "./judge-auth";
import { policyForUser } from "./policy";

export type IcpcJudgeActor =
  | {
      kind: "user";
      user: User;
      actorId: string;
      userId: string;
      seatId: null;
      displayName: string;
      canManage: boolean;
      canDelegateJudges: boolean;
      canManagePolicy: boolean;
      canBalloons: boolean;
      canApproveJudges: boolean;
      canGrantDomjudge: boolean;
      canOpenDomjudge: boolean;
      seatExpiresAtIso: null;
    }
  | {
      kind: "seat";
      user: null;
      actorId: string;
      userId: null;
      seatId: string;
      displayName: string;
      canManage: false;
      canDelegateJudges: false;
      canManagePolicy: false;
      canBalloons: false;
      canApproveJudges: false;
      canGrantDomjudge: false;
      canOpenDomjudge: false;
      seatExpiresAtIso: string;
    };

export type ResolveJudgeActorMode = "minimal" | "live" | "full";

/**
 * Resolve the current Judge Console actor for `contestId`:
 * 1. A signed-in Arena user holding `icpc.judge` or `icpc.manage` for this contest.
 * 2. Otherwise, an approved, non-expired Lab PC Temporary Judge Pass cookie strictly scoped to `contestId`.
 *
 * Pass `mode: "minimal"` (default) for standard actions/heartbeats, `"live"` for console polls
 * (adds `canDelegateJudges` & `canApproveJudges`), or `"full"` for initial page load & approval actions
 * (adds balloons, policy & DOMjudge).
 */
export async function resolveIcpcJudgeActor(
  contestId: string,
  opts?: { mode?: ResolveJudgeActorMode },
): Promise<IcpcJudgeActor | null> {
  const mode = opts?.mode ?? "minimal";
  const user = await currentUser();
  if (user && (await hasAnyIcpcPermission(user, ["icpc.judge", "icpc.manage"], contestId))) {
    const canManage = await hasIcpcPermission(user, "icpc.manage", contestId);
    let canDelegateJudges = canManage;
    let canManagePolicy = false;
    let canBalloons = false;
    let canApproveJudges = canManage;
    let canGrantDomjudge = false;
    let canOpenDomjudge = false;

    if (mode === "live") {
      if (!canManage) {
        const [delegatePerm, inviteCfg] = await Promise.all([
          hasIcpcPermission(user, "icpc.judge.delegate", contestId),
          getContestJudgeInviteConfig(contestId),
        ]);
        canDelegateJudges = delegatePerm;
        canApproveJudges = delegatePerm || Boolean(inviteCfg?.allowJudgeApprovals);
      }
    } else if (mode === "full") {
      const [delegatePerm, balloons, policy, inviteCfg, hasContestDomjudge] = await Promise.all([
        canManage ? Promise.resolve(true) : hasIcpcPermission(user, "icpc.judge.delegate", contestId),
        hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contestId),
        policyForUser(user),
        canManage ? Promise.resolve(null) : getContestJudgeInviteConfig(contestId),
        isTestUser(user) ? Promise.resolve(false) : hasActiveContestDomjudgeGrant(user.id, user.email),
      ]);
      canDelegateJudges = canManage || delegatePerm;
      canManagePolicy = !isTestUser(user) && policy.can("policy.manage");
      canBalloons = balloons;
      canApproveJudges = canDelegateJudges || Boolean(inviteCfg?.allowJudgeApprovals);
      canGrantDomjudge =
        canDelegateJudges && !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));
      canOpenDomjudge =
        !isTestUser(user) &&
        Boolean(resolveDomjudgeUrl()) &&
        (policy.can("judge.access") || hasContestDomjudge);
    }

    return {
      kind: "user",
      user,
      actorId: user.id,
      userId: user.id,
      seatId: null,
      displayName: user.name || user.email,
      canManage,
      canDelegateJudges,
      canManagePolicy,
      canBalloons,
      canApproveJudges,
      canGrantDomjudge,
      canOpenDomjudge,
      seatExpiresAtIso: null,
    };
  }

  const seat = await getActiveIcpcJudgeSeat(contestId);
  if (seat) {
    return {
      kind: "seat",
      user: null,
      actorId: `seat:${seat.id}`,
      userId: null,
      seatId: seat.id,
      displayName: seat.displayName,
      canManage: false,
      canDelegateJudges: false,
      canManagePolicy: false,
      canBalloons: false,
      canApproveJudges: false,
      canGrantDomjudge: false,
      canOpenDomjudge: false,
      seatExpiresAtIso: seat.expiresAt.toISOString(),
    };
  }

  return null;
}

/**
 * Request-independent, uncached authorization recheck for long-lived SSE streams.
 * Never touches `cookies()` or `React.cache()`, so it remains accurate after `GET()` returns.
 */
export async function isIcpcJudgeActorStillAuthorized(
  contestId: string,
  identity: { kind: "user"; userId: string } | { kind: "seat"; seatId: string },
): Promise<boolean> {
  if (identity.kind === "seat") {
    const now = new Date();
    const [row] = await db
      .select({ id: icpcJudgeRequests.id })
      .from(icpcJudgeRequests)
      .innerJoin(icpcContests, eq(icpcJudgeRequests.contestId, icpcContests.id))
      .where(
        and(
          eq(icpcJudgeRequests.id, identity.seatId),
          eq(icpcJudgeRequests.contestId, contestId),
          eq(icpcJudgeRequests.mode, "lab_pass"),
          eq(icpcJudgeRequests.status, "approved"),
          gt(icpcJudgeRequests.expiresAt, now),
          ne(icpcContests.status, "archived"),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  const [userRow] = await db
    .select({
      id: users.id,
      email: users.email,
      cfHandle: users.cfHandle,
      kind: users.kind,
      batch: users.batch,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(eq(users.id, identity.userId))
    .limit(1);

  if (!userRow || userRow.banned) return false;
  if (userRow.testExpiresAt && userRow.testExpiresAt <= new Date()) return false;

  const policy = await policyForUser(userRow);
  if (policy.can("icpc.judge") || policy.can("icpc.manage")) {
    return true;
  }

  const [staffRows, policyKvRows] = await Promise.all([
    db
      .select({ role: icpcStaff.role })
      .from(icpcStaff)
      .where(and(eq(icpcStaff.contestId, contestId), eq(icpcStaff.userId, userRow.id))),
    db
      .select({ value: kv.value })
      .from(kv)
      .where(eq(kv.key, icpcRolePolicyKvKey(contestId)))
      .limit(1),
  ]);
  if (staffRows.length === 0) return false;

  const rolePolicy = parseIcpcRolePolicy(policyKvRows[0]?.value ?? null);
  const caps = resolveStaffCapabilities(
    staffRows.map((r) => r.role),
    rolePolicy,
  );
  return caps.has("icpc.judge") || caps.has("icpc.manage");
}
