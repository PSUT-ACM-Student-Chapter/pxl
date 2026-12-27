// Pure unified contest types, normalizers, badge descriptors, and hub filters/sorters.
// Shared across /contests, /minidiv, /tournaments, and /icpc so labels and behavior never drift.

import type { BadgeTone } from "@pxl/ui";

export const CONTEST_KINDS = ["icpc", "tournament", "minidiv"] as const;
export type ContestKind = (typeof CONTEST_KINDS)[number];

export const DELIVERY_MODES = ["online", "onsite", "hybrid"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const PROBLEM_SOURCES = ["polygon", "codeforces", "links", "mixed"] as const;
export type ProblemSource = (typeof PROBLEM_SOURCES)[number];

export const MAX_VENUE_LEN = 80;

export function normalizeDeliveryMode(raw: unknown, fallback: DeliveryMode = "online"): DeliveryMode {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "online" || s === "onsite" || s === "hybrid") return s;
  return fallback;
}

export function normalizeProblemSource(raw: unknown, fallback: ProblemSource = "codeforces"): ProblemSource {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "polygon" || s === "codeforces" || s === "links" || s === "mixed") return s;
  return fallback;
}

/** Trim and bound venue text; always clears venue for online-only events. */
export function normalizeVenue(raw: unknown, deliveryMode: DeliveryMode): string | null {
  if (deliveryMode === "online") return null;
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, MAX_VENUE_LEN);
  return cleaned.length > 0 ? cleaned : null;
}

export function defaultDeliveryModeFor(kind: ContestKind): DeliveryMode {
  return kind === "icpc" ? "onsite" : "online";
}

export function defaultProblemSourceFor(kind: ContestKind): ProblemSource {
  return kind === "icpc" ? "polygon" : "codeforces";
}

export function contestKindBadge(kind: ContestKind): { label: string; tone: BadgeTone } {
  switch (kind) {
    case "icpc":
      return { label: "ICPC", tone: "accent" };
    case "tournament":
      return { label: "Tournament", tone: "info" };
    case "minidiv":
      return { label: "Mini Div", tone: "warning" };
  }
}

const MAX_BADGE_VENUE_LEN = 24;

function formatBadgeVenue(venue?: string | null): string | null {
  const cleaned = venue?.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (cleaned.length <= MAX_BADGE_VENUE_LEN) return cleaned;
  return `${cleaned.slice(0, MAX_BADGE_VENUE_LEN - 1).trimEnd()}…`;
}

export function deliveryBadge(mode: DeliveryMode, venue?: string | null): { label: string; tone: BadgeTone } {
  const shortVenue = formatBadgeVenue(venue);
  switch (mode) {
    case "onsite":
      return { label: shortVenue ? `Onsite · ${shortVenue}` : "Onsite", tone: "success" };
    case "hybrid":
      return { label: shortVenue ? `Hybrid · ${shortVenue}` : "Hybrid", tone: "info" };
    case "online":
      return { label: "Online", tone: "neutral" };
  }
}

/** Only show a problem-source pill when it differs from the format's obvious default (keeps rows uncrowded). */
export function shouldShowProblemSourceBadge(kind: ContestKind, source: ProblemSource): boolean {
  return source !== defaultProblemSourceFor(kind);
}

export function problemSourceBadge(source: ProblemSource): { label: string; tone: BadgeTone } {
  switch (source) {
    case "polygon":
      return { label: "Polygon", tone: "accent" };
    case "codeforces":
      return { label: "Codeforces", tone: "info" };
    case "links":
      return { label: "Links", tone: "neutral" };
    case "mixed":
      return { label: "Mixed", tone: "warning" };
  }
}

/** Delivery badge plus non-default problem-source badge for any PSUT contest card or row. */
export function contestMetaBadges(
  kind: ContestKind,
  rawDelivery: unknown,
  venue: string | null | undefined,
  rawSource: unknown,
): Array<{ label: string; tone: BadgeTone }> {
  const delivery = normalizeDeliveryMode(rawDelivery, defaultDeliveryModeFor(kind));
  const source = normalizeProblemSource(rawSource, defaultProblemSourceFor(kind));
  const out: Array<{ label: string; tone: BadgeTone }> = [deliveryBadge(delivery, venue)];
  if (shouldShowProblemSourceBadge(kind, source)) {
    out.push(problemSourceBadge(source));
  }
  return out;
}

