#!/usr/bin/env node
/**
 * Provision (idempotently) starter PXL product dashboards in PostHog Cloud (EU).
 * Safe to re-run: reuses existing dashboards by name and skips insights that already exist.
 *
 * Usage:
 *   POSTHOG_PERSONAL_API_KEY=phx_... POSTHOG_PROJECT_ID=12345 node infra/posthog/setup-dashboards.mjs
 *
 * Preview without making API calls:
 *   node infra/posthog/setup-dashboards.mjs --dry-run
 *
 * Optional:
 *   POSTHOG_HOST=https://eu.posthog.com (default)
 */

function normalizePostHogApiHost(rawHost) {
  const trimmed = (rawHost || "https://eu.posthog.com").trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid POSTHOG_HOST "${trimmed}" — expected a valid http(s) URL.`);
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    throw new Error(`Invalid POSTHOG_HOST "${trimmed}" — expected a clean http(s) origin without credentials.`);
  }
  const origin = parsed.origin.replace(/\/+$/, "");
  const cloudIngest = origin.match(/^(https?:\/\/)(us|eu)\.i\.posthog\.com$/i);
  if (cloudIngest) {
    return `${cloudIngest[1]}${cloudIngest[2].toLowerCase()}.posthog.com`;
  }
  return origin;
}

const HOST = normalizePostHogApiHost(process.env.POSTHOG_HOST);
const API_KEY = process.env.POSTHOG_PERSONAL_API_KEY?.trim() || "";
const PROJECT_ID = process.env.POSTHOG_PROJECT_ID?.trim() || "";
const DRY_RUN = process.argv.includes("--dry-run");

function trendQuery({
  series,
  breakdown,
  breakdownType = "event",
  dateFrom = "-30d",
  interval = "day",
  display = "ActionsLineGraph",
  properties = [],
}) {
  return {
    kind: "InsightVizNode",
    source: {
      kind: "TrendsQuery",
      dateRange: { date_from: dateFrom },
      interval,
      series,
      ...(properties.length ? { properties } : {}),
      ...(breakdown ? { breakdownFilter: { breakdown, breakdown_type: breakdownType } } : {}),
      trendsFilter: { display },
    },
  };
}

const DASHBOARDS = [
  {
    name: "PXL · Product Overview (Arena + IDE)",
    description: "Cross-app traffic, top Arena pages, signed-in vs guest split, and device breakdown.",
    tags: ["pxl", "overview"],
    insights: [
      {
        name: "Daily Pageviews by App (Arena vs IDE)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Pageviews", math: "total" }],
          breakdown: "app",
        }),
      },
      {
        name: "Top Arena Pages (30d)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Arena Pageviews", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "$pathname",
          display: "ActionsTable",
        }),
      },
      {
        name: "Device Breakdown (Mobile vs Desktop)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Pageviews", math: "total" }],
          breakdown: "$device_type",
          display: "ActionsPie",
        }),
      },
      {
        name: "Arena Pageviews: Signed-In vs Guest",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Arena Pageviews", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "signed_in",
          display: "ActionsPie",
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Engagement & UX",
    description: "Active visitors, feature interactions (Duels & Mini Divs), and dead/rage clicks.",
    tags: ["pxl", "arena"],
    insights: [
      {
        name: "Daily & Weekly Active Arena Visitors",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$pageview", name: "DAU", math: "dau" },
            { kind: "EventsNode", event: "$pageview", name: "WAU", math: "weekly_active" },
          ],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
        }),
      },
      {
        name: "Arena Feature Events (Duels & Mini Divs)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "duel_challenged", name: "Duels Challenged", math: "total" },
            { kind: "EventsNode", event: "minidiv_hosted", name: "Mini Divs Hosted", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
      {
        name: "UX Friction: Dead Clicks & Rage Clicks (Arena)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$dead_click", name: "Dead Clicks", math: "total" },
            { kind: "EventsNode", event: "$rageclick", name: "Rage Clicks", math: "total" },
          ],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          display: "ActionsBar",
        }),
      },
      {
        name: "Top Clicked Arena Pages ($autocapture)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$autocapture", name: "Interactions", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "$pathname",
          display: "ActionsTable",
        }),
      },
    ],
  },
  {
    name: "PXL · IDE Usage & Compiler",
    description:
      "Compiler runs, runner & outcome splits, ICPC Cockpit workflows, Collab Room stability, Cloud Sync health, IDE themes/Vim, and Contest Mode restrictions (zero PII / zero source code).",
    tags: ["pxl", "ide"],
    insights: [
      {
        name: "Daily Code Runs by Language",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_run", name: "Code Runs", math: "total" }],
          breakdown: "language",
        }),
      },
      {
        name: "IDE Run Outcomes (OK / CE / RE / TLE / Rate-Limited)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_run", name: "Runs", math: "total" }],
          breakdown: "outcome",
          display: "ActionsBar",
        }),
      },
      {
        name: "IDE Runner Split (Native Worker vs Pyodide vs C++ WASM vs Fallback)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_run", name: "Runs", math: "total" }],
          breakdown: "runner_kind",
          display: "ActionsPie",
        }),
      },
      {
        name: "Runs With vs Without Expected Output Check",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_run", name: "Code Runs", math: "total" }],
          breakdown: "has_expected",
          display: "ActionsPie",
        }),
      },
      {
        name: "ICPC Cockpit Flow (Entered → Samples Run → Submitted)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "ide_icpc_entered", name: "Cockpit Entered" },
              { kind: "EventsNode", event: "ide_icpc_samples_run", name: "Samples Run" },
              { kind: "EventsNode", event: "ide_icpc_submitted", name: "Solution Submitted" },
            ],
            funnelsFilter: { funnelWindowInterval: 6, funnelWindowIntervalUnit: "hour" },
          },
        },
      },
      {
        name: "ICPC Pre-Submit Warning Impact (Shown vs Canceled vs Submitted Anyway)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_icpc_presubmit_warning", name: "Warnings", math: "total" }],
          breakdown: "action",
          display: "ActionsBar",
        }),
      },
      {
        name: "Share Links & Live Rooms Created",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "ide_share", name: "Share Links Copied", math: "total" },
            { kind: "EventsNode", event: "ide_room_created", name: "Live Rooms Created", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
      {
        name: "Collab Room Stability (Joined / Runs / Reconnected / Disconnected)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "ide_room_joined", name: "Rooms Joined", math: "total" },
            { kind: "EventsNode", event: "ide_room_run", name: "Room Runs", math: "total" },
            { kind: "EventsNode", event: "ide_room_reconnected", name: "Reconnected", math: "total" },
            { kind: "EventsNode", event: "ide_room_disconnected", name: "Disconnected", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
      {
        name: "IDE Cloud Sync Health (Succeeded vs Failed)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "ide_cloud_sync_ok", name: "Sync OK", math: "total" },
            { kind: "EventsNode", event: "ide_cloud_sync_failed", name: "Sync Failed", math: "total" },
          ],
        }),
      },
      {
        name: "IDE Color Theme Popularity",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "IDE Pageviews", math: "dau" }],
          properties: [{ key: "app", value: ["ide"], operator: "exact", type: "event" }],
          breakdown: "ide_theme",
          display: "ActionsBar",
        }),
      },
      {
        name: "IDE Power Tools (Vim, Templates, History, Search, Timer, Duck & Pets)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "ide_vim_toggled", name: "Vim Toggles", math: "total" },
            { kind: "EventsNode", event: "ide_template_inserted", name: "Templates Inserted", math: "total" },
            { kind: "EventsNode", event: "ide_history_restored", name: "History Restored", math: "total" },
            { kind: "EventsNode", event: "ide_workspace_search_used", name: "Workspace Search", math: "total" },
            { kind: "EventsNode", event: "ide_timer_started", name: "Timer Started", math: "total" },
            { kind: "EventsNode", event: "ide_rubber_duck_used", name: "Rubber Duck", math: "total" },
            { kind: "EventsNode", event: "ide_pet_interacted", name: "Pet Interactions", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
      {
        name: "Contest Mode Restrictions Triggered by Kind",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_restriction_blocked", name: "Blocked Actions", math: "total" }],
          breakdown: "kind",
          display: "ActionsBar",
        }),
      },
      {
        name: "IDE Active Visitors (DAU / WAU)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$pageview", name: "DAU", math: "dau" },
            { kind: "EventsNode", event: "$pageview", name: "WAU", math: "weekly_active" },
          ],
          properties: [{ key: "app", value: ["ide"], operator: "exact", type: "event" }],
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Onboarding & Activation",
    description: "Signup to Codeforces verification funnel, verification failures, Discord linking, and first post-onboarding actions.",
    tags: ["pxl", "arena", "onboarding"],
    insights: [
      {
        name: "Onboarding Funnel (Account → CF Verify → Discord → First Action)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "account_created", name: "Account Created" },
              { kind: "EventsNode", event: "handle_verification_started", name: "CF Check Started" },
              { kind: "EventsNode", event: "handle_verification_succeeded", name: "CF Verified" },
              { kind: "EventsNode", event: "first_post_onboarding_action", name: "First Arena Action" },
            ],
            funnelsFilter: { funnelWindowInterval: 14, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "CF Verification Failures by Reason",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "handle_verification_failed", name: "Failed Checks", math: "total" }],
          breakdown: "reason",
          display: "ActionsBar",
        }),
      },
      {
        name: "First Action After Onboarding",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "first_post_onboarding_action", name: "New Members", math: "dau" }],
          breakdown: "action",
          display: "ActionsTable",
        }),
      },
      {
        name: "Discord Links by Source",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "discord_linked", name: "Discord Linked", math: "total" }],
          breakdown: "source",
          display: "ActionsPie",
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Notifications & Reminders",
    description: "Bell opens vs clicks, click-through by category/surface, Web Push opt-in, and email unsubscribes.",
    tags: ["pxl", "arena", "notifications"],
    insights: [
      {
        name: "Notification Clicks by Category",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "notification_clicked", name: "Clicks", math: "total" }],
          breakdown: "category",
          display: "ActionsBar",
        }),
      },
      {
        name: "Bell Opens vs Clicks vs Mark-All-Read",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "notification_bell_opened", name: "Bell Opened", math: "total" },
            { kind: "EventsNode", event: "notification_clicked", name: "Notification Clicked", math: "total" },
            { kind: "EventsNode", event: "notifications_marked_all_read", name: "Marked All Read", math: "total" },
          ],
        }),
      },
      {
        name: "Web Push Prompt Results",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "web_push_prompt_result", name: "Prompt Responses", math: "total" }],
          breakdown: "result",
          display: "ActionsPie",
        }),
      },
      {
        name: "Email Unsubscribes by Category",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "notification_email_unsubscribed", name: "Unsubscribes", math: "total" }],
          breakdown: "category",
          display: "ActionsBar",
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Forms & Post-Submit Journeys",
    description: "Form view-to-submission funnels, section progression, and what visitors do right after submitting.",
    tags: ["pxl", "arena", "forms"],
    insights: [
      {
        name: "Form Completion Funnel (View → Submit)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "form_viewed", name: "Form Viewed" },
              { kind: "EventsNode", event: "form_submitted", name: "Form Submitted" },
            ],
            funnelsFilter: { funnelWindowInterval: 7, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Form Submissions by Form Slug",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "form_submitted", name: "Submissions", math: "total" }],
          breakdown: "form_slug",
          display: "ActionsTable",
        }),
      },
      {
        name: "Post-Submit Actions Clicked",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "form_post_submit_clicked", name: "Post-Submit Clicks", math: "total" }],
          breakdown: "cta",
          display: "ActionsBar",
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Practice & Gamification",
    description: "Gitgud roll-to-solve funnel, practice modes, Daily Gud, HIIT check-ins, Shop purchases, and To-do usage.",
    tags: ["pxl", "arena", "practice"],
    insights: [
      {
        name: "Gitgud Funnel (Rolled → Solved)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "gitgud_rolled", name: "Rolled" },
              {
                kind: "EventsNode",
                event: "gitgud_completed",
                name: "Solved",
                properties: [{ key: "outcome", value: ["solved"], operator: "exact", type: "event" }],
              },
            ],
            funnelsFilter: { funnelWindowInterval: 7, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Gitgud Rolls by Mode",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "gitgud_rolled", name: "Rolls", math: "total" }],
          breakdown: "mode",
          display: "ActionsBar",
        }),
      },
      {
        name: "Gitgud Outcomes (Solved vs Abandoned)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "gitgud_completed", name: "Quests", math: "total" }],
          breakdown: "outcome",
          display: "ActionsPie",
        }),
      },
      {
        name: "Daily Gud, HIIT, Shop & To-do Activity",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "daily_checked", name: "Daily Gud", math: "total" },
            { kind: "EventsNode", event: "hiit_checked_in", name: "HIIT Check-ins", math: "total" },
            { kind: "EventsNode", event: "shop_item_purchased", name: "Shop Purchases", math: "total" },
            { kind: "EventsNode", event: "todo_task_changed", name: "To-do Actions", math: "total" },
          ],
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Competitive & Discord",
    description: "Duel acceptance & resignation, Mini Div hosting/joining, Tournament registrations, and Discord bot commands.",
    tags: ["pxl", "arena", "competitive", "discord"],
    insights: [
      {
        name: "Duel Challenge Resolutions (Accepted / Declined / Canceled)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "duel_challenge_resolved", name: "Resolutions", math: "total" }],
          breakdown: "status",
          display: "ActionsPie",
        }),
      },
      {
        name: "Competitive Participation (Duels, Mini Divs, Tournaments)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "duel_challenged", name: "Duels Challenged", math: "total" },
            { kind: "EventsNode", event: "minidiv_joined", name: "Mini Div Joins", math: "total" },
            { kind: "EventsNode", event: "tournament_registered", name: "Tournament Regs", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
      {
        name: "Discord Bot Slash Commands by Command",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "discord_command_used", name: "Commands", math: "total" }],
          breakdown: "command",
          display: "ActionsTable",
        }),
      },
    ],
  },
  {
    name: "PXL · Arena Programs, Tours & Feedback",
    description: "Training progress, Coaching activity, PXL Tour completion funnel, Home customization, and /help feedback.",
    tags: ["pxl", "arena", "programs"],
    insights: [
      {
        name: "Training & Coaching Activity",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "training_problem_checked", name: "Training Problems", math: "total" },
            { kind: "EventsNode", event: "training_lecture_completed", name: "Lectures Done", math: "total" },
            { kind: "EventsNode", event: "coach_action", name: "Coaching Actions", math: "total" },
          ],
        }),
      },
      {
        name: "PXL Tour Completion Funnel (Started → Completed)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "tour_started", name: "Tour Started" },
              { kind: "EventsNode", event: "tour_completed", name: "Tour Completed" },
            ],
            funnelsFilter: { funnelWindowInterval: 1, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Help Feedback by Kind (Bug vs Idea)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "help_feedback_submitted", name: "Reports", math: "total" }],
          breakdown: "kind",
          display: "ActionsPie",
        }),
      },
      {
        name: "Home Layout Customization & Wrapped Shares",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "home_blocks_customized", name: "Home Customized", math: "total" },
            { kind: "EventsNode", event: "wrapped_shared", name: "Wrapped Shared", math: "total" },
          ],
          display: "ActionsBar",
        }),
      },
    ],
  },
  {
    name: "PXL · Experiments & A/B Tests",
    description: "Experiment exposures, variant traffic split, and UX friction guardrails across @pxl/experiments rollouts.",
    tags: ["pxl", "experiments", "ab-testing"],
    insights: [
      {
        name: "Nav Layout Exposures by Variant (arena_nav_layout)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$feature_flag_called", name: "Unique Exposed Users", math: "dau" },
          ],
          properties: [
            { key: "app", value: ["arena"], operator: "exact", type: "event" },
            { key: "$feature_flag", value: ["arena_nav_layout"], operator: "exact", type: "event" },
          ],
          breakdown: "$feature_flag_response",
          display: "ActionsBar",
        }),
      },
      {
        name: "Arena Pageviews by Navigation Layout Variant",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Pageviews", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "$feature/arena_nav_layout",
        }),
      },
      {
        name: "UX Friction (Dead & Rage Clicks) by Nav Variant",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$dead_click", name: "Dead Clicks", math: "total" },
            { kind: "EventsNode", event: "$rageclick", name: "Rage Clicks", math: "total" },
          ],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "$feature/arena_nav_layout",
          display: "ActionsBar",
        }),
      },
      {
        name: "Navigation Clicks by Surface (Topbar vs Rail vs Sidebar vs MRU)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "nav_clicked", name: "Nav Clicks", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "surface",
          display: "ActionsBar",
        }),
      },
      {
        name: "Navigation Abandonment & Feedback Sentiment by Layout Variant",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "nav_abandoned", name: "Menu Abandoned", math: "total" },
            {
              kind: "EventsNode",
              event: "nav_experiment_feedback",
              name: "Feedback: Helpful",
              math: "total",
              properties: [{ key: "vote", value: ["like"], operator: "exact", type: "event" }],
            },
            {
              kind: "EventsNode",
              event: "nav_experiment_feedback",
              name: "Feedback: Prefer Classic",
              math: "total",
              properties: [{ key: "vote", value: ["prefer_classic"], operator: "exact", type: "event" }],
            },
          ],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "layout_variant",
          display: "ActionsBar",
        }),
      },
      {
        name: "Usually Open Menu Tabs (Session Snapshot)",
        query: trendQuery({
          series: [
            {
              kind: "EventsNode",
              event: "nav_state_snapshot",
              name: "Practice Open",
              math: "dau",
              properties: [{ key: "open_practice", value: ["true"], operator: "exact", type: "event" }],
            },
            {
              kind: "EventsNode",
              event: "nav_state_snapshot",
              name: "Learn Open",
              math: "dau",
              properties: [{ key: "open_learn", value: ["true"], operator: "exact", type: "event" }],
            },
            {
              kind: "EventsNode",
              event: "nav_state_snapshot",
              name: "Compete Open",
              math: "dau",
              properties: [{ key: "open_compete", value: ["true"], operator: "exact", type: "event" }],
            },
            {
              kind: "EventsNode",
              event: "nav_state_snapshot",
              name: "Community Open",
              math: "dau",
              properties: [{ key: "open_community", value: ["true"], operator: "exact", type: "event" }],
            },
            {
              kind: "EventsNode",
              event: "nav_state_snapshot",
              name: "Manage Open",
              math: "dau",
              properties: [{ key: "open_manage", value: ["true"], operator: "exact", type: "event" }],
            },
          ],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          display: "ActionsBar",
        }),
      },
      {
        name: "Menu Tab Expand / Collapse Activity by Group",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "nav_group_toggled", name: "Tab Toggles", math: "total" }],
          properties: [{ key: "app", value: ["arena"], operator: "exact", type: "event" }],
          breakdown: "group",
          display: "ActionsBar",
        }),
      },
    ],
  },
  {
    name: "PXL · UI/UX, Themes & Shop Economy",
    description:
      "Light vs Dark theme adoption across Arena & IDE, theme switches, UX friction by theme & viewport, Shop conversion funnel, Contest registration funnel, and Homepage Today CTA engagement.",
    tags: ["pxl", "ui", "ux", "themes", "shop"],
    insights: [
      {
        name: "Light vs Dark Theme Split (Unique Visitors across Arena & IDE)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Visitors", math: "dau" }],
          breakdown: "resolved_theme",
          display: "ActionsPie",
        }),
      },
      {
        name: "Theme Preference Setting (Light vs Dark vs Auto)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "$pageview", name: "Visitors", math: "dau" }],
          breakdown: "theme_preference",
          display: "ActionsPie",
        }),
      },
      {
        name: "Theme Toggles Over Time (Arena & IDE)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "theme_toggled", name: "Theme Toggles", math: "total" }],
          breakdown: "resolved_theme",
        }),
      },
      {
        name: "Top Pages Where Users Toggle Theme",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "theme_toggled", name: "Theme Toggles", math: "total" }],
          breakdown: "pathname",
          display: "ActionsTable",
        }),
      },
      {
        name: "UX Friction (Dead & Rage Clicks) by Theme (Light vs Dark)",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$dead_click", name: "Dead Clicks", math: "total" },
            { kind: "EventsNode", event: "$rageclick", name: "Rage Clicks", math: "total" },
          ],
          breakdown: "resolved_theme",
          display: "ActionsBar",
        }),
      },
      {
        name: "UX Friction (Dead & Rage Clicks) by Viewport Bucket",
        query: trendQuery({
          series: [
            { kind: "EventsNode", event: "$dead_click", name: "Dead Clicks", math: "total" },
            { kind: "EventsNode", event: "$rageclick", name: "Rage Clicks", math: "total" },
          ],
          breakdown: "viewport_bucket",
          display: "ActionsBar",
        }),
      },
      {
        name: "Shop Conversion Funnel (Viewed → Previewed → Purchased → Equipped)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "shop_viewed", name: "Shop Viewed" },
              { kind: "EventsNode", event: "shop_item_previewed", name: "Item Previewed" },
              { kind: "EventsNode", event: "shop_item_purchased", name: "Item Purchased" },
              { kind: "EventsNode", event: "shop_item_equipped", name: "Item Equipped" },
            ],
            funnelsFilter: { funnelWindowInterval: 7, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Top Blocked Shop Items (Not Enough GP)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "shop_purchase_blocked", name: "Blocked Attempts", math: "total" }],
          properties: [{ key: "reason", value: ["not_enough_gp"], operator: "exact", type: "event" }],
          breakdown: "item_id",
          display: "ActionsTable",
        }),
      },
      {
        name: "Contest Banner Funnel (Viewed → Clicked → Registered → IDE → First Submit)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "contest_banner_viewed", name: "Banner Viewed" },
              { kind: "EventsNode", event: "contest_banner_clicked", name: "Banner Clicked" },
              { kind: "EventsNode", event: "contest_registered", name: "Registered" },
              { kind: "EventsNode", event: "ide_launched_from_arena", name: "IDE Launched" },
              { kind: "EventsNode", event: "contest_first_submit", name: "First Submit" },
            ],
            funnelsFilter: { funnelWindowInterval: 7, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Contest Hub Funnel (Hub Viewed → Registered → IDE Launched)",
        query: {
          kind: "InsightVizNode",
          source: {
            kind: "FunnelsQuery",
            dateRange: { date_from: "-30d" },
            series: [
              { kind: "EventsNode", event: "contest_hub_viewed", name: "Contest Hub Viewed" },
              { kind: "EventsNode", event: "contest_registered", name: "Registered" },
              { kind: "EventsNode", event: "ide_launched_from_arena", name: "IDE Launched" },
            ],
            funnelsFilter: { funnelWindowInterval: 7, funnelWindowIntervalUnit: "day" },
          },
        },
      },
      {
        name: "Homepage Today Block CTA Breakdown",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "home_cta_clicked", name: "Home CTA Clicks", math: "total" }],
          breakdown: "block",
          display: "ActionsBar",
        }),
      },
      {
        name: "Leaderboard Views by Tab",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "leaderboard_tab_switched", name: "Leaderboard Views", math: "total" }],
          breakdown: "tab",
          display: "ActionsBar",
        }),
      },
      {
        name: "Profile Views (Self vs Peer)",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "profile_viewed", name: "Profile Views", math: "total" }],
          breakdown: "is_self",
          display: "ActionsPie",
        }),
      },
    ],
  },
];

const EXPERIMENTS = [
  {
    name: "PXL · Arena Navigation Layout",
    description:
      "Compare the current top dropdown bar against ICPC-inspired sidebar, activity rail, slide-over drawer, and hybrid navigation shells.",
    feature_flag_key: "arena_nav_layout",
    variants: [
      { key: "control", name: "Top Dropdowns (Default)", rollout_percentage: 50 },
      { key: "rail", name: "ICPC Activity Rail", rollout_percentage: 50 },
      { key: "sidebar", name: "Collapsible Sidebar", rollout_percentage: 0 },
      { key: "drawer", name: "Top-Left ☰ Drawer", rollout_percentage: 0 },
      { key: "hybrid", name: "Pinned Strip + ☰ Drawer", rollout_percentage: 0 },
    ],
    metrics: [
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Navigation Clicks",
        source: { kind: "EventsNode", event: "nav_clicked", math: "total" },
      },
    ],
    metrics_secondary: [
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Arena Pageviews",
        source: { kind: "EventsNode", event: "$pageview", math: "total" },
      },
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Dead Clicks",
        source: { kind: "EventsNode", event: "$dead_click", math: "total" },
      },
    ],
  },
  {
    name: "PXL · Header Top-3 Recent Strip (MRU)",
    description:
      "Show 3 quick-return chips for the viewer's most recently visited Arena pages right in the top bar alongside sidebar/drawer navigation.",
    feature_flag_key: "arena_nav_top_mru",
    variants: [
      { key: "control", name: "Off (Default)", rollout_percentage: 50 },
      { key: "mru_3", name: "Top 3 Recent Chips", rollout_percentage: 50 },
    ],
    metrics: [
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Navigation Clicks",
        source: { kind: "EventsNode", event: "nav_clicked", math: "total" },
      },
    ],
    metrics_secondary: [
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Arena Pageviews",
        source: { kind: "EventsNode", event: "$pageview", math: "total" },
      },
      {
        kind: "ExperimentMetric",
        metric_type: "mean",
        name: "Dead Clicks",
        source: { kind: "EventsNode", event: "$dead_click", math: "total" },
      },
    ],
  },
];

async function posthogRequest(method, path, body) {
  const res = await fetch(`${HOST}/api/projects/${PROJECT_ID}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`PostHog API ${res.status} on ${method} ${path}: ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return JSON.parse(text);
}

async function provisionExperiments() {
  const existingExpList = await posthogRequest("GET", "/experiments/?limit=100");
  const existingByFlag = new Map(
    (existingExpList.results ?? [])
      .filter((e) => !e.deleted && !e.archived && typeof e.feature_flag_key === "string")
      .map((e) => [e.feature_flag_key, e]),
  );

  const experimentSummary = [];
  for (const spec of EXPERIMENTS) {
    let exp = existingByFlag.get(spec.feature_flag_key);
    let reused = Boolean(exp);

    if (!exp) {
      const basePayload = {
        name: spec.name,
        description: spec.description,
        feature_flag_key: spec.feature_flag_key,
        type: "product",
        parameters: {
          rollout_percentage: 100,
          feature_flag_variants: spec.variants,
        },
      };
      try {
        exp = await posthogRequest("POST", "/experiments/", {
          ...basePayload,
          allow_unknown_events: true,
          metrics: spec.metrics,
          metrics_secondary: spec.metrics_secondary,
        });
      } catch (err) {
        if (err && err.status === 400) {
          exp = await posthogRequest("POST", "/experiments/", basePayload);
        } else {
          throw err;
        }
      }
    }

    const url = `${HOST}/project/${PROJECT_ID}/experiments/${exp.id}`;
    experimentSummary.push({ key: spec.feature_flag_key, name: spec.name, url });
    console.log(
      `✓ ${reused ? "Reused" : "Created"} experiment "${spec.name}" (flag: ${spec.feature_flag_key}) -> ${url}`,
    );
  }
  return experimentSummary;
}

async function main() {
  if (DRY_RUN) {
    console.log(`[dry-run] Would provision ${DASHBOARDS.length} dashboards and ${EXPERIMENTS.length} experiments on ${HOST}:`);
    for (const d of DASHBOARDS) {
      console.log(`- [Dashboard] ${d.name} (${d.insights.length} insights)`);
      for (const ins of d.insights) console.log(`    • ${ins.name}`);
    }
    for (const e of EXPERIMENTS) {
      const split = e.variants.map((v) => `${v.key}:${v.rollout_percentage}%`).join(", ");
      console.log(`- [Experiment] ${e.name} (flag: ${e.feature_flag_key}; variants: ${split})`);
    }
    return;
  }

  if (!API_KEY || !PROJECT_ID) {
    console.error("Set POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID (or pass --dry-run to preview).");
    process.exit(1);
  }
  if (!/^\d+$/.test(PROJECT_ID)) {
    console.error(`Invalid POSTHOG_PROJECT_ID "${PROJECT_ID}" — expected a numeric project ID.`);
    process.exit(1);
  }

  const existingList = await posthogRequest("GET", "/dashboards/?limit=100");
  const existingByName = new Map(
    (existingList.results ?? []).filter((d) => !d.deleted).map((d) => [d.name, d]),
  );

  const summary = [];
  for (const spec of DASHBOARDS) {
    let dash = existingByName.get(spec.name);
    let reused = false;
    const existingInsightNames = new Set();

    if (dash) {
      reused = true;
      const full = await posthogRequest("GET", `/dashboards/${dash.id}/`);
      for (const tile of full.tiles ?? []) {
        if (tile.insight?.name) existingInsightNames.add(tile.insight.name);
      }
    } else {
      dash = await posthogRequest("POST", "/dashboards/", {
        name: spec.name,
        description: spec.description,
        tags: spec.tags,
      });
    }

    let createdInsights = 0;
    for (const ins of spec.insights) {
      if (existingInsightNames.has(ins.name)) continue;
      await posthogRequest("POST", "/insights/", {
        name: ins.name,
        dashboards: [dash.id],
        query: ins.query,
      });
      createdInsights++;
    }

    const url = `${HOST}/project/${PROJECT_ID}/dashboard/${dash.id}`;
    summary.push({ name: spec.name, url });
    console.log(
      `✓ ${reused ? "Updated" : "Created"} "${spec.name}" (+${createdInsights} new insights) -> ${url}`,
    );
  }

  console.log("\nPaste these Dashboard URLs into Arena /admin?section=overview&tab=links:");
  for (const c of summary) {
    console.log(`  ${c.name}: ${c.url}`);
  }

  try {
    const experimentSummary = await provisionExperiments();
    console.log(
      "\nPostHog Experiment URLs (also auto-linked via Sync to PostHog in Arena /admin?section=policy&tab=experiments):",
    );
    for (const e of experimentSummary) {
      console.log(`  ${e.key}: ${e.url}`);
    }
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) {
      console.warn(
        "\n! Skipped PostHog Experiments provisioning (API key lacks experiment:write / feature_flag:write scopes).",
      );
      return;
    }
    throw err;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
