// Pure ICPC Blind Hour freeze & admin-approval-to-unfreeze rules.

export type IcpcFreezeMode = "duration" | "at_time" | "off";

export type IcpcBlindHourPolicy = {
  /** When true (default), once Blind Hour starts, the scoreboard stays frozen even after contest end until an admin explicitly approves unfreezing. */
  requireUnfreezeApproval: boolean;
  /** ISO timestamp of the latest explicit admin unfreeze approval (cleared if frozen again). */
  unfreezeApprovedAt: string | null;
  unfreezeApprovedBy: string | null;
  /** ISO timestamp when an admin manually froze the scoreboard (cleared on unfreeze). */
  manualFrozenAt?: string | null;
  /** Optional explicit ISO timestamp when auto-freeze starts (overrides relative `freezeMinutesBeforeEnd` when set). */
  scheduledFreezeAt?: string | null;
};

export const DEFAULT_BLIND_HOUR_POLICY: IcpcBlindHourPolicy = {
  requireUnfreezeApproval: true,
  unfreezeApprovedAt: null,
  unfreezeApprovedBy: null,
  manualFrozenAt: null,
  scheduledFreezeAt: null,
};

export function blindHourKvKey(contestId: string): string {
  return `icpc:blind-hour:${contestId}`;
}

function parseOptionalIso(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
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
      scheduledFreezeAt: parseOptionalIso(parsed.scheduledFreezeAt),
    };
  } catch {
    return { ...DEFAULT_BLIND_HOUR_POLICY };
  }
}

export function resolveScheduledFreezeStartMs(
  endsAtMs: number,
  freezeMinutesBeforeEnd: number,
  scheduledFreezeAt?: string | null,
): { freezeMode: IcpcFreezeMode; freezeStartsAtMs: number | null } {
  if (scheduledFreezeAt) {
    const atMs = Date.parse(scheduledFreezeAt);
    if (Number.isFinite(atMs)) {
      return { freezeMode: "at_time", freezeStartsAtMs: atMs };
    }
  }
  const freezeMin = Math.max(0, Number.isFinite(freezeMinutesBeforeEnd) ? freezeMinutesBeforeEnd : 0);
  if (freezeMin > 0 && Number.isFinite(endsAtMs)) {
    return { freezeMode: "duration", freezeStartsAtMs: endsAtMs - freezeMin * 60_000 };
  }
  return { freezeMode: "off", freezeStartsAtMs: null };
}

export function computeEffectiveFreezeMinutes(
  endsAtMs: number,
  freezeStartsAtMs: number | null,
): number {
  if (freezeStartsAtMs === null || !Number.isFinite(endsAtMs) || !Number.isFinite(freezeStartsAtMs)) {
    return 0;
  }
  return Math.max(0, Math.round((endsAtMs - freezeStartsAtMs) / 60_000));
}

export type BlindHourEvaluation = {
  freezeMode: IcpcFreezeMode;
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
 *  - Automatic Blind Hour window (`policy.scheduledFreezeAt` or `endsAt - freezeMinutesBeforeEnd`)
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
  const { freezeMode, freezeStartsAtMs } = resolveScheduledFreezeStartMs(
    input.endsAtMs,
    input.freezeMinutesBeforeEnd,
    input.policy.scheduledFreezeAt,
  );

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
    freezeMode,
    freezeStartsAtMs,
    effectiveFreezeCutoffMs,
    inBlindHourWindow,
    approvedAfterFreeze,
    isEffectivelyFrozen,
    awaitingUnfreezeApproval,
  };
}

export type FreezeChangeImpact = {
  currentMode: IcpcFreezeMode;
  currentFreezeStartsAtMs: number | null;
  currentFreezeDurationMin: number;
  nextMode: IcpcFreezeMode;
  nextFreezeStartsAtMs: number | null;
  nextFreezeDurationMin: number;
  willFreezeImmediately: boolean;
  willUnfreezeImmediately: boolean;
  outsideWindow: "before_start" | "after_end" | null;
  freezeTimeChanged: boolean;
};

