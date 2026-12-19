// Pure ICPC standings scope & unofficial-team policy helpers (stored per-contest in `kv`).

export type IcpcTeamCategory = "official" | "unofficial" | "guest";

export type IcpcStandingsScope = "official" | "all";

export type IcpcStandingsPolicy = {
  /** Default standings scope shown in the Contest Hub ("official" | "all"). */
  hubDefaultScope: IcpcStandingsScope;
  /** Whether non-staff viewers on the Contest Hub can toggle between Official and Unofficial (All) standings. */
  hubAllowToggle: boolean;
  /** Default standings scope on the Hall Projector scoreboard ("official" | "all"). */
  projectorDefaultScope: IcpcStandingsScope;
  /** Default standings scope in the Closing-Ceremony Resolver ("official" | "all"). */
  resolverDefaultScope: IcpcStandingsScope;
};

export const DEFAULT_STANDINGS_POLICY: IcpcStandingsPolicy = {
  hubDefaultScope: "all",
  hubAllowToggle: true,
  projectorDefaultScope: "all",
  resolverDefaultScope: "official",
};

export function standingsPolicyKvKey(contestId: string): string {
  return `icpc:standings-policy:${contestId}`;
}

/** True when a team is out-of-competition (unofficial or guest). */
export function isUnofficialCategory(category?: string | null): boolean {
  return category === "unofficial" || category === "guest";
}

/** Only official teams may claim First Blood / First-to-Solve bonus awards & balloons. */
export function isEligibleForFirstSolveBonus(category?: string | null): boolean {
  return !isUnofficialCategory(category);
}

/** Resolve the effective standings scope for a scoreboard request given contest policy and caller role. */
export function resolveEffectiveStandingsScope(params: {
  policy: IcpcStandingsPolicy;
  requestedScope: IcpcStandingsScope | null;
  isStaff: boolean;
  isVolunteerRunner: boolean;
  isProjectorKey: boolean;
}): IcpcStandingsScope {
  const canToggle =
    params.isStaff ||
    params.isVolunteerRunner ||
    params.isProjectorKey ||
    params.policy.hubAllowToggle;
  const defaultScope = params.isProjectorKey
    ? params.policy.projectorDefaultScope
    : params.policy.hubDefaultScope;
  return canToggle ? (params.requestedScope ?? defaultScope) : params.policy.hubDefaultScope;
}

/** Display suffix shown next to out-of-competition team names, or null for official teams. */
export function formatTeamCategorySuffix(category?: string | null): string | null {
  if (category === "unofficial") return "(unofficial)";
  if (category === "guest") return "(guest)";
  return null;
}

/** Parse a URL query param (`scope=official|all|unofficial|combined`) into a canonical scope. */
export function parseStandingsScopeParam(raw: string | null | undefined): IcpcStandingsScope | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "official") return "official";
  if (v === "all" || v === "unofficial" || v === "combined") return "all";
  return null;
}

function normalizeScope(value: unknown, fallback: IcpcStandingsScope): IcpcStandingsScope {
  if (value === "official" || value === "all") return value;
  return fallback;
}

export function validateStandingsPolicy(
  input: unknown,
): { ok: true; policy: IcpcStandingsPolicy } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Invalid standings policy." };
  }
  const obj = input as Record<string, unknown>;
  return {
    ok: true,
    policy: {
      hubDefaultScope: normalizeScope(obj.hubDefaultScope, DEFAULT_STANDINGS_POLICY.hubDefaultScope),
      hubAllowToggle:
        typeof obj.hubAllowToggle === "boolean"
          ? obj.hubAllowToggle
          : DEFAULT_STANDINGS_POLICY.hubAllowToggle,
      projectorDefaultScope: normalizeScope(
        obj.projectorDefaultScope,
        DEFAULT_STANDINGS_POLICY.projectorDefaultScope,
      ),
      resolverDefaultScope: normalizeScope(
        obj.resolverDefaultScope,
        DEFAULT_STANDINGS_POLICY.resolverDefaultScope,
      ),
    },
  };
}

export function parseStandingsPolicy(raw: string | null | undefined): IcpcStandingsPolicy {
  if (!raw) return DEFAULT_STANDINGS_POLICY;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const res = validateStandingsPolicy(parsed);
    return res.ok ? res.policy : DEFAULT_STANDINGS_POLICY;
  } catch {
    return DEFAULT_STANDINGS_POLICY;
  }
}