const NAIVE_DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/** Parse datetime-local inputs in Asia/Amman (+03:00) while preserving explicit ISO offsets. */
export function parseAmmanDate(raw: unknown): { provided: boolean; date: Date | null } {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return { provided: false, date: null };
  const normalized = NAIVE_DT_RE.test(s) ? `${s}+03:00` : s;
  const d = new Date(normalized);
  return { provided: true, date: Number.isNaN(d.getTime()) ? null : d };
}

export function problemSourceHint(source: ProblemSource, kind: ContestKind): string {
  if (kind === "minidiv") {
    return "Auto-picks unsolved Codeforces problems and tracks live submissions.";
  }
  switch (source) {
    case "polygon":
      return kind === "icpc"
        ? "Import Polygon packages via API or ZIP and judge natively on PXL Worker."
        : "Use curated Polygon / native judge problems after creating the event.";
    case "codeforces":
      return "Pick from Codeforces, Gym, or private CF Group problems with automatic verdict polling.";
    case "links":
      return "Attach external problem links (AtCoder, CSES, custom PDFs) with manual judge tracking.";
    case "mixed":
      return "Combine Codeforces, Polygon, and external links across rounds.";
  }
}

export type UnifiedClubContest = {
  key: string;
  kind: ContestKind;
  id: string;
  title: string;
  status: string;
  isLive: boolean;
  isActive: boolean;
  deliveryMode: DeliveryMode;
  venue: string | null;
  problemSource: ProblemSource;
  startsAtMs: number | null;
  sortTimeMs: number;
  meta: string;
  href: string;
  primaryCta: string;
  primaryVariant: "primary" | "secondary" | "danger";
  secondaryHref?: string;
  secondaryLabel?: string;
  extraBadges?: Array<{ label: string; tone: BadgeTone }>;
};

export type ClubKindFilter = "all" | ContestKind;
export type ClubDeliveryFilter = "all" | "onsite" | "online";
export type ClubScopeFilter = "active" | "past";

export function normalizeClubKindFilter(raw: unknown): ClubKindFilter {
  return raw === "icpc" || raw === "tournament" || raw === "minidiv" ? raw : "all";
}

export function normalizeClubDeliveryFilter(raw: unknown): ClubDeliveryFilter {
  return raw === "onsite" || raw === "online" ? raw : "all";
}

export function normalizeClubScopeFilter(raw: unknown): ClubScopeFilter {
  return raw === "past" ? "past" : "active";
}

/** Filter unified club contests by kind, delivery (hybrid matches both onsite and online), and active/past scope. */
export function filterUnifiedClubContests(
  items: readonly UnifiedClubContest[],
  opts: { kind: ClubKindFilter; delivery: ClubDeliveryFilter; scope: ClubScopeFilter },
): UnifiedClubContest[] {
  return items.filter((item) => {
    if (opts.scope === "active" ? !item.isActive : item.isActive) return false;
    if (opts.kind !== "all" && item.kind !== opts.kind) return false;
    if (opts.delivery === "onsite" && item.deliveryMode === "online") return false;
    if (opts.delivery === "online" && item.deliveryMode === "onsite") return false;
    return true;
  });
}

/** Sort active contests (live first, then soonest start) and past contests (newest first). */
export function sortUnifiedClubContests(
  items: readonly UnifiedClubContest[],
  scope: ClubScopeFilter,
): UnifiedClubContest[] {
  const copy = [...items];
  if (scope === "past") {
    copy.sort((a, b) => b.sortTimeMs - a.sortTimeMs);
    return copy;
  }
  copy.sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    const aStart = a.startsAtMs ?? Number.MAX_SAFE_INTEGER;
    const bStart = b.startsAtMs ?? Number.MAX_SAFE_INTEGER;
    if (aStart !== bStart) return aStart - bStart;
    return b.sortTimeMs - a.sortTimeMs;
  });
  return copy;
}