/** Pure impact preview used by Admin Studio confirmations before committing freeze or schedule edits. */
export function evaluateFreezeChangeImpact(input: {
  contestStatus: string;
  isFrozenFlag: boolean;
  isEffectivelyFrozen: boolean;
  requireUnfreezeApproval?: boolean;
  startsAtMs: number;
  endsAtMs: number;
  freezeMinutesBeforeEnd: number;
  scheduledFreezeAt: string | null;
  nextStartsAtMs: number;
  nextEndsAtMs: number;
  nextFreezeMinutesBeforeEnd: number;
  nextScheduledFreezeAt: string | null;
  nowMs: number;
}): FreezeChangeImpact {
  const cur = resolveScheduledFreezeStartMs(
    input.endsAtMs,
    input.freezeMinutesBeforeEnd,
    input.scheduledFreezeAt,
  );
  const next = resolveScheduledFreezeStartMs(
    input.nextEndsAtMs,
    input.nextFreezeMinutesBeforeEnd,
    input.nextScheduledFreezeAt,
  );
  const currentFreezeDurationMin = computeEffectiveFreezeMinutes(input.endsAtMs, cur.freezeStartsAtMs);
  const nextFreezeDurationMin = computeEffectiveFreezeMinutes(input.nextEndsAtMs, next.freezeStartsAtMs);

  const canAutoFreezeNow =
    input.contestStatus === "running" ||
    (input.contestStatus === "ended" && input.requireUnfreezeApproval !== false);
  const willFreezeImmediately =
    canAutoFreezeNow &&
    !input.isEffectivelyFrozen &&
    next.freezeStartsAtMs !== null &&
    input.nowMs >= next.freezeStartsAtMs;
  const willUnfreezeImmediately =
    input.isEffectivelyFrozen &&
    !input.isFrozenFlag &&
    (next.freezeStartsAtMs === null || input.nowMs < next.freezeStartsAtMs);

  let outsideWindow: "before_start" | "after_end" | null = null;
  if (next.freezeStartsAtMs !== null) {
    if (next.freezeStartsAtMs <= input.nextStartsAtMs) outsideWindow = "before_start";
    else if (next.freezeStartsAtMs >= input.nextEndsAtMs) outsideWindow = "after_end";
  }

  return {
    currentMode: cur.freezeMode,
    currentFreezeStartsAtMs: cur.freezeStartsAtMs,
    currentFreezeDurationMin,
    nextMode: next.freezeMode,
    nextFreezeStartsAtMs: next.freezeStartsAtMs,
    nextFreezeDurationMin,
    willFreezeImmediately,
    willUnfreezeImmediately,
    outsideWindow,
    freezeTimeChanged: cur.freezeStartsAtMs !== next.freezeStartsAtMs,
  };
}

export type ResolvedNextFreezeSchedule = {
  nextScheduledFreezeAt: string | null;
  nextFreezeMinutesBeforeEnd: number;
  pinnedFreezeOnExtend: boolean;
};

/**
 * Pure shared resolver for the resulting freeze schedule after a contest window or freeze edit.
 * Used by both `updateIcpcContestSettingsAction` (server) and `AdminContestStudio` (confirmation preview)
 * so previews and persisted state never drift.
 */
