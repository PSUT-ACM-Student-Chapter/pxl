// Curated Visual Builder dataset registry, safe parameterized HogQL/SQL compiler,
// in-app dual-source join engine, and formula-injection-safe CSV serializer.

import { HIIT_ANALYTICS_EVENTS, PXL_EVENT_CATALOG } from "@pxl/analytics/events";
import { buildHiitIdeFunnelHogQL } from "@pxl/analytics/hogql";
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
  | "ph_ide_time_to_first_run"
  | "ph_ide_verdicts"
  | "ph_ide_engines_latency"
  | "ph_ide_exit_classification"
  | "ph_ide_feature_adoption"
  | "ph_arena_feature_roi"
  | "ph_gitgud_delta_outcomes"
  | "ph_arena_to_ide_funnel"
  | "ph_hiit_ide_funnel"
  | "ph_ide_to_arena_acquisition"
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
    id: "ph_ide_time_to_first_run",
    label: "IDE Time-to-First-Run (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "p50 & p90 wall-clock and active seconds before a user's first run in an IDE session, by language & source.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_ide_verdicts",
    label: "IDE Run Outcomes / Verdicts (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "IDE execution breakdown by outcome (ok, output_match, compile_error, runtime_error, tle, infra_error).",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_ide_engines_latency",
    label: "IDE Runner Engines & Latency (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Execution volume, p50/p95 duration (ms), and offline share grouped by runner engine.",
    defaultViz: "table",
    joinKey: "dimension",
  },
  {
    id: "ph_ide_exit_classification",
    label: "IDE Session Exit Classification (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Classifies IDE exits into AC/sample-match, problem switch, copied code, stuck/error, or zero-run bounce.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_ide_feature_adoption",
    label: "IDE Feature Adoption Leaderboard (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Unique users and usage counts across IDE tools, multi-peer Collab rooms, Share links, Cloud Sync, and ICPC Cockpit.",
    defaultViz: "table",
    joinKey: "dimension",
  },
  {
    id: "ph_arena_feature_roi",
    label: "Arena Feature ROI — Reach vs. Repeatability (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Reach (% of active users) and average uses per active user across Arena pillars and IDE.",
    defaultViz: "table",
    joinKey: "dimension",
  },
  {
    id: "ph_gitgud_delta_outcomes",
    label: "Gitgud Outcomes by Difficulty Delta (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Gitgud solve, abandon, and reroll rates plus median completion time bucketed by problem-minus-user rating delta.",
    defaultViz: "bar",
    joinKey: "dimension",
  },
  {
    id: "ph_arena_to_ide_funnel",
    label: "Arena → IDE → Solve Funnel (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Cross-app progression from clicking Open in IDE on Arena to running code, copying, and solving on Codeforces.",
    defaultViz: "funnel",
    joinKey: "dimension",
  },
  {
    id: "ph_hiit_ide_funnel",
    label: "HIIT → PXL IDE → Solve Funnel (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Cross-app 24h conversion from opening a HIIT problem in PXL IDE to running code, copying, and solving on Codeforces.",
    defaultViz: "funnel",
    joinKey: "dimension",
  },
  {
    id: "ph_ide_to_arena_acquisition",
    label: "Anonymous IDE → Arena Sign-In Funnel (PostHog)",
    source: "posthog",
    sourceLabel: "PostHog",
    description: "Conversion of anonymous PXL IDE visitors into signed-in or newly created Arena accounts.",
    defaultViz: "funnel",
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
  funnelSteps?: readonly string[];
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
    whereClauses.push("coalesce(nullIf(toString(properties.app), ''), toString(properties.pxl_app)) = {app}");
    values.app = filters.app;
  }
  if (filters.ratingTier && filters.ratingTier !== "all") {
    whereClauses.push("person.properties.cf_rating_tier = {rating_tier}");
    values.rating_tier = filters.ratingTier;
  }
  return { whereClauses, values };
}

