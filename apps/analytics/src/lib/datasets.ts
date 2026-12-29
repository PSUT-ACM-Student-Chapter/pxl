// Curated Visual Builder dataset registry, safe parameterized HogQL/SQL compiler,
// in-app dual-source join engine, and formula-injection-safe CSV serializer.

import { PXL_EVENT_CATALOG } from "@pxl/analytics/events";
import { EXPERIMENT_CATALOG, getExperimentDefinition } from "@pxl/experiments";
import { serializeCsv, type CsvCell } from "@pxl/server/csv";
import type { AnalyticsQueryEngine } from "./sql-guard";

export const DATE_RANGES = [
  { id: "7d", label: "7 days", days: 7 },
  { id: "14d", label: "14 days", days: 14 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
  { id: "365d", label: "1 year", days: 365 },
] as const;

export type DateRangeId = (typeof DATE_RANGES)[number]["id"];

export function parseDateRange(raw: string | null | undefined): DateRangeId {
  const found = DATE_RANGES.find((r) => r.id === raw);
  return found ? found.id : "30d";
}

export function rangeDays(range: DateRangeId): number {
  return DATE_RANGES.find((r) => r.id === range)?.days ?? 30;
}

export const RATING_TIERS = ["all", "unrated", "newbie", "pupil", "specialist", "expert", "cm+"] as const;
export type RatingTierFilter = (typeof RATING_TIERS)[number];

export const APP_FILTERS = ["all", "arena", "ide", "site", "discord"] as const;
export type AppFilter = (typeof APP_FILTERS)[number];

export type GlobalDashboardFilters = {
  app?: AppFilter;
  ratingTier?: RatingTierFilter;
};

export function sanitizeGlobalFilters(raw: Partial<Record<string, string | undefined>>): GlobalDashboardFilters {
  const app = APP_FILTERS.includes(raw.app as AppFilter) ? (raw.app as AppFilter) : "all";
  const ratingTier = RATING_TIERS.includes(raw.ratingTier as RatingTierFilter)
    ? (raw.ratingTier as RatingTierFilter)
    : "all";
  return { app, ratingTier };
}

export type VizType = "kpi" | "line" | "area" | "bar" | "stacked_bar" | "funnel" | "table" | "dual_overlay";

export const VIZ_TYPES: readonly { id: VizType; label: string; description: string }[] = [
  { id: "kpi", label: "KPI Card", description: "Headline total with sparkline and period delta" },
  { id: "line", label: "Line Chart", description: "Trends over time" },
  { id: "area", label: "Area Chart", description: "Volume trend over time" },
  { id: "bar", label: "Bar Chart", description: "Compare categories or daily buckets" },
  { id: "stacked_bar", label: "Stacked Bar", description: "Daily volume split by breakdown" },
  { id: "dual_overlay", label: "Dual-Axis Overlay", description: "Combine two datasets on one chart" },
  { id: "funnel", label: "Conversion Funnel", description: "Ordered step-by-step user conversion" },
  { id: "table", label: "Data Table", description: "Sortable rows with 1-click CSV export" },
];

export type DatasetId =
  | "ph_events_daily"
  | "ph_active_users_daily"
  | "ph_events_by_app"
  | "ph_nav_activity"
  | "ph_experiment_variants"
  | "ph_funnel"
  | "ph_ide_languages"
  | "ph_discord_commands"
  | "pg_arena_solves_daily"
  | "pg_arena_solves_by_band"
  | "pg_arena_members_daily"
  | "pg_arena_members_by_tier"
  | "pg_arena_duels_daily"
  | "pg_arena_forms_daily"
  | "pg_arena_nav_tabs"
  | "pg_reviews_lectures_daily"
  | "pg_reviews_ratings"
  | "pg_ide_rooms_daily";

export type DatasetMeta = {
  readonly id: DatasetId;
  readonly label: string;
  readonly source: "posthog" | "arena_db" | "reviews_db" | "ide_db";
  readonly sourceLabel: string;
  readonly description: string;
  readonly defaultViz: VizType;
  readonly joinKey: "day" | "dimension";
  readonly supportsEventPicker?: boolean;
  readonly supportsExperimentPicker?: boolean;
  readonly supportsFunnelSteps?: boolean;
};

export const DATASET_CATALOG: readonly DatasetMeta[] = [
  {
    id: "ph_active_users_daily",
    label: "Daily Active Users & Events (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Daily unique active users and total tracked events across PXL apps.",
    defaultViz: "area",
    joinKey: "day",
  },
  {
    id: "ph_events_daily",
    label: "Specific Event Over Time (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Daily event count and unique users for any tracked PXL event.",
    defaultViz: "line",
    joinKey: "day",
    supportsEventPicker: true,
  },
  {
    id: "ph_events_by_app",
    label: "Activity by App (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Total events and unique users grouped by PXL app (Arena, IDE, Site, Discord).",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_nav_activity",
    label: "Navigation Interactions by Surface (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Navigation clicks, opens, and abandons grouped by surface.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_experiment_variants",
    label: "Experiment Variant Performance (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Exposed users, goal conversions, and conversion rate per experiment variant.",
    defaultViz: "bar",
    joinKey: "dimension",
    supportsExperimentPicker: true,
  },
  {
    id: "ph_funnel",
    label: "Multi-Step User Funnel (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Unique user progression across ordered PXL events.",
    defaultViz: "funnel",
    joinKey: "dimension",
    supportsFunnelSteps: true,
  },
  {
    id: "ph_ide_languages",
    label: "IDE Runs by Language (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Code executions in PXL IDE grouped by programming language.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_discord_commands",
    label: "Discord Bot Commands (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Most-used chapter Discord slash commands.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "pg_arena_solves_daily",
    label: "Daily Problem Solves (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "Daily accepted solves, unique solvers, and total GP earned.",
    defaultViz: "area",
    joinKey: "day",
  },
  {
    id: "pg_arena_solves_by_band",
    label: "Daily Solves by Difficulty Band (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "Daily solves split by problem difficulty rating band.",
    defaultViz: "stacked_bar",
    joinKey: "day",
  },
  {
    id: "pg_arena_members_daily",
    label: "Daily New Member Signups (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "New non-test Arena accounts created per day.",
    defaultViz: "bar",
    joinKey: "day",
  },
  {
    id: "pg_arena_members_by_tier",
    label: "Members by Codeforces Rating Tier (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "Total member counts grouped by Codeforces rating tier.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "pg_arena_duels_daily",
    label: "Daily 1v1 Duels (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "Daily 1v1 duel matches across all statuses.",
    defaultViz: "bar",
    joinKey: "day",
  },
  {
    id: "pg_arena_forms_daily",
    label: "Daily Form Submissions (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "Daily form responses and total participant headcount (zero respondent PII).",
    defaultViz: "bar",
    joinKey: "day",
  },
  {
    id: "pg_arena_nav_tabs",
    label: "Persisted Open Menu Tabs (Arena DB)",
    source: "arena_db",
    sourceLabel: "Arena DB",
    description: "How many active members keep each Arena menu group open across sessions.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "pg_reviews_lectures_daily",
    label: "Lecture Attendance & Review Totals (Reviews DB)",
    source: "reviews_db",
    sourceLabel: "Reviews DB",
    description: "Coarse daily lecture totals, review counts, and attendance (zero student PII).",
    defaultViz: "bar",
    joinKey: "day",
  },
  {
    id: "pg_reviews_ratings",
    label: "Semester Average Ratings (Reviews DB)",
    source: "reviews_db",
    sourceLabel: "Reviews DB",
    description: "Coarse semester & track averages (suppressed when fewer than 3 reviews).",
    defaultViz: "table",
    joinKey: "dimension",
  },
  {
    id: "pg_ide_rooms_daily",
    label: "Daily IDE Collab Rooms (IDE DB)",
    source: "ide_db",
    sourceLabel: "IDE DB",
    description: "Daily collaborative coding rooms created in PXL IDE.",
    defaultViz: "bar",
    joinKey: "day",
  },
];

const DATASET_BY_ID = new Map<DatasetId, DatasetMeta>(DATASET_CATALOG.map((d) => [d.id, d]));

export function getDatasetMeta(id: string): DatasetMeta | undefined {
  return DATASET_BY_ID.get(id as DatasetId);
}

const VALID_EVENT_NAMES = new Set<string>(PXL_EVENT_CATALOG.map((e) => e.event));
const VALID_EXPERIMENT_KEYS = new Set<string>(EXPERIMENT_CATALOG.map((e) => e.key));

export type DatasetQuerySpec = {
  kind: "dataset";
  datasetId: DatasetId;
  event?: string;
  experimentKey?: string;
  funnelSteps?: string[];
  metricColumn?: string;
  limit?: number;
};

export type DualJoinQuerySpec = {
  kind: "dual_join";
  left: DatasetQuerySpec;
  right: DatasetQuerySpec;
  joinKey: "day" | "dimension";
  leftLabel: string;
  rightLabel: string;
};

export type RawQuerySpec = {
  kind: "raw";
  engine: AnalyticsQueryEngine;
  query: string;
  xColumn?: string;
  yColumns?: string[];
};

export type WidgetQuerySpec = DatasetQuerySpec | DualJoinQuerySpec | RawQuerySpec;

export type CompiledQuery = {
  engine: AnalyticsQueryEngine;
  query: string;
  hogqlValues?: Record<string, string | number | boolean | null>;
  pgParams?: readonly (string | number | boolean | null)[];
  xColumn: string;
  yColumns: string[];
  pivotColumn?: string;
  valueColumn?: string;
  maxRows?: number;
  sourceLabel: string;
};

export const DEFAULT_FUNNEL_STEPS = [
  "account_created",
  "handle_verification_started",
  "first_post_onboarding_action",
] as const;

/** Filter and cap funnel step event names consistently across compiler and executor. */
export function resolveFunnelSteps(rawSteps?: readonly string[]): string[] {
  const valid = (rawSteps ?? []).filter((s) => VALID_EVENT_NAMES.has(s)).slice(0, 6);
  return valid.length >= 2 ? valid : [...DEFAULT_FUNNEL_STEPS];
}

function safeEventName(raw: string | undefined, fallback: string): string {
  if (raw && VALID_EVENT_NAMES.has(raw)) return raw;
  return fallback;
}

function safeExperimentKey(raw: string | undefined): string {
  if (raw && VALID_EXPERIMENT_KEYS.has(raw)) return raw;
  return EXPERIMENT_CATALOG[0]?.key ?? "arena_nav_layout";
}

function buildHogqlFilters(
  days: number,
  filters: GlobalDashboardFilters,
): { whereClauses: string[]; values: Record<string, string | number | boolean | null> } {
  const whereClauses = [`timestamp >= now() - INTERVAL ${days} DAY`];
  const values: Record<string, string | number | boolean | null> = {};

  if (filters.app && filters.app !== "all") {
    whereClauses.push("properties.pxl_app = {pxl_app}");
    values.pxl_app = filters.app;
  }
  if (filters.ratingTier && filters.ratingTier !== "all") {
    whereClauses.push("person.properties.cf_rating_tier = {rating_tier}");
    values.rating_tier = filters.ratingTier;
  }
  return { whereClauses, values };
}

/**
 * Safely compile a curated Visual Builder DatasetQuerySpec into an allowlisted, parameterized
 * HogQL or Read-Only Postgres query. Zero raw string interpolation from user inputs.
 */
export function compileDatasetQuery(
  spec: DatasetQuerySpec,
  range: DateRangeId,
  filters: GlobalDashboardFilters = {},
): CompiledQuery {
  const days = rangeDays(range);
  const defaultDailyLimit = Math.min(500, Math.max(days + 2, 100));
  const limit =
    spec.limit !== undefined
      ? Math.min(500, Math.max(5, Math.floor(spec.limit)))
      : defaultDailyLimit;

  switch (spec.datasetId) {
    case "ph_active_users_daily": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event NOT LIKE '$%'");
      return {
        engine: "hogql",
        query: `SELECT toString(toDate(timestamp)) AS day, count(DISTINCT person_id) AS active_users, count() AS events
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        hogqlValues: values,
        xColumn: "day",
        yColumns: spec.metricColumn === "events" ? ["events"] : ["active_users", "events"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_events_daily": {
      const eventName = safeEventName(spec.event, "nav_clicked");
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event = {event_name}");
      values.event_name = eventName;
      return {
        engine: "hogql",
        query: `SELECT toString(toDate(timestamp)) AS day, count() AS events, count(DISTINCT person_id) AS unique_users
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        hogqlValues: values,
        xColumn: "day",
        yColumns: spec.metricColumn === "unique_users" ? ["unique_users"] : ["events", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_events_by_app": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event NOT LIKE '$%'");
      return {
        engine: "hogql",
        query: `SELECT coalesce(nullIf(toString(properties.pxl_app), ''), 'arena') AS app, count() AS events, count(DISTINCT person_id) AS unique_users
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY app
ORDER BY events DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "app",
        yColumns: ["events", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_nav_activity": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event IN ('nav_clicked', 'nav_opened', 'nav_abandoned')");
      return {
        engine: "hogql",
        query: `SELECT coalesce(nullIf(toString(properties.surface), ''), 'unknown') AS surface,
  countIf(event = 'nav_clicked') AS clicks,
  countIf(event = 'nav_opened') AS opens,
  countIf(event = 'nav_abandoned') AS abandons
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY surface
ORDER BY clicks DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "surface",
        yColumns: ["clicks", "opens", "abandons"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_experiment_variants": {
      const expKey = safeExperimentKey(spec.experimentKey);
      const expDef = getExperimentDefinition(expKey);
      const primaryGoal = safeEventName(expDef?.posthogMetrics?.primary?.[0]?.event, "nav_clicked");
      const secondaryGoal = safeEventName(expDef?.posthogMetrics?.secondary?.[0]?.event, "nav_abandoned");
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      values.exp_key = expKey;
      values.primary_goal = primaryGoal;
      values.secondary_goal = secondaryGoal;
      const baseWhere = whereClauses.join(" AND ");
      return {
        engine: "hogql",
        query: `WITH exposures AS (
  SELECT person_id,
    argMin(toString(properties.$feature_flag_response), timestamp) AS variant,
    min(timestamp) AS first_exposed_at
  FROM events
  WHERE ${baseWhere} AND event = '$feature_flag_called' AND properties.$feature_flag = {exp_key}
  GROUP BY person_id
),
goal_events AS (
  SELECT person_id, event, timestamp
  FROM events
  WHERE ${baseWhere} AND event IN ({primary_goal}, {secondary_goal})
),
attributed AS (
  SELECT e.person_id AS person_id,
    e.variant AS variant,
    countIf(g.event = {primary_goal} AND g.timestamp >= e.first_exposed_at) AS primary_hits,
    countIf(g.event = {secondary_goal} AND g.timestamp >= e.first_exposed_at) AS secondary_hits
  FROM exposures e
  LEFT JOIN goal_events g ON g.person_id = e.person_id
  GROUP BY e.person_id, e.variant
)
SELECT variant,
  count() AS exposed_users,
  countIf(primary_hits > 0) AS converted_users,
  round(100.0 * countIf(primary_hits > 0) / greatest(count(), 1), 1) AS conversion_pct,
  countIf(secondary_hits > 0) AS secondary_users
FROM attributed
GROUP BY variant
ORDER BY exposed_users DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "variant",
        yColumns: ["exposed_users", "converted_users", "conversion_pct"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_funnel": {
      const steps = resolveFunnelSteps(spec.funnelSteps);
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      const stepPlaceholders = steps.map((ev, idx) => {
        const key = `step_${idx}`;
        values[key] = ev;
        return `{${key}}`;
      });
      whereClauses.push(`event IN (${stepPlaceholders.join(", ")})`);

      // Use `min(if(..., timestamp, NULL))` so ClickHouse/HogQL produces Nullable(DateTime64) NULL
      // rather than epoch zero (1970-01-01) when a person has not fired that step.
      const minTsExprs = steps.map((_, idx) => `min(if(event = {step_${idx}}, timestamp, NULL)) AS t_${idx}`);
      const countExprs = steps.map((_, idx) => {
        const conds = [`t_0 IS NOT NULL`];
        for (let k = 1; k <= idx; k++) {
          conds.push(`t_${k} IS NOT NULL`, `t_${k} >= t_${k - 1}`);
        }
        return `countIf(${conds.join(" AND ")}) AS step_${idx}`;
      });

      return {
        engine: "hogql",
        query: `WITH per_person AS (
  SELECT person_id, ${minTsExprs.join(", ")}
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY person_id
)
SELECT ${countExprs.join(", ")}
FROM per_person
LIMIT 1`,
        hogqlValues: values,
        xColumn: "step",
        yColumns: ["users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_languages": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event = 'ide_run'");
      return {
        engine: "hogql",
        query: `SELECT coalesce(nullIf(toString(properties.language), ''), 'unknown') AS language,
  count() AS runs,
  count(DISTINCT person_id) AS unique_users
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY language
ORDER BY runs DESC
LIMIT 15`,
        hogqlValues: values,
        xColumn: "language",
        yColumns: ["runs", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_discord_commands": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event = 'discord_command_used'");
      return {
        engine: "hogql",
        query: `SELECT coalesce(nullIf(toString(properties.command), ''), 'unknown') AS command,
  count() AS uses
FROM events
WHERE ${whereClauses.join(" AND ")}
GROUP BY command
ORDER BY uses DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "command",
        yColumns: ["uses"],
        sourceLabel: "PostHog",
      };
    }

    case "pg_arena_solves_daily":
      return {
        engine: "postgres_arena",
        query: `SELECT to_char(day, 'YYYY-MM-DD') AS day,
  SUM(solve_count)::int AS solves,
  SUM(total_gp)::int AS total_gp
FROM analytics.solves_daily
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        pgParams: [days],
        xColumn: "day",
        yColumns: spec.metricColumn === "total_gp" ? ["total_gp"] : ["solves", "total_gp"],
        sourceLabel: "Arena DB",
      };

    case "pg_arena_solves_by_band": {
      const bucketExpr = days > 180 ? "date_trunc('week', day)::date" : "day";
      return {
        engine: "postgres_arena",
        query: `SELECT to_char(${bucketExpr}, 'YYYY-MM-DD') AS day,
  rating_band,
  SUM(solve_count)::int AS solves
FROM analytics.solves_daily
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY ${bucketExpr}, rating_band
ORDER BY day ASC, rating_band ASC
LIMIT 2001`,
        pgParams: [days],
        xColumn: "day",
        yColumns: ["solves"],
        pivotColumn: "rating_band",
        valueColumn: "solves",
        maxRows: 2000,
        sourceLabel: "Arena DB",
      };
    }

    case "pg_arena_members_daily": {
      const hasTier = filters.ratingTier && filters.ratingTier !== "all";
      return {
        engine: "postgres_arena",
        query: hasTier
          ? `SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(member_count)::int AS signups
FROM analytics.members_summary
WHERE day >= CURRENT_DATE - ($1::int) AND cf_rating_tier = $2
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`
          : `SELECT to_char(day, 'YYYY-MM-DD') AS day, SUM(member_count)::int AS signups
FROM analytics.members_summary
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        pgParams: hasTier ? [days, filters.ratingTier!] : [days],
        xColumn: "day",
        yColumns: ["signups"],
        sourceLabel: "Arena DB",
      };
    }

    case "pg_arena_members_by_tier":
      return {
        engine: "postgres_arena",
        query: `SELECT cf_rating_tier AS tier,
  SUM(member_count)::int AS members,
  SUM(CASE WHEN has_discord THEN member_count ELSE 0 END)::int AS discord_linked
FROM analytics.members_summary
GROUP BY cf_rating_tier
ORDER BY members DESC
LIMIT 20`,
        pgParams: [],
        xColumn: "tier",
        yColumns: ["members", "discord_linked"],
        sourceLabel: "Arena DB",
      };

    case "pg_arena_duels_daily":
      return {
        engine: "postgres_arena",
        query: `SELECT to_char(day, 'YYYY-MM-DD') AS day,
  SUM(duel_count)::int AS duels,
  SUM(CASE WHEN status = 'completed' THEN duel_count ELSE 0 END)::int AS completed
FROM analytics.duels_daily
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        pgParams: [days],
        xColumn: "day",
        yColumns: ["duels", "completed"],
        sourceLabel: "Arena DB",
      };

    case "pg_arena_forms_daily":
      return {
        engine: "postgres_arena",
        query: `SELECT to_char(day, 'YYYY-MM-DD') AS day,
  SUM(submission_count)::int AS submissions,
  SUM(total_participants)::int AS participants
FROM analytics.forms_daily
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        pgParams: [days],
        xColumn: "day",
        yColumns: ["submissions", "participants"],
        sourceLabel: "Arena DB",
      };

    case "pg_arena_nav_tabs":
      return {
        engine: "postgres_arena",
        query: `SELECT tab_key, open_users_count AS users
FROM analytics.nav_tabs_summary
ORDER BY open_users_count DESC
LIMIT 25`,
        pgParams: [],
        xColumn: "tab_key",
        yColumns: ["users"],
        sourceLabel: "Arena DB",
      };

    case "pg_reviews_lectures_daily":
      return {
        engine: "postgres_reviews",
        query: `SELECT to_char(held_day, 'YYYY-MM-DD') AS day,
  SUM(total_attendance)::int AS attendance,
  SUM(total_reviews)::int AS reviews,
  SUM(lecture_count)::int AS lectures
FROM analytics.reviews_lectures_aggregate
WHERE held_day >= CURRENT_DATE - ($1::int)
GROUP BY held_day
ORDER BY held_day ASC
LIMIT ${limit}`,
        pgParams: [days],
        xColumn: "day",
        yColumns: ["attendance", "reviews"],
        sourceLabel: "Reviews DB",
      };

    case "pg_reviews_ratings":
      return {
        engine: "postgres_reviews",
        query: `SELECT semester_slug, level, review_count, avg_overall, avg_clarity, avg_pace, avg_interactivity
FROM analytics.reviews_ratings_aggregate
ORDER BY semester_slug DESC, level ASC
LIMIT 50`,
        pgParams: [],
        xColumn: "semester_slug",
        yColumns: ["review_count", "avg_overall"],
        sourceLabel: "Reviews DB",
      };

    case "pg_ide_rooms_daily":
      return {
        engine: "postgres_ide",
        query: `SELECT to_char(day, 'YYYY-MM-DD') AS day,
  SUM(rooms_created)::int AS rooms_created
FROM analytics.ide_rooms_daily
WHERE day >= CURRENT_DATE - ($1::int)
GROUP BY day
ORDER BY day ASC
LIMIT ${limit}`,
        pgParams: [days],
        xColumn: "day",
        yColumns: ["rooms_created"],
        sourceLabel: "IDE DB",
      };
  }
}

/** Normalize a date or dimension value into a stable join key (e.g. `2026-12-28`). */
export function normalizeJoinBucket(val: unknown, mode: "day" | "dimension"): string {
  if (val === null || val === undefined) return "unknown";
  const str = String(val).trim();
  if (mode === "day") {
    const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(str);
    if (isoMatch) return isoMatch[1];
  }
  return str || "unknown";
}

function toNumber(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

/**
 * In-app dual-source join engine: merges two query results (e.g. PostHog HogQL + Arena Postgres)
 * on their shared `day` or `dimension` bucket, returning unified columns & sorted rows.
 */
export function joinDualSeries(opts: {
  leftColumns: string[];
  leftRows: unknown[][];
  leftXCol: string;
  leftYCol: string;
  leftLabel: string;
  rightColumns: string[];
  rightRows: unknown[][];
  rightXCol: string;
  rightYCol: string;
  rightLabel: string;
  joinKey: "day" | "dimension";
}): { columns: string[]; rows: unknown[][]; xColumn: string; yColumns: [string, string] } {
  const leftXIdx = Math.max(0, opts.leftColumns.indexOf(opts.leftXCol));
  const leftYIdx = Math.max(1, opts.leftColumns.indexOf(opts.leftYCol));
  const rightXIdx = Math.max(0, opts.rightColumns.indexOf(opts.rightXCol));
  const rightYIdx = Math.max(1, opts.rightColumns.indexOf(opts.rightYCol));

  const buckets = new Map<string, { left: number; right: number }>();

  for (const row of opts.leftRows) {
    const k = normalizeJoinBucket(row[leftXIdx], opts.joinKey);
    const cur = buckets.get(k) ?? { left: 0, right: 0 };
    cur.left += toNumber(row[leftYIdx]);
    buckets.set(k, cur);
  }

  for (const row of opts.rightRows) {
    const k = normalizeJoinBucket(row[rightXIdx], opts.joinKey);
    const cur = buckets.get(k) ?? { left: 0, right: 0 };
    cur.right += toNumber(row[rightYIdx]);
    buckets.set(k, cur);
  }

  const keys = [...buckets.keys()].sort((a, b) => a.localeCompare(b));
  const xCol = opts.joinKey === "day" ? "day" : "bucket";
  const leftKey = opts.leftLabel.trim() || "Series A";
  const rightKey =
    opts.rightLabel.trim() && opts.rightLabel.trim() !== leftKey
      ? opts.rightLabel.trim()
      : `${opts.rightLabel.trim() || "Series B"} (2)`;

  const rows: unknown[][] = keys.map((k) => {
    const pair = buckets.get(k)!;
    return [k, pair.left, pair.right];
  });

  return {
    columns: [xCol, leftKey, rightKey],
    rows,
    xColumn: xCol,
    yColumns: [leftKey, rightKey],
  };
}

/**
 * Pivot long-format `(x, series, value)` rows into wide-format columns for Stacked Bar charts.
 */
export function pivotSeriesRows(
  columns: string[],
  rows: unknown[][],
  xCol: string,
  pivotCol: string,
  valCol: string,
): { columns: string[]; rows: unknown[][]; yColumns: string[] } {
  const xIdx = columns.indexOf(xCol);
  const pIdx = columns.indexOf(pivotCol);
  const vIdx = columns.indexOf(valCol);
  if (xIdx < 0 || pIdx < 0 || vIdx < 0) {
    return { columns, rows, yColumns: columns.slice(1) };
  }

  const seriesKeys = new Set<string>();
  const byX = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const x = String(row[xIdx] ?? "");
    const s = String(row[pIdx] ?? "other");
    const v = toNumber(row[vIdx]);
    seriesKeys.add(s);
    let inner = byX.get(x);
    if (!inner) {
      inner = new Map<string, number>();
      byX.set(x, inner);
    }
    inner.set(s, (inner.get(s) ?? 0) + v);
  }

  const orderedSeries = [...seriesKeys].slice(0, 8);
  const orderedX = [...byX.keys()].sort((a, b) => a.localeCompare(b));
  const wideRows: unknown[][] = orderedX.map((x) => {
    const inner = byX.get(x)!;
    return [x, ...orderedSeries.map((s) => inner.get(s) ?? 0)];
  });

  return {
    columns: [xCol, ...orderedSeries],
    rows: wideRows,
    yColumns: orderedSeries,
  };
}

/**
 * Formula-injection-safe RFC-4180 CSV serializer for widget & Query Lab exports.
 * Delegates to `@pxl/server/csv` to neutralize formula prefixes (`=`, `+`, `-`, `@`, `|`, tab, CR, leading whitespace/newlines).
 */
export function formatSafeCsv(columns: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const normalizeCell = (raw: unknown): CsvCell => {
    if (raw === null || raw === undefined) return "";
    if (typeof raw === "number" || typeof raw === "boolean" || typeof raw === "bigint" || raw instanceof Date) {
      return raw;
    }
    return typeof raw === "object" ? JSON.stringify(raw) : String(raw);
  };

  const matrix: CsvCell[][] = [
    [...columns],
    ...rows.map((row) => columns.map((_, idx) => normalizeCell(row[idx]))),
  ];
  return serializeCsv(matrix, { bom: false, lineEnding: "\r\n", trailingNewline: false });
}

/** Validate a WidgetQuerySpec payload coming from the API before storing in Postgres JSONB. */
export function validateWidgetQuerySpec(raw: unknown): { ok: true; spec: WidgetQuerySpec } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid widget query specification." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.kind === "dataset") {
    if (typeof obj.datasetId !== "string" || !DATASET_BY_ID.has(obj.datasetId as DatasetId)) {
      return { ok: false, error: "Unknown dataset selected." };
    }
    const spec: DatasetQuerySpec = {
      kind: "dataset",
      datasetId: obj.datasetId as DatasetId,
    };
    if (typeof obj.event === "string" && VALID_EVENT_NAMES.has(obj.event)) {
      spec.event = obj.event;
    }
    if (typeof obj.experimentKey === "string" && VALID_EXPERIMENT_KEYS.has(obj.experimentKey)) {
      spec.experimentKey = obj.experimentKey;
    }
    if (Array.isArray(obj.funnelSteps)) {
      const steps = obj.funnelSteps.filter((s): s is string => typeof s === "string" && VALID_EVENT_NAMES.has(s)).slice(0, 6);
      if (steps.length >= 2) spec.funnelSteps = steps;
    }
    if (typeof obj.metricColumn === "string" && /^[a-z0-9_]{1,40}$/.test(obj.metricColumn)) {
      spec.metricColumn = obj.metricColumn;
    }
    if (typeof obj.limit === "number" && Number.isFinite(obj.limit)) {
      spec.limit = Math.min(500, Math.max(5, Math.floor(obj.limit)));
    }
    return { ok: true, spec };
  }

  if (obj.kind === "dual_join") {
    const left = validateWidgetQuerySpec(obj.left);
    const right = validateWidgetQuerySpec(obj.right);
    if (!left.ok || left.spec.kind !== "dataset") return { ok: false, error: "Invalid left dataset for dual join." };
    if (!right.ok || right.spec.kind !== "dataset") return { ok: false, error: "Invalid right dataset for dual join." };
    const joinKey = obj.joinKey === "dimension" ? "dimension" : "day";
    const leftLabel = typeof obj.leftLabel === "string" ? obj.leftLabel.trim().slice(0, 40) : "";
    const rightLabel = typeof obj.rightLabel === "string" ? obj.rightLabel.trim().slice(0, 40) : "";
    return {
      ok: true,
      spec: {
        kind: "dual_join",
        left: left.spec,
        right: right.spec,
        joinKey,
        leftLabel: leftLabel || "Left Metric",
        rightLabel: rightLabel || "Right Metric",
      },
    };
  }

  if (obj.kind === "raw") {
    const engine = obj.engine;
    if (
      engine !== "hogql" &&
      engine !== "postgres_arena" &&
      engine !== "postgres_reviews" &&
      engine !== "postgres_ide"
    ) {
      return { ok: false, error: "Unsupported raw query engine." };
    }
    if (typeof obj.query !== "string" || obj.query.trim().length < 6 || obj.query.length > 8_000) {
      return { ok: false, error: "Raw query text must be between 6 and 8,000 characters." };
    }
    return {
      ok: true,
      spec: {
        kind: "raw",
        engine,
        query: obj.query.trim(),
        ...(typeof obj.xColumn === "string" ? { xColumn: obj.xColumn.slice(0, 60) } : {}),
        ...(Array.isArray(obj.yColumns)
          ? { yColumns: obj.yColumns.filter((c): c is string => typeof c === "string").slice(0, 6).map((c) => c.slice(0, 60)) }
          : {}),
      },
    };
  }

  return { ok: false, error: "Unsupported widget query kind." };
}
