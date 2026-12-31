// Built-in Starter Dashboards available to all authorized Analytics staff.
// Staff with `analytics.dashboards` can clone any starter into a customizable personal or shared dashboard.

import type { DateRangeId, VizType, WidgetQuerySpec } from "./datasets";

export type StarterWidgetDefinition = {
  readonly id: string;
  readonly title: string;
  readonly span: 1 | 2;
  readonly vizType: VizType;
  readonly querySpec: WidgetQuerySpec;
  readonly subtitle?: string;
};

export type StarterDashboardDefinition = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly defaultRange: DateRangeId;
  readonly badges: readonly string[];
  readonly widgets: readonly StarterWidgetDefinition[];
};

export const STARTER_DASHBOARDS: readonly StarterDashboardDefinition[] = [
  {
    slug: "starter-overview",
    title: "Cross-App PXL Overview",
    description: "Headline engagement across Arena, IDE, Site, and Discord — combining PostHog activity with Arena problem solves.",
    category: "Executive",
    defaultRange: "30d",
    badges: ["PostHog", "Arena DB", "Joined"],
    widgets: [
      {
        id: "ov-active-users",
        title: "Active Users (PostHog)",
        span: 1,
        vizType: "kpi",
        subtitle: "Sum of daily active users across tracked PXL apps",
        querySpec: { kind: "dataset", datasetId: "ph_active_users_daily", metricColumn: "active_users" },
      },
      {
        id: "ov-arena-solves",
        title: "Problem Solves (Arena DB)",
        span: 1,
        vizType: "kpi",
        subtitle: "Accepted Codeforces solves recorded in Arena",
        querySpec: { kind: "dataset", datasetId: "pg_arena_solves_daily", metricColumn: "solves" },
      },
      {
        id: "ov-dual-users-solves",
        title: "Daily Active Users vs. Problem Solves",
        span: 2,
        vizType: "dual_overlay",
        subtitle: "Dual-source join combining PostHog active users (left) with Arena DB solves (right)",
        querySpec: {
          kind: "dual_join",
          joinKey: "day",
          left: { kind: "dataset", datasetId: "ph_active_users_daily", metricColumn: "active_users" },
          right: { kind: "dataset", datasetId: "pg_arena_solves_daily", metricColumn: "solves" },
          leftLabel: "Active Users (PostHog)",
          rightLabel: "Solves (Arena DB)",
        },
      },
      {
        id: "ov-events-by-app",
        title: "Activity Breakdown by App",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "ph_events_by_app" },
      },
      {
        id: "ov-members-tier",
        title: "Members by Codeforces Rating Tier",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "pg_arena_members_by_tier" },
      },
    ],
  },
  {
    slug: "starter-experiments",
    title: "Experiments & A/B Tests",
    description: "Variant exposures, goal conversions, and navigation panel behavior for active PXL experiments.",
    category: "Experiments",
    defaultRange: "30d",
    badges: ["PostHog", "Arena DB"],
    widgets: [
      {
        id: "exp-nav-layout",
        title: "Arena Nav Layout — Variant Performance",
        span: 2,
        vizType: "bar",
        subtitle: "Exposed users & nav_clicked conversions by variant",
        querySpec: { kind: "dataset", datasetId: "ph_experiment_variants", experimentKey: "arena_nav_layout" },
      },
      {
        id: "exp-nav-mru",
        title: "Quick Strip (MRU + Favorites) — Variant Performance",
        span: 2,
        vizType: "bar",
        subtitle: "Exposed users & conversions by quick-strip variant",
        querySpec: { kind: "dataset", datasetId: "ph_experiment_variants", experimentKey: "arena_nav_mru" },
      },
      {
        id: "exp-nav-surface",
        title: "Navigation Clicks, Opens & Abandons by Surface",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "ph_nav_activity" },
      },
      {
        id: "exp-open-tabs",
        title: "Most Kept-Open Menu Tabs",
        span: 1,
        vizType: "bar",
        subtitle: "Persisted across sessions in Arena member preferences",
        querySpec: { kind: "dataset", datasetId: "pg_arena_nav_tabs" },
      },
    ],
  },
  {
    slug: "starter-arena",
    title: "Arena Engagement & Onboarding",
    description:
      "Problem solving by difficulty band, member onboarding funnel, feature ROI, Gitgud difficulty cliffs, and Arena ↔ IDE cross-app funnels.",
    category: "Arena",
    defaultRange: "30d",
    badges: ["Arena DB", "PostHog", "Cross-App"],
    widgets: [
      {
        id: "ar-signups",
        title: "New Member Signups",
        span: 1,
        vizType: "kpi",
        querySpec: { kind: "dataset", datasetId: "pg_arena_members_daily" },
      },
      {
        id: "ar-duels",
        title: "1v1 Duels Played",
        span: 1,
        vizType: "kpi",
        querySpec: { kind: "dataset", datasetId: "pg_arena_duels_daily" },
      },
      {
        id: "ar-solves-band",
        title: "Daily Solves by Difficulty Band",
        span: 2,
        vizType: "stacked_bar",
        querySpec: { kind: "dataset", datasetId: "pg_arena_solves_by_band" },
      },
      {
        id: "ar-feature-roi",
        title: "Arena Feature ROI (Reach vs. Repeatability)",
        span: 2,
        vizType: "table",
        subtitle: "% of active users reached and average uses per active user across Arena pillars and IDE",
        querySpec: { kind: "dataset", datasetId: "ph_arena_feature_roi" },
      },
      {
        id: "ar-gitgud-delta",
        title: "Gitgud Solve vs. Abandon by Difficulty Delta",
        span: 2,
        vizType: "bar",
        subtitle: "Solve & abandon rates and median solve time bucketed by problem-minus-user rating delta",
        querySpec: { kind: "dataset", datasetId: "ph_gitgud_delta_outcomes" },
      },
      {
        id: "ar-to-ide-funnel",
        title: "Arena → IDE → Solve Cross-App Funnel",
        span: 1,
        vizType: "funnel",
        subtitle: "Unique users progressing from Open in IDE to run, code copy, and Codeforces AC",
        querySpec: { kind: "dataset", datasetId: "ph_arena_to_ide_funnel" },
      },
      {
        id: "ar-ide-acquisition",
        title: "Anonymous IDE → Arena Sign-In Conversion",
        span: 1,
        vizType: "funnel",
        subtitle: "Anonymous IDE visitors who subsequently sign in or create an Arena account",
        querySpec: { kind: "dataset", datasetId: "ph_ide_to_arena_acquisition" },
      },
      {
        id: "ar-onboarding-funnel",
        title: "Member Onboarding Funnel",
        span: 1,
        vizType: "funnel",
        querySpec: {
          kind: "dataset",
          datasetId: "ph_funnel",
          funnelSteps: ["account_created", "handle_verification_started", "first_post_onboarding_action"],
        },
      },
      {
        id: "ar-duels-trend",
        title: "Daily Duels Trend",
        span: 1,
        vizType: "line",
        querySpec: { kind: "dataset", datasetId: "pg_arena_duels_daily" },
      },
    ],
  },
  {
    slug: "starter-ide",
    title: "IDE & Collaborative Coding",
    description:
      "Code executions, time-to-first-run, verdicts, runner latency, session exits, feature adoption, and collaborative rooms across PXL IDE.",
    category: "IDE",
    defaultRange: "30d",
    badges: ["PostHog", "IDE DB", "Joined"],
    widgets: [
      {
        id: "ide-runs-kpi",
        title: "IDE Code Runs",
        span: 1,
        vizType: "kpi",
        querySpec: { kind: "dataset", datasetId: "ph_events_daily", event: "ide_run", metricColumn: "events" },
      },
      {
        id: "ide-rooms-kpi",
        title: "Collab Rooms Created",
        span: 1,
        vizType: "kpi",
        querySpec: { kind: "dataset", datasetId: "pg_ide_rooms_daily" },
      },
      {
        id: "ide-dual",
        title: "IDE Code Runs vs. Collaborative Rooms",
        span: 2,
        vizType: "dual_overlay",
        querySpec: {
          kind: "dual_join",
          joinKey: "day",
          left: { kind: "dataset", datasetId: "ph_events_daily", event: "ide_run", metricColumn: "events" },
          right: { kind: "dataset", datasetId: "pg_ide_rooms_daily", metricColumn: "rooms_created" },
          leftLabel: "IDE Runs (PostHog)",
          rightLabel: "Collab Rooms (IDE DB)",
        },
      },
      {
        id: "ide-extension-imports",
        title: "Codeforces Problems Opened from the Extension",
        span: 1,
        vizType: "line",
        subtitle: "Problems opened with their sample tests, and unique users, per day",
        querySpec: { kind: "dataset", datasetId: "ph_events_daily", event: "ide_samples_imported" },
      },
      {
        id: "ide-extension-funnel",
        title: "Extension → Code Run Funnel",
        span: 1,
        vizType: "funnel",
        subtitle: "Users who opened a problem from the extension and then ran code",
        querySpec: { kind: "dataset", datasetId: "ph_funnel", funnelSteps: ["ide_samples_imported", "ide_run"] },
      },
      {
        id: "ide-ttfr",
        title: "Time-to-First-Run (p50 / p90 Wall & Active Sec)",
        span: 2,
        vizType: "bar",
        subtitle: "First code run per session segmented by language and Arena vs. standalone entry",
        querySpec: { kind: "dataset", datasetId: "ph_ide_time_to_first_run" },
      },
      {
        id: "ide-verdicts",
        title: "Run Verdict Breakdown",
        span: 1,
        vizType: "bar",
        subtitle: "Distribution of compile, runtime, TLE, output match, and infra outcomes",
        querySpec: { kind: "dataset", datasetId: "ph_ide_verdicts" },
      },
      {
        id: "ide-langs",
        title: "Code Runs by Programming Language",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "ph_ide_languages" },
      },
      {
        id: "ide-engines",
        title: "Runner Engine Split & p95 Latency",
        span: 2,
        vizType: "table",
        subtitle: "Volume, p50/p95 run duration (ms), and offline share by execution engine",
        querySpec: { kind: "dataset", datasetId: "ph_ide_engines_latency" },
      },
      {
        id: "ide-exits",
        title: "Session Exit Classification",
        span: 2,
        vizType: "bar",
        subtitle: "AC/sample-matched exits vs. problem switches, copied code, stuck errors, and zero-run bounces",
        querySpec: { kind: "dataset", datasetId: "ph_ide_exit_classification" },
      },
      {
        id: "ide-features",
        title: "IDE Feature Adoption Leaderboard",
        span: 2,
        vizType: "table",
        subtitle: "Unique users and usage counts across power tools, multi-peer Collab rooms, Share links, Cloud Sync, and ICPC Cockpit",
        querySpec: { kind: "dataset", datasetId: "ph_ide_feature_adoption" },
      },
    ],
  },
  {
    slug: "starter-community",
    title: "Forms, Discord & Coarse Reviews",
    description: "Chapter forms, Discord slash commands, and strictly anonymous aggregate lecture ratings.",
    category: "Community",
    defaultRange: "90d",
    badges: ["Arena DB", "Reviews DB", "PostHog"],
    widgets: [
      {
        id: "com-forms",
        title: "Daily Form Submissions & Participants",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "pg_arena_forms_daily" },
      },
      {
        id: "com-discord",
        title: "Top Discord Slash Commands",
        span: 1,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "ph_discord_commands" },
      },
      {
        id: "com-reviews-attendance",
        title: "Coarse Lecture Attendance & Review Counts",
        span: 2,
        vizType: "bar",
        subtitle: "Coarse totals only — individual reviews and student identifiers are never exposed",
        querySpec: { kind: "dataset", datasetId: "pg_reviews_lectures_daily" },
      },
      {
        id: "com-reviews-ratings",
        title: "Semester Average Lecture Ratings (k >= 3)",
        span: 2,
        vizType: "table",
        subtitle: "Averages are automatically suppressed when fewer than 3 reviews exist",
        querySpec: { kind: "dataset", datasetId: "pg_reviews_ratings" },
      },
    ],
  },
];

export function getStarterDashboard(slug: string): StarterDashboardDefinition | undefined {
  return STARTER_DASHBOARDS.find((d) => d.slug === slug);
}

export function isStarterSlug(slug: string): boolean {
  return STARTER_DASHBOARDS.some((d) => d.slug === slug);
}