export function resolveNextFreezeSchedule(input: {
  prevStartsAtMs: number;
  prevEndsAtMs: number;
  prevFreezeMinutesBeforeEnd: number;
  prevScheduledFreezeAt: string | null;
  prevIsEffectivelyFrozen: boolean;
  prevApprovedAfterFreeze?: boolean;
  nextStartsAtMs: number;
  nextEndsAtMs: number;
  explicitFreezeMinutesBeforeEnd?: number;
  explicitScheduledFreezeAt?: string | null;
  preserveFreezeOnExtend?: boolean;
}): ResolvedNextFreezeSchedule {
  const prevResolved = resolveScheduledFreezeStartMs(
    input.prevEndsAtMs,
    input.prevFreezeMinutesBeforeEnd,
    input.prevScheduledFreezeAt,
  );
  const nextDurationMin = Math.max(1, Math.round((input.nextEndsAtMs - input.nextStartsAtMs) / 60_000));
  const maxDurationFreezeMin = Math.min(300, Math.max(0, nextDurationMin - 1));
  const startsAtChanged = input.nextStartsAtMs !== input.prevStartsAtMs;
  const endsAtChanged = input.nextEndsAtMs !== input.prevEndsAtMs;

  let nextScheduledFreezeAt: string | null = input.prevScheduledFreezeAt ?? null;
  let pinnedFreezeOnExtend = false;

  if (input.explicitScheduledFreezeAt !== undefined) {
    nextScheduledFreezeAt = input.explicitScheduledFreezeAt;
  } else if (input.explicitFreezeMinutesBeforeEnd !== undefined) {
    nextScheduledFreezeAt = null;
  } else if (startsAtChanged && input.prevScheduledFreezeAt) {
    const prevFreezeMs = Date.parse(input.prevScheduledFreezeAt);
    if (Number.isFinite(prevFreezeMs)) {
      const deltaMs = input.nextStartsAtMs - input.prevStartsAtMs;
      const shiftedMs = Math.max(
        input.nextStartsAtMs,
        Math.min(input.nextEndsAtMs, prevFreezeMs + deltaMs),
      );
      nextScheduledFreezeAt = new Date(shiftedMs).toISOString();
    }
  } else if (endsAtChanged && input.prevScheduledFreezeAt) {
    const prevFreezeMs = Date.parse(input.prevScheduledFreezeAt);
    if (Number.isFinite(prevFreezeMs) && prevFreezeMs > input.nextEndsAtMs) {
      // Shortening a contest past its fixed freeze timestamp preserves its relative freeze lead time
      // (clamped within the shortened window) so auto-freeze is never silently disabled.
      const prevLeadMin = computeEffectiveFreezeMinutes(input.prevEndsAtMs, prevFreezeMs);
      const clampedLeadMin = Math.min(maxDurationFreezeMin, prevLeadMin);
      const clampedMs = Math.max(
        input.nextStartsAtMs,
        input.nextEndsAtMs - clampedLeadMin * 60_000,
      );
      nextScheduledFreezeAt = new Date(clampedMs).toISOString();
    }
  } else if (
    input.preserveFreezeOnExtend &&
    input.nextEndsAtMs > input.prevEndsAtMs &&
    input.prevIsEffectivelyFrozen &&
    !input.prevApprovedAfterFreeze &&
    prevResolved.freezeStartsAtMs !== null &&
    !input.prevScheduledFreezeAt
  ) {
    nextScheduledFreezeAt = new Date(prevResolved.freezeStartsAtMs).toISOString();
    pinnedFreezeOnExtend = true;
  }

  let nextFreezeMinutesBeforeEnd = input.prevFreezeMinutesBeforeEnd;
  if (nextScheduledFreezeAt !== null) {
    const parsedMs = Date.parse(nextScheduledFreezeAt);
    nextFreezeMinutesBeforeEnd = Number.isFinite(parsedMs)
      ? Math.max(0, Math.min(300, computeEffectiveFreezeMinutes(input.nextEndsAtMs, parsedMs)))
      : 0;
  } else if (input.explicitFreezeMinutesBeforeEnd !== undefined) {
    nextFreezeMinutesBeforeEnd = Math.max(0, Math.min(maxDurationFreezeMin, input.explicitFreezeMinutesBeforeEnd));
  } else if ((startsAtChanged || endsAtChanged) && input.prevFreezeMinutesBeforeEnd > maxDurationFreezeMin) {
    nextFreezeMinutesBeforeEnd = maxDurationFreezeMin;
  }

  return {
    nextScheduledFreezeAt,
    nextFreezeMinutesBeforeEnd,
    pinnedFreezeOnExtend,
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
