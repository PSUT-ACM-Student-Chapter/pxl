// Pure client-safe rules and formatting helpers for upcoming ICPC contest banners
// and "Register Soon" prompts (#627).

import {
  formatParticipantModeLabel,
  normalizeParticipantMode,
  normalizeRegistrationMode,
  supportsSoloSelfRegister,
  type IcpcParticipantMode,
  type IcpcRegistrationMode,
} from "./icpc-registration";
import { resolveIcpcContestStatus } from "./icpc-rules";

export type UpcomingIcpcContestItem = {
  id: string;
  slug: string;
  shortCode: string;
  title: string;
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  promoteInBanner: boolean;
  startsAtMs: number;
  endsAtMs: number;
  effectiveStatus: "scheduled" | "running";
  linkedFormId: string | null;
  linkedFormSlug: string | null;
  linkedFormStatus: string | null;
  linkedFormClosesAtMs: number | null;
  canSoloSelfRegister: boolean;
  canRegisterNow: boolean;
  hasClosedRegistration: boolean;
  registerHref: string;
  hubHref: string;
};

export type ActiveIcpcBannerData = {
  id: string;
  slug: string;
  title: string;
  participantMode: IcpcParticipantMode;
  formatLabel: string;
  startsAtIso: string;
  endsAtIso: string;
  closesAtIso: string | null;
  effectiveStatus: "scheduled" | "running";
  canSoloSelfRegister: boolean;
  canRegisterNow: boolean;
  ctaHref: string;
  ctaLabel: string;
  linkedFormSlug: string | null;
};

export type RawUpcomingIcpcRow = {
  id: string;
  slug: string;
  shortCode: string;
  title: string;
  status: "draft" | "scheduled" | "running" | "ended" | "archived";
  participantMode: string;
  registrationMode: string;
  promoteInBanner: boolean;
  startsAt: Date;
  endsAt: Date;
  linkedFormId?: string | null;
  linkedFormSlug: string | null;
  linkedFormStatus: string | null;
  linkedFormClosesAt: Date | null;
  linkedFormAtCapacity?: boolean;
};

export function toUpcomingIcpcContestItem(
  row: RawUpcomingIcpcRow,
  nowMs: number,
): UpcomingIcpcContestItem | null {
  const effectiveStatus = resolveIcpcContestStatus(
    row.status,
    row.startsAt,
    row.endsAt,
    nowMs,
  );
  if (effectiveStatus !== "scheduled" && effectiveStatus !== "running") {
    return null;
  }

  const participantMode = normalizeParticipantMode(row.participantMode);
  const registrationMode = normalizeRegistrationMode(row.registrationMode);
  const startsAtMs = row.startsAt.getTime();
  const endsAtMs = row.endsAt.getTime();
  const linkedFormClosesAtMs = row.linkedFormClosesAt ? row.linkedFormClosesAt.getTime() : null;
  const hasActiveLinkedForm = Boolean(row.linkedFormSlug && row.linkedFormStatus && row.linkedFormStatus !== "draft");
  const linkedFormOpen =
    hasActiveLinkedForm &&
    row.linkedFormStatus === "open" &&
    !row.linkedFormAtCapacity &&
    (linkedFormClosesAtMs === null || linkedFormClosesAtMs > nowMs);
  const canSoloSelfRegister = supportsSoloSelfRegister(
    participantMode,
    registrationMode,
    hasActiveLinkedForm,
  );
  const hasClosedRegistration =
    hasActiveLinkedForm && !linkedFormOpen && !canSoloSelfRegister;

  const canRegisterNow = linkedFormOpen || canSoloSelfRegister;

  const hubHref = `/icpc/${encodeURIComponent(row.slug)}`;
  // Route straight to the linked form whenever registration is form-backed (Team or Solo+Form).
  const registerHref =
    !canSoloSelfRegister && linkedFormOpen && row.linkedFormSlug
      ? `/forms/${encodeURIComponent(row.linkedFormSlug)}`
      : hubHref;

  return {
    id: row.id,
    slug: row.slug,
    shortCode: row.shortCode,
    title: row.title,
    participantMode,
    registrationMode,
    promoteInBanner: Boolean(row.promoteInBanner),
    startsAtMs,
    endsAtMs,
    effectiveStatus,
    linkedFormId: hasActiveLinkedForm ? (row.linkedFormId ?? null) : null,
    linkedFormSlug: hasActiveLinkedForm ? row.linkedFormSlug : null,
    linkedFormStatus: hasActiveLinkedForm ? row.linkedFormStatus : null,
    linkedFormClosesAtMs: hasActiveLinkedForm ? linkedFormClosesAtMs : null,
    canSoloSelfRegister,
    canRegisterNow,
    hasClosedRegistration,
    registerHref,
    hubHref,
  };
}

/**
 * Determine whether an upcoming/live ICPC contest is eligible for the global top banner.
 * Auto-hides when:
 * - `promoteInBanner` is off
 * - the contest has ended
 * - registration has closed (linked form closed, at capacity, past closesAt, or staff-managed already started)
 */