function compileOrderedEventFunnel(
  days: number,
  filters: GlobalDashboardFilters,
  steps: readonly string[],
): CompiledQuery {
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
    funnelSteps: steps,
    sourceLabel: "PostHog",
  };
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
        query: `SELECT coalesce(nullIf(toString(properties.app), ''), nullIf(toString(properties.pxl_app), ''), 'arena') AS app, count() AS events, count(DISTINCT person_id) AS unique_users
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
      return compileOrderedEventFunnel(days, filters, steps);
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

    case "ph_ide_time_to_first_run": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push(
        "event = 'ide_run'",
        "toInt64OrNull(toString(properties.run_index_in_session)) = 1",
        "toFloat64OrNull(toString(properties.time_since_open_sec)) IS NOT NULL",
      );
      return {
        engine: "hogql",
        query: `WITH raw AS (
  SELECT concat(
      coalesce(nullIf(toString(properties.language), ''), 'unknown'),
      ' · ',
      coalesce(nullIf(toString(properties.problem_source), ''), 'standalone')
    ) AS segment,
    count() AS first_runs,
    quantile(0.5)(toFloat64OrNull(toString(properties.time_since_open_sec))) AS raw_p50_wall,
    quantile(0.9)(toFloat64OrNull(toString(properties.time_since_open_sec))) AS raw_p90_wall,
    quantile(0.5)(toFloat64OrNull(toString(properties.active_sec_before_run))) AS raw_p50_active,
    quantile(0.9)(toFloat64OrNull(toString(properties.active_sec_before_run))) AS raw_p90_active
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY segment
)
SELECT segment,
  first_runs,
  if(raw_p50_active IS NOT NULL AND isFinite(raw_p50_active), round(raw_p50_active, 1), 0) AS p50_active_sec,
  if(raw_p90_active IS NOT NULL AND isFinite(raw_p90_active), round(raw_p90_active, 1), 0) AS p90_active_sec,
  if(raw_p50_wall IS NOT NULL AND isFinite(raw_p50_wall), round(raw_p50_wall, 1), 0) AS p50_wall_sec,
  if(raw_p90_wall IS NOT NULL AND isFinite(raw_p90_wall), round(raw_p90_wall, 1), 0) AS p90_wall_sec
