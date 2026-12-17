// Pure ICPC Blind Hour freeze & admin-approval-to-unfreeze rules.

export type IcpcBlindHourPolicy = {
  /** When true (default), once Blind Hour starts, the scoreboard stays frozen even after contest end until an admin explicitly approves unfreezing. */
  requireUnfreezeApproval: boolean;
  /** ISO timestamp of the latest explicit admin unfreeze approval (cleared if frozen again). */
  unfreezeApprovedAt: string | null;
  unfreezeApprovedBy: string | null;
  /** ISO timestamp when an admin manually froze the scoreboard (cleared on unfreeze). */
  manualFrozenAt?: string | null;
};

export const DEFAULT_BLIND_HOUR_POLICY: IcpcBlindHourPolicy = {
  requireUnfreezeApproval: true,
  unfreezeApprovedAt: null,
  unfreezeApprovedBy: null,
  manualFrozenAt: null,
};

export function blindHourKvKey(contestId: string): string {
  return `icpc:blind-hour:${contestId}`;
}

export function parseBlindHourPolicy(raw: string | null | undefined): IcpcBlindHourPolicy {
  if (!raw) return { ...DEFAULT_BLIND_HOUR_POLICY };
  try {
    const parsed = JSON.parse(raw) as Partial<IcpcBlindHourPolicy>;
    return {
      requireUnfreezeApproval:
        typeof parsed.requireUnfreezeApproval === "boolean"
          ? parsed.requireUnfreezeApproval
          : DEFAULT_BLIND_HOUR_POLICY.requireUnfreezeApproval,
      unfreezeApprovedAt:
        typeof parsed.unfreezeApprovedAt === "string" && parsed.unfreezeApprovedAt
          ? parsed.unfreezeApprovedAt
          : null,
      unfreezeApprovedBy:
        typeof parsed.unfreezeApprovedBy === "string" && parsed.unfreezeApprovedBy
          ? parsed.unfreezeApprovedBy
          : null,
      manualFrozenAt:
        typeof parsed.manualFrozenAt === "string" && parsed.manualFrozenAt
          ? parsed.manualFrozenAt
          : null,
    };
  } catch {
    return { ...DEFAULT_BLIND_HOUR_POLICY };
  }
}

export type BlindHourEvaluation = {
  freezeStartsAtMs: number | null;
  /** Effective cutoff timestamp (ms) for hiding verdicts while frozen; handles early manual freeze and 0-minute freeze contests. */
  effectiveFreezeCutoffMs: number | null;
  inBlindHourWindow: boolean;
  approvedAfterFreeze: boolean;
  isEffectivelyFrozen: boolean;
  awaitingUnfreezeApproval: boolean;
};

/**
 * Evaluate whether the scoreboard is currently frozen, accounting for:
 *  - Explicit manual `isFrozenFlag` on the contest row
 *  - Automatic Blind Hour window (`endsAt - freezeMinutesBeforeEnd`)
 *  - `policy.requireUnfreezeApproval` (default true): keeps scoreboard frozen after `endsAt`
 *    until an admin explicitly approves unfreezing (`unfreezeApprovedAt >= freezeStartsAtMs`).
 */
export function evaluateBlindHourState(input: {
  contestStatus: string;
  isFrozenFlag: boolean;
  endsAtMs: number;
  freezeMinutesBeforeEnd: number;
  policy: IcpcBlindHourPolicy;
  nowMs: number;
}): BlindHourEvaluation {
  const freezeMin = Math.max(0, input.freezeMinutesBeforeEnd);
  const freezeStartsAtMs = freezeMin > 0 ? input.endsAtMs - freezeMin * 60_000 : null;

  const approvedMs = input.policy.unfreezeApprovedAt
    ? Date.parse(input.policy.unfreezeApprovedAt)
    : Number.NaN;
  const approvedAfterFreeze =
    freezeStartsAtMs !== null && Number.isFinite(approvedMs) && approvedMs >= freezeStartsAtMs;

  const reachedBlindHour =
    freezeStartsAtMs !== null &&
    input.nowMs >= freezeStartsAtMs &&
    input.contestStatus !== "draft" &&
    input.contestStatus !== "scheduled";

  const inBlindHourWindow =
    reachedBlindHour && input.contestStatus === "running" && input.nowMs < input.endsAtMs;

  let isEffectivelyFrozen = false;
  if (input.isFrozenFlag) {
    isEffectivelyFrozen = true;
  } else if (reachedBlindHour && !approvedAfterFreeze) {
    if (input.nowMs < input.endsAtMs) {
      isEffectivelyFrozen = true;
    } else if (input.policy.requireUnfreezeApproval) {
      isEffectivelyFrozen = true;
    }
  }

  let effectiveFreezeCutoffMs: number | null = null;
  if (isEffectivelyFrozen) {
    const manualFrozenMs =
      input.isFrozenFlag && input.policy.manualFrozenAt
        ? Date.parse(input.policy.manualFrozenAt)
        : Number.NaN;
    const candidates: number[] = [];
    if (freezeStartsAtMs !== null) candidates.push(freezeStartsAtMs);
    if (Number.isFinite(manualFrozenMs)) candidates.push(manualFrozenMs);
    effectiveFreezeCutoffMs = candidates.length > 0 ? Math.min(...candidates) : 0;
  }

  const awaitingUnfreezeApproval =
    isEffectivelyFrozen &&
    input.nowMs >= input.endsAtMs &&
    input.policy.requireUnfreezeApproval &&
    !approvedAfterFreeze;

  return {
    freezeStartsAtMs,
    effectiveFreezeCutoffMs,
    inBlindHourWindow,
    approvedAfterFreeze,
    isEffectivelyFrozen,
    awaitingUnfreezeApproval,
  };
}

/**
 * Extra buffer added to DOMjudge's contest `duration` so Arena (not DOMjudge)
 * enforces the authoritative `endsAt` (and live `+15 min` extensions don't get
 * rejected by DOMjudge).
 */
export const DOMJUDGE_DURATION_HEADROOM_MS = 2 * 3600_000;

/**
 * Compute DOMjudge's `scoreboard_freeze_duration` when DOMjudge's contest end is extended
 * by `DOMJUDGE_DURATION_HEADROOM_MS` past Arena's `endsAt`. Without adding headroom, DOMjudge
 * would freeze after Arena's contest has already ended instead of at Arena's Blind Hour.
 */
export function computeDomjudgeFreezeBeforeEndMs(
  startsAt: Date,
  endsAt: Date,
  freezeMinutesBeforeEnd: number,
): number {
  const startMs = startsAt.getTime();
  const endMs = endsAt.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(freezeMinutesBeforeEnd)) {
    return 0;
  }
  const freezeMs = Math.max(0, Math.floor(freezeMinutesBeforeEnd)) * 60_000;
  if (freezeMs <= 0) return 0;
  const djDurationMs = Math.max(0, endMs - startMs) + DOMJUDGE_DURATION_HEADROOM_MS;
  const targetFreezeMs = freezeMs + DOMJUDGE_DURATION_HEADROOM_MS;
  // DOMjudge requires freeze duration strictly less than total contest duration.
  if (djDurationMs <= 60_000) return 0;
  return Math.min(targetFreezeMs, djDurationMs - 60_000);
}