export function isIcpcBannerEligible(item: UpcomingIcpcContestItem, nowMs: number): boolean {
  if (!item.promoteInBanner) return false;
  if (nowMs >= item.endsAtMs) return false;
  if (item.hasClosedRegistration) return false;
  if (item.effectiveStatus === "running") {
    return item.canRegisterNow;
  }
  // Scheduled contest: show if registration is open, or if staff-managed until contest starts.
  return item.canRegisterNow || (item.registrationMode === "staff_managed" && nowMs < item.startsAtMs);
}

/**
 * Pick the highest-priority promoted contest for the single site-wide banner slot,
 * excluding any contest the signed-in student is already registered in.
 */
export function selectActiveIcpcBanner(
  items: readonly UpcomingIcpcContestItem[],
  registeredContestIds: ReadonlySet<string>,
  nowMs: number,
): ActiveIcpcBannerData | null {
  const candidates = items
    .filter((item) => !registeredContestIds.has(item.id) && isIcpcBannerEligible(item, nowMs))
    .sort((a, b) => {
      // Prioritize upcoming scheduled rounds (sooner start first), then live rounds with open registration.
      if (a.effectiveStatus !== b.effectiveStatus) {
        return a.effectiveStatus === "scheduled" ? -1 : 1;
      }
      return a.startsAtMs - b.startsAtMs;
    });

  const pick = candidates[0];
  if (!pick) return null;

  const ctaHref = pick.canRegisterNow ? pick.registerHref : pick.hubHref;
  const ctaLabel = pick.canRegisterNow ? "Register" : "View contest";

  return {
    id: pick.id,
    slug: pick.slug,
    title: pick.title,
    participantMode: pick.participantMode,
    formatLabel: formatParticipantModeLabel(pick.participantMode),
    startsAtIso: new Date(pick.startsAtMs).toISOString(),
    endsAtIso: new Date(pick.endsAtMs).toISOString(),
    closesAtIso:
      pick.linkedFormClosesAtMs !== null ? new Date(pick.linkedFormClosesAtMs).toISOString() : null,
    effectiveStatus: pick.effectiveStatus,
    canSoloSelfRegister: pick.canSoloSelfRegister,
    canRegisterNow: pick.canRegisterNow,
    ctaHref,
    ctaLabel,
    linkedFormSlug: pick.linkedFormSlug,
  };
}

export function formatIcpcCountdown(targetMs: number, nowMs: number): string {
  const diffMs = targetMs - nowMs;
  if (diffMs <= 60_000) return "in <1m";
  const mins = Math.round(diffMs / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return `in ${days}d ${hours}h`;
  if (hours > 0) return `in ${hours}h ${remMins}m`;
  return `in ${mins}m`;
}

/**
 * Pure display computation for `IcpcContestBanner`: decides visibility, live state,
 * compact timing copy, and urgency styling (never falsely urgent once a `both` form closes early).
 */
export function evaluateIcpcBannerDisplay(
  banner: ActiveIcpcBannerData,
  nowMs: number,
): { visible: false } | { visible: true; isLive: boolean; isUrgent: boolean; timingText: string } {
  const endsAtMs = Date.parse(banner.endsAtIso);
  if (Number.isFinite(endsAtMs) && nowMs >= endsAtMs) {
    return { visible: false };
  }

  const closesAtMs = banner.closesAtIso ? Date.parse(banner.closesAtIso) : null;
  if (
    closesAtMs !== null &&
    Number.isFinite(closesAtMs) &&
    nowMs >= closesAtMs &&
    !banner.canSoloSelfRegister
  ) {
    return { visible: false };
  }

  const startsAtMs = Date.parse(banner.startsAtIso);
  const isLive =
    banner.effectiveStatus === "running" ||
    (Number.isFinite(startsAtMs) && nowMs >= startsAtMs);
  if (isLive && !banner.canRegisterNow) {
    return { visible: false };
  }

  const hasFutureClosesAt =
    closesAtMs !== null && Number.isFinite(closesAtMs) && closesAtMs > nowMs;
  const hasFutureStart = Number.isFinite(startsAtMs) && startsAtMs > nowMs;

  const timingText = isLive
    ? "Live now"
    : hasFutureClosesAt && (!hasFutureStart || closesAtMs < startsAtMs)
      ? `reg closes ${formatIcpcCountdown(closesAtMs, nowMs)}`
      : hasFutureStart
        ? `starts ${formatIcpcCountdown(startsAtMs, nowMs)}`
        : "in <1m";

  const isUrgent =
    !isLive &&
    ((hasFutureClosesAt && closesAtMs - nowMs <= 6 * 3600_000) ||
      (hasFutureStart && startsAtMs - nowMs <= 6 * 3600_000));

  return { visible: true, isLive, isUrgent, timingText };
}
