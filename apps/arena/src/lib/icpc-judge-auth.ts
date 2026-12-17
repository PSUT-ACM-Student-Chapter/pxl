import "server-only";
import { currentUser, isTestUser, type User } from "./auth";
import { hasAnyIcpcPermission, hasIcpcPermission } from "./icpc";
import { getActiveIcpcJudgeSeat, getContestJudgeInviteConfig } from "./icpc-judge-invite";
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
      canBalloons: false;
      canApproveJudges: false;
      canGrantDomjudge: false;
      canOpenDomjudge: false;
      seatExpiresAtIso: string;
    };

export type ResolveJudgeActorMode = "minimal" | "live" | "full";

/**
 * Resolve the current Judge Console actor for `contestId`:
 * 1. A signed-in Arena user holding `icpc.judge` for this contest.
 * 2. Otherwise, an approved, non-expired Lab PC Temporary Judge Pass cookie strictly scoped to `contestId`.
 *
 * Pass `mode: "minimal"` (default) for standard actions/heartbeats, `"live"` for 5s console polls
 * (adds `canApproveJudges`), or `"full"` for initial page load & approval actions (adds balloons & DOMjudge).
 */
export async function resolveIcpcJudgeActor(
  contestId: string,
  opts?: { mode?: ResolveJudgeActorMode },
): Promise<IcpcJudgeActor | null> {
  const mode = opts?.mode ?? "minimal";
  const user = await currentUser();
  if (user && (await hasIcpcPermission(user, "icpc.judge", contestId))) {
    const canManage = await hasIcpcPermission(user, "icpc.manage", contestId);
    let canBalloons = false;
    let canApproveJudges = canManage;
    let canGrantDomjudge = false;
    let canOpenDomjudge = false;

    if (mode === "live") {
      if (!canManage) {
        const inviteCfg = await getContestJudgeInviteConfig(contestId);
        canApproveJudges = Boolean(inviteCfg?.allowJudgeApprovals);
      }
    } else if (mode === "full") {
      const [balloons, policy, inviteCfg, hasContestDomjudge] = await Promise.all([
        hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contestId),
        policyForUser(user),
        canManage ? Promise.resolve(null) : getContestJudgeInviteConfig(contestId),
        isTestUser(user) ? Promise.resolve(false) : hasActiveContestDomjudgeGrant(user.id, user.email),
      ]);
      canBalloons = balloons;
      canApproveJudges = canManage || Boolean(inviteCfg?.allowJudgeApprovals);
      canGrantDomjudge =
        canManage && !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));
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
      canBalloons: false,
      canApproveJudges: false,
      canGrantDomjudge: false,
      canOpenDomjudge: false,
      seatExpiresAtIso: seat.expiresAt.toISOString(),
    };
  }

  return null;
}
