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
    description: "Problem solving by difficulty band, member onboarding funnel, new signups, and 1v1 duels.",
    category: "Arena",
    defaultRange: "30d",
    badges: ["Arena DB", "PostHog"],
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
    description: "Code executions, language popularity, and collaborative room creation across PXL IDE.",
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
        id: "ide-langs",
        title: "Code Runs by Programming Language",
        span: 2,
        vizType: "bar",
        querySpec: { kind: "dataset", datasetId: "ph_ide_languages" },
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
