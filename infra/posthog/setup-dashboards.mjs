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

const HOST = (process.env.POSTHOG_HOST || "https://eu.posthog.com").replace(/\/+$/, "");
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
    description: "Anonymous compiler runs by language, expected-output checks, share links, and live rooms.",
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
        name: "Runs With vs Without Expected Output Check",
        query: trendQuery({
          series: [{ kind: "EventsNode", event: "ide_run", name: "Code Runs", math: "total" }],
          breakdown: "has_expected",
          display: "ActionsPie",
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
];

async function posthogRequest(method, path, body) {
  const res = await fetch(`${HOST}/api/projects/${PROJECT_ID}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PostHog API ${res.status} on ${method} ${path}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

async function main() {
  if (DRY_RUN) {
    console.log(`[dry-run] Would provision ${DASHBOARDS.length} dashboards on ${HOST}:`);
    for (const d of DASHBOARDS) {
      console.log(`- ${d.name} (${d.insights.length} insights)`);
      for (const ins of d.insights) console.log(`    • ${ins.name}`);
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

  console.log("\nPaste these URLs into Arena /admin?section=overview&tab=links:");
  for (const c of summary) {
    console.log(`  ${c.name}: ${c.url}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
