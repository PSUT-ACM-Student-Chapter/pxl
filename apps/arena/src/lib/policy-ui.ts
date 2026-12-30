import { formatAmmanShort, type AudienceRule, type FeatureMode } from "@pxl/policy";
import type { ExperimentDecision } from "@pxl/experiments";

/**
 * Determine the effective mode when toggling a feature via the one-click switch:
 * turning a disabled feature with group audience targeting back on preserves `targeted` mode.
 */
export function resolveQuickFeatureMode(
  requested: FeatureMode,
  currentMode: FeatureMode | undefined,
  audience: AudienceRule,
): FeatureMode {
  const hasGroupTarget = Boolean(
    audience.roles?.length || audience.memberKinds?.length || audience.batches?.length,
  );
  if (requested === "enabled" && currentMode === "disabled" && hasGroupTarget) {
    return "targeted";
  }
  return requested;
}

/** Turn a human role name ("Event Host") into a valid lowercase role slug ("event-host"). */
export function slugifyRoleName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

/** Parse comma-separated `?simRole=` query params into unique non-empty role slugs. */
export function parseRoleParam(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/** Translate a `@pxl/experiments` decision into a calm plain-English explanation. */
export function explainExperimentReason(decision: Pick<ExperimentDecision, "reason" | "source" | "status">): string {
  switch (decision.reason) {
    case "override":
      return "Staff preview override";
    case "draft":
      return "Draft (preview only)";
    case "paused":
      return "Paused (kill switch)";
    case "concluded":
      return "Concluded (winner locked)";
    case "archived":
      return "Archived (inactive)";
    case "retired":
      return "Retired (removed from code)";
    case "missing_subject":
      return "No visitor ID to bucket";
    case "audience_mismatch":
      return "Outside target audience";
    case "prerequisite_not_met":
      return "Prerequisite experiment not matched";
    case "outside_rollout":
      return "Holdout (outside rollout %)";
    case "posthog_flag":
      return "Assigned by PostHog Flags";
    case "posthog_fallback_arena":
      return "Assigned by Arena (PostHog fallback)";
    case "bucketed":
      return "Enrolled in Arena rollout";
    default:
      return decision.status;
  }
}

/**
 * Produce a single calm subtitle line for a feature row so non-default restrictions
 * (read-only, targeted roles, verified handle, schedule, exceptions, hidden nav)
 * are always visible at a glance without badge soup.
 */
export function summarizeFeatureRule(params: {
  description: string;
  mode: FeatureMode;
  audience: AudienceRule;
  navVisible: boolean;
  message: string | null;
  startsAt: string | null;
  endsAt: string | null;
  overrideCount: number;
  isAnonOnly?: boolean;
  roleNames?: ReadonlyMap<string, string>;
  kindLabels?: ReadonlyMap<string, string>;
}): string {
  const {
    description,
    mode,
    audience,
    navVisible,
    message,
    startsAt,
    endsAt,
    overrideCount,
    isAnonOnly = false,
    roleNames = new Map(),
    kindLabels = new Map(),
  } = params;

  const parts: string[] = [];

  if (mode === "disabled") {
    parts.push(message ? `Off · “${message}”` : "Off");
  } else if (mode === "read_only") {
    parts.push(message ? `Read-only · “${message}”` : "Read-only");
  }

  if (isAnonOnly) {
    parts.push("Anonymous only");
  } else if (mode !== "disabled") {
    const groups: string[] = [];
    if (audience.roles?.length) {
      groups.push(audience.roles.map((s) => roleNames.get(s) ?? s).join(", "));
    }
    if (audience.memberKinds?.length) {
      groups.push(audience.memberKinds.map((s) => kindLabels.get(s) ?? s).join(", "));
    }
    if (audience.batches?.length) {
      groups.push(`Batch ${audience.batches.join(", ")}`);
    }
    if (groups.length > 0) {
      parts.push(`Only ${groups.join(" · ")}`);
    } else if (mode === "targeted") {
      if (audience.requiresHandle) parts.push("Verified CF handle only");
      else if (audience.requiresAuth) parts.push("Signed-in only");
      else parts.push("Targeted (no audience selected)");
    } else {
      if (audience.requiresHandle) parts.push("Verified CF handle only");
      else if (audience.requiresAuth) parts.push("Signed-in only");
    }
  }

  if (startsAt || endsAt) {
    const range = [startsAt ? formatAmmanShort(startsAt) : "Now", endsAt ? formatAmmanShort(endsAt) : "Open"].join(" – ");
    parts.push(`Scheduled (${range})`);
  }

  if (overrideCount > 0) {
    parts.push(`${overrideCount} exception${overrideCount === 1 ? "" : "s"}`);
  }

  if (!navVisible && mode !== "disabled") {
    parts.push("Hidden from nav");
  }

  return parts.length > 0 ? parts.join(" · ") : description;
}

/** Build a live plain-English sentence inside the Feature Editor drawer explaining who gets access. */
export function describeEffectiveAudience(params: {
  mode: FeatureMode;
  audience: AudienceRule;
  isAnonOnly?: boolean;
  roleNames?: ReadonlyMap<string, string>;
  kindLabels?: ReadonlyMap<string, string>;
}): string {
  const { mode, audience, isAnonOnly = false, roleNames = new Map(), kindLabels = new Map() } = params;
  if (isAnonOnly) {
    return mode === "disabled"
      ? "Review intake is paused for all students."
      : "Open to all students anonymously — never tracks or targets accounts.";
  }
  if (mode === "disabled") {
    return "Hidden from everyone except members with a per-user Allow exception.";
  }

  const gates: string[] = [];
  if (audience.requiresHandle) gates.push("a verified Codeforces handle");
  else if (audience.requiresAuth) gates.push("a signed-in account");

  const groups: string[] = [];
  if (audience.roles?.length) {
    groups.push(`roles (${audience.roles.map((s) => roleNames.get(s) ?? s).join(" or ")})`);
  }
  if (audience.memberKinds?.length) {
    groups.push(`types (${audience.memberKinds.map((s) => kindLabels.get(s) ?? s).join(" or ")})`);
  }
  if (audience.batches?.length) {
    groups.push(`batches (${audience.batches.join(", ")})`);
  }

  const verb = mode === "read_only" ? "Read-only for" : "Live for";
  if (mode === "targeted" && gates.length === 0 && groups.length === 0) {
    return "Targeted mode has no audience yet — nobody will see this until you select a gate or role.";
  }
  if (gates.length === 0 && groups.length === 0) {
    return `${verb} everyone, including anonymous visitors.`;
  }
  let text = `${verb} `;
  if (gates.length > 0) text += `members with ${gates.join(" and ")}`;
  if (gates.length > 0 && groups.length > 0) text += " who match ";
  if (groups.length > 0) text += groups.join(" or ");
  return `${text}.`;
}