FROM raw
ORDER BY first_runs DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "segment",
        yColumns: ["p50_active_sec", "p90_active_sec", "p50_wall_sec", "p90_wall_sec"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_verdicts": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event = 'ide_run'");
      return {
        engine: "hogql",
        query: `WITH grouped AS (
  SELECT multiIf(
      coalesce(toString(properties.outcome), '') = 'ok' AND coalesce(toString(properties.output_matched), '') = 'true', 'output_match',
      coalesce(toString(properties.outcome), '') = 'ok' AND coalesce(toString(properties.output_matched), '') = 'false', 'output_mismatch',
      coalesce(toString(properties.outcome), '') = 'ce', 'compile_error',
      coalesce(toString(properties.outcome), '') = 're', 'runtime_error',
      coalesce(toString(properties.outcome), '') = 'error', 'infra_error',
      coalesce(nullIf(toString(properties.outcome), ''), 'unknown')
    ) AS outcome,
    count() AS runs,
    count(DISTINCT person_id) AS unique_users
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY outcome
)
SELECT outcome,
  runs,
  unique_users,
  round(100.0 * runs / greatest(sum(runs) OVER (), 1), 1) AS share_pct
FROM grouped
ORDER BY runs DESC
LIMIT 15`,
        hogqlValues: values,
        xColumn: "outcome",
        yColumns: ["runs", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_engines_latency": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event = 'ide_run'");
      return {
        engine: "hogql",
        query: `WITH grouped AS (
  SELECT coalesce(nullIf(toString(properties.runner_kind), ''), 'unknown') AS runner_kind,
    count() AS runs,
    count(DISTINCT person_id) AS unique_users,
    quantile(0.5)(toFloat64OrNull(toString(properties.duration_ms))) AS raw_p50_ms,
    quantile(0.95)(toFloat64OrNull(toString(properties.duration_ms))) AS raw_p95_ms,
    round(100.0 * countIf(coalesce(toString(properties.offline), '') = 'true') / greatest(count(), 1), 1) AS offline_pct
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY runner_kind
)
SELECT runner_kind,
  runs,
  unique_users,
  if(raw_p50_ms IS NOT NULL AND isFinite(raw_p50_ms), round(raw_p50_ms, 0), 0) AS p50_ms,
  if(raw_p95_ms IS NOT NULL AND isFinite(raw_p95_ms), round(raw_p95_ms, 0), 0) AS p95_ms,
  offline_pct
FROM grouped
ORDER BY runs DESC
LIMIT 15`,
        hogqlValues: values,
        xColumn: "runner_kind",
        yColumns: ["runs", "p50_ms", "p95_ms"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_exit_classification": {
      // Cross-app join (`ide_session_summary` + `ide_run` sample match + `ide_problem_switched` + Arena AC):
      // pushes signal filters into WHERE and collapses auxiliary timestamps to 1 row per `person_id` (zero fanout).
      const { whereClauses, values } = buildHogqlFilters(days, { ratingTier: filters.ratingTier });
      const baseWhere = whereClauses.join(" AND ");
      return {
        engine: "hogql",
        query: `WITH sessions AS (
  SELECT person_id,
    timestamp AS ts,
    least(greatest(coalesce(toInt64OrNull(toString(properties.total_duration_sec)), 0), 60), 14400) AS dur_sec,
    coalesce(toInt64OrNull(toString(properties.runs_count)), 0) AS runs_count,
    if(coalesce(toString(properties.edits_occurred), '') = 'true', 1, 0) AS edits_occurred,
    if(coalesce(toString(properties.copied_code), '') = 'true', 1, 0) AS copied_code,
    coalesce(nullIf(toString(properties.last_outcome), ''), '') AS last_outcome
  FROM events
  WHERE ${baseWhere} AND event = 'ide_session_summary'
),
person_signals AS (
  SELECT person_id,
    groupArrayIf(timestamp, event IN ('cf_problem_solved', 'icpc_submission_judged')) AS ac_ts,
    groupArrayIf(timestamp, event = 'ide_run') AS match_ts,
    groupArrayIf(timestamp, event = 'ide_problem_switched') AS switch_ts
  FROM events
  WHERE ${baseWhere}
    AND (
      event = 'cf_problem_solved'
      OR (event = 'icpc_submission_judged' AND coalesce(toString(properties.verdict), '') = 'AC')
      OR (event = 'ide_run' AND coalesce(toString(properties.output_matched), '') = 'true')
      OR event = 'ide_problem_switched'
    )
  GROUP BY person_id
),
classified AS (
  SELECT s.person_id AS person_id,
    multiIf(
      s.runs_count = 0 AND s.edits_occurred = 0, 'Zero-Run Bounce / Read-Only',
      s.runs_count = 0, 'Edited Without Running',
      arrayExists(t -> t >= s.ts - toIntervalSecond(s.dur_sec) AND t <= s.ts + INTERVAL 30 MINUTE, sig.ac_ts)
        OR arrayExists(t -> t >= s.ts - toIntervalSecond(s.dur_sec) AND t <= s.ts, sig.match_ts), 'AC / Sample-Matched Exit',
      arrayExists(t -> t >= s.ts - toIntervalSecond(s.dur_sec) AND t <= s.ts, sig.switch_ts), 'Switched Problem',
      s.copied_code = 1 AND s.last_outcome = 'ok', 'Copied Working Code',
      s.last_outcome IN ('ce', 're', 'tle', 'error', 'rate_limited'), 'Stuck / Error Exit',
      'Normal Run Exit'
    ) AS exit_class
  FROM sessions s
  LEFT JOIN person_signals sig ON sig.person_id = s.person_id
)
SELECT exit_class,
  count() AS sessions,
  count(DISTINCT person_id) AS unique_users
FROM classified
GROUP BY exit_class
ORDER BY sessions DESC
LIMIT 10`,
        hogqlValues: values,
        xColumn: "exit_class",
        yColumns: ["sessions", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_feature_adoption": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push(
        `event IN (
          'ide_feature_used', 'ide_room_created', 'ide_room_session_summary',
          'ide_share', 'ide_share_opened', 'ide_cloud_sync_ok',
          'ide_icpc_entered', 'ide_icpc_submitted', 'ide_template_inserted',
          'ide_history_restored', 'ide_workspace_search_used', 'ide_vim_toggled',
          'ide_timer_started', 'ide_rubber_duck_used', 'ide_pet_interacted', 'ide_theme_changed'
        )`,
      );
      return {
        engine: "hogql",
        query: `WITH mapped AS (
  SELECT person_id,
    multiIf(
      event = 'ide_feature_used', coalesce(nullIf(toString(properties.feature), ''), 'other_tool'),
      event = 'ide_room_session_summary' AND coalesce(toInt64OrNull(toString(properties.max_concurrent_peers)), 0) >= 2, 'collab_multi_peer_room',
      event = 'ide_room_created', 'collab_room_created',
      event = 'ide_share', 'share_link_created',
      event = 'ide_share_opened', 'share_link_opened',
      event = 'ide_cloud_sync_ok', 'cloud_workspace_sync',
      event = 'ide_icpc_entered', 'icpc_cockpit',
      event = 'ide_icpc_submitted', 'icpc_cockpit_submit',
      event = 'ide_template_inserted', 'code_templates',
      event = 'ide_history_restored', 'file_history_restore',
      event = 'ide_workspace_search_used', 'workspace_search',
      event = 'ide_vim_toggled' AND coalesce(toString(properties.enabled), '') = 'true', 'vim_mode',
      event = 'ide_timer_started', 'solve_stopwatch',
      event = 'ide_rubber_duck_used', 'rubber_duck_debugger',
      event = 'ide_pet_interacted', 'ide_pixel_pet',
      event = 'ide_theme_changed', 'ide_theme_switcher',
      ''
    ) AS feature
  FROM events
  WHERE ${whereClauses.join(" AND ")}
)
SELECT feature,
  count(DISTINCT person_id) AS unique_users,
  count() AS uses,
  round(count() / greatest(count(DISTINCT person_id), 1), 2) AS uses_per_user
FROM mapped
WHERE feature != ''
GROUP BY feature
ORDER BY unique_users DESC, uses DESC
LIMIT 25`,
        hogqlValues: values,
        xColumn: "feature",
        yColumns: ["unique_users", "uses"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_arena_feature_roi": {
      // Cross-app pillar comparison across Arena + IDE: scope both numerator and denominator to Arena/IDE
      // and CROSS JOIN the 1-row active_base CTE instead of a scalar subquery inside GROUP BY.
      const { whereClauses, values } = buildHogqlFilters(days, { ratingTier: filters.ratingTier });
      const hiitEventsSql = HIIT_ANALYTICS_EVENTS.map((e) => `'${e}'`).join(", ");
      const baseWhere = whereClauses.join(" AND ");
      const appScope = "coalesce(nullIf(toString(properties.app), ''), nullIf(toString(properties.pxl_app), ''), 'arena') IN ('arena', 'ide')";
      return {
        engine: "hogql",
        query: `WITH active_base AS (
  SELECT greatest(count(DISTINCT person_id), 1) AS total_active_users
  FROM events
  WHERE ${baseWhere} AND event NOT LIKE '$%' AND ${appScope}
),
tagged AS (
  SELECT person_id,
    multiIf(
      event IN ('gitgud_rolled', 'gitgud_rerolled', 'gitgud_version_switched', 'gitgud_completed'), 'gitgud',
      event = 'daily_checked', 'daily',
      event IN ('duel_challenged', 'duel_challenge_resolved', 'duel_resigned', 'duel_finished'), 'duels',
      event IN ('minidiv_hosted', 'minidiv_joined'), 'minidiv',
      event IN ('training_track_viewed', 'training_problem_checked', 'training_lecture_completed'), 'training',
      event = 'coach_action', 'coach',
      event IN (${hiitEventsSql}), 'hiit',
      event = 'todo_task_changed', 'todo',
      event IN ('shop_viewed', 'shop_slot_selected', 'shop_item_previewed', 'shop_item_purchased', 'shop_item_equipped'), 'shop',
      event = 'team_action', 'teams',
      event IN ('contest_hub_viewed', 'contest_action', 'contest_registered', 'contest_first_submit', 'icpc_submission_judged', 'ide_icpc_entered'), 'icpc',
      event IN ('arena_to_ide_clicked', 'ide_launched_from_arena', 'ide_run', 'ide_session_started'), 'ide',
      ''
    ) AS pillar
  FROM events
  WHERE ${baseWhere}
    AND ${appScope}
    AND event IN (
      'gitgud_rolled', 'gitgud_rerolled', 'gitgud_version_switched', 'gitgud_completed',
      'daily_checked',
      'duel_challenged', 'duel_challenge_resolved', 'duel_resigned', 'duel_finished',
      'minidiv_hosted', 'minidiv_joined',
      'training_track_viewed', 'training_problem_checked', 'training_lecture_completed',
      'coach_action', ${hiitEventsSql}, 'todo_task_changed',
      'shop_viewed', 'shop_slot_selected', 'shop_item_previewed', 'shop_item_purchased', 'shop_item_equipped',
      'team_action',
      'contest_hub_viewed', 'contest_action', 'contest_registered', 'contest_first_submit', 'icpc_submission_judged', 'ide_icpc_entered',
      'arena_to_ide_clicked', 'ide_launched_from_arena', 'ide_run', 'ide_session_started'
    )
)
SELECT tagged.pillar AS pillar,
  count(DISTINCT tagged.person_id) AS unique_users,
  round(100.0 * count(DISTINCT tagged.person_id) / greatest(any(active_base.total_active_users), 1), 1) AS reach_pct,
  count() AS total_uses,
  round(count() / greatest(count(DISTINCT tagged.person_id), 1), 2) AS uses_per_user
FROM tagged
CROSS JOIN active_base
WHERE tagged.pillar != ''
GROUP BY tagged.pillar
ORDER BY unique_users DESC, total_uses DESC
LIMIT 20`,
        hogqlValues: values,
        xColumn: "pillar",
        yColumns: ["reach_pct", "uses_per_user", "unique_users"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_gitgud_delta_outcomes": {
      const { whereClauses, values } = buildHogqlFilters(days, filters);
      whereClauses.push("event IN ('gitgud_rolled', 'gitgud_completed', 'gitgud_rerolled')");
      return {
        engine: "hogql",
        query: `WITH raw AS (
  SELECT event,
    coalesce(toString(properties.outcome), '') AS outcome,
    toInt64OrNull(toString(properties.rating_delta)) AS d,
    toFloat64OrNull(toString(properties.time_to_complete_min)) AS mins
  FROM events
  WHERE ${whereClauses.join(" AND ")}
),
bucketed AS (
  SELECT
    multiIf(
      d IS NULL, 'unrated',
      d <= -150, '-200 or easier',
      d < -50, '-100',
      d < 50, '0 (at rating)',
      d < 150, '+100',
      d < 250, '+200',
      d < 350, '+300',
      '+400+'
    ) AS delta_bucket,
    multiIf(
      d IS NULL, 99,
      d <= -150, 1,
      d < -50, 2,
      d < 50, 3,
      d < 150, 4,
      d < 250, 5,
      d < 350, 6,
      7
    ) AS delta_order,
    countIf(event = 'gitgud_rolled') AS rolled,
    countIf(event = 'gitgud_completed' AND outcome = 'solved') AS solved,
    countIf(event = 'gitgud_completed' AND outcome = 'abandoned') AS abandoned,
    countIf(event = 'gitgud_rerolled') AS rerolled,
    quantileIf(0.5)(mins, event = 'gitgud_completed' AND outcome = 'solved' AND mins IS NOT NULL) AS raw_median_min
  FROM raw
  GROUP BY delta_bucket, delta_order
)
SELECT delta_bucket,
  rolled,
  solved,
  abandoned,
  rerolled,
  round(100.0 * solved / greatest(solved + abandoned, 1), 1) AS solve_rate_pct,
  round(100.0 * abandoned / greatest(solved + abandoned, 1), 1) AS abandon_rate_pct,
  round(100.0 * rerolled / greatest(rolled + rerolled, 1), 1) AS reroll_rate_pct,
  if(raw_median_min IS NOT NULL AND isFinite(raw_median_min), round(raw_median_min, 1), 0) AS median_solve_min
FROM bucketed
ORDER BY delta_order ASC
LIMIT 15`,
        hogqlValues: values,
        xColumn: "delta_bucket",
        yColumns: ["solve_rate_pct", "abandon_rate_pct"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_arena_to_ide_funnel": {
      // Single-pass 24h ClickHouse windowFunnel (explicit toDateTime(timestamp) for second precision
      // across ClickHouse DateTime64 versions) so repeat IDE/CF users still convert accurately.
      const { whereClauses, values } = buildHogqlFilters(days, { ratingTier: filters.ratingTier });
      whereClauses.push("event IN ('arena_to_ide_clicked', 'ide_run', 'ide_code_copied', 'cf_problem_solved')");
      return {
        engine: "hogql",
        query: `WITH per_person AS (
  SELECT person_id,
    windowFunnel(86400)(
      toDateTime(timestamp),
      event = 'arena_to_ide_clicked',
      event = 'ide_run',
      event = 'ide_code_copied',
      event = 'cf_problem_solved'
    ) AS max_step
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY person_id
)
SELECT countIf(max_step >= 1) AS step_0,
  countIf(max_step >= 2) AS step_1,
  countIf(max_step >= 3) AS step_2,
  countIf(max_step >= 4) AS step_3
FROM per_person
LIMIT 1`,
        hogqlValues: values,
        xColumn: "step",
        yColumns: ["users"],
        funnelSteps: ["arena_to_ide_clicked", "ide_run", "ide_code_copied", "cf_problem_solved"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_hiit_ide_funnel": {
      const { whereClauses, values } = buildHogqlFilters(days, { ratingTier: filters.ratingTier });
      return {
        engine: "hogql",
        query: buildHiitIdeFunnelHogQL(whereClauses),
        hogqlValues: values,
        xColumn: "step",
        yColumns: ["users"],
        funnelSteps: ["arena_to_ide_clicked", "ide_run", "ide_code_copied", "cf_problem_solved"],
        sourceLabel: "PostHog",
      };
    }

    case "ph_ide_to_arena_acquisition": {
      // Cross-app funnel: anonymous IDE visit -> Arena sign-in (full-page OAuth or in-tab) or account creation.
      // Uses max(t_1) >= min(t_0) so repeat visitors who signed in earlier in the window still convert accurately.
      const { whereClauses, values } = buildHogqlFilters(days, { ratingTier: filters.ratingTier });
      whereClauses.push("event IN ('ide_session_started', 'ide_auth_changed', 'account_created', 'account_signed_in')");
      return {
        engine: "hogql",
        query: `WITH per_person AS (
  SELECT person_id,
    min(if(event = 'ide_session_started' AND coalesce(toString(properties.signed_in), '') = 'false', timestamp, NULL)) AS t_0,
    max(if(
      (event = 'ide_auth_changed' AND coalesce(toString(properties.action), '') = 'signed_in')
        OR (event = 'ide_session_started' AND coalesce(toString(properties.signed_in), '') = 'true')
        OR event IN ('account_created', 'account_signed_in'),
      timestamp,
      NULL
    )) AS t_1
  FROM events
  WHERE ${whereClauses.join(" AND ")}
  GROUP BY person_id
)
SELECT countIf(t_0 IS NOT NULL) AS step_0,
  countIf(t_0 IS NOT NULL AND t_1 IS NOT NULL AND t_1 >= t_0) AS step_1
FROM per_person
LIMIT 1`,
        hogqlValues: values,
        xColumn: "step",
        yColumns: ["users"],
        funnelSteps: ["anonymous_ide_visitor", "arena_signed_in_or_created"],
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

export type FunnelStepDatum = {
  step: string;
  users: number;
  pctOfFirst: number;
  pctOfPrev: number;
};

/**
 * Build monotonic ordered funnel steps from a single-row HogQL result (`step_0`, `step_1`, ...).
 */
export function buildOrderedFunnelSteps(
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
  orderedSteps: readonly string[],
): { funnel: FunnelStepDatum[]; tableColumns: string[]; tableRows: unknown[][] } {
  const firstRow = rows[0] ?? [];
  const counts = orderedSteps.map((_, idx) => {
    const colIdx = columns.indexOf(`step_${idx}`);
    return colIdx >= 0 ? Math.max(0, toNumber(firstRow[colIdx])) : 0;
  });

  const firstCount = counts[0] ?? 0;
  const funnel: FunnelStepDatum[] = orderedSteps.map((step, idx) => {
    const users = counts[idx] ?? 0;
    const prevCount = idx === 0 ? users : (counts[idx - 1] ?? 0);
    return {
      step,
      users,
      pctOfFirst: firstCount > 0 ? Math.min(100, Math.round((users / firstCount) * 1000) / 10) : 0,
      pctOfPrev:
        idx === 0
          ? firstCount > 0
            ? 100
            : 0
          : prevCount > 0
            ? Math.min(100, Math.round((users / prevCount) * 1000) / 10)
            : 0,
    };
  });

  return {
    funnel,
    tableColumns: ["step", "users", "pct_of_start", "pct_of_prev"],
    tableRows: funnel.map((f) => [f.step, f.users, `${f.pctOfFirst}%`, `${f.pctOfPrev}%`]),
  };
}
