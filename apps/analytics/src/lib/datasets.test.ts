import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PXL_EVENT_CATALOG } from "@pxl/analytics/events";
import {
  DATASET_CATALOG,
  buildOrderedFunnelSteps,
  compileDatasetQuery,
  formatSafeCsv,
  joinDualSeries,
  pivotSeriesRows,
  validateWidgetQuerySpec,
  type DatasetId,
} from "./datasets";
import { STARTER_DASHBOARDS, getStarterDashboard } from "./starter-dashboards";
import { validateHogQLQueryText, validateReadOnlyAnalyticsSql } from "./sql-guard";

describe("compileDatasetQuery", () => {
  it("compiles every cataloged dataset into a valid HogQL or allowlisted read-only Postgres query", () => {
    for (const ds of DATASET_CATALOG) {
      const compiled = compileDatasetQuery(
        {
          kind: "dataset",
          datasetId: ds.id,
          event: "ide_run",
          experimentKey: "arena_nav_layout",
          funnelSteps: ["account_created", "handle_verification_started", "first_post_onboarding_action"],
        },
        "30d",
        { app: "arena", ratingTier: "pupil" },
      );

      if (compiled.engine === "hogql") {
        const check = validateHogQLQueryText(compiled.query);
        assert.equal(check.ok, true, `HogQL validation failed for ${ds.id}: ${!check.ok ? check.error : ""}`);
      } else {
        const check = validateReadOnlyAnalyticsSql(compiled.engine, compiled.query);
        assert.equal(check.ok, true, `Postgres SQL guard rejected ${ds.id}: ${!check.ok ? check.error : ""}`);
      }
    }
  });

  it("falls back safely when untrusted event or experiment keys are supplied", () => {
    const compiled = compileDatasetQuery(
      {
        kind: "dataset",
        datasetId: "ph_events_daily",
        event: "'; DROP TABLE events; --",
      },
      "7d",
    );
    assert.equal(compiled.hogqlValues?.event_name, "nav_clicked");
  });

  it("expands daily LIMIT to cover full 365-day ranges and enforces post-exposure & ordered funnel semantics", () => {
    const yearSolves = compileDatasetQuery({ kind: "dataset", datasetId: "pg_arena_solves_daily" }, "365d");
    assert.match(yearSolves.query, /LIMIT 367\b/);

    const exp = compileDatasetQuery(
      { kind: "dataset", datasetId: "ph_experiment_variants", experimentKey: "arena_nav_layout" },
      "30d",
    );
    assert.match(exp.query, /min\(timestamp\) AS first_exposed_at/);
    assert.match(exp.query, /g\.timestamp >= e\.first_exposed_at/);

    const funnel = compileDatasetQuery(
      {
        kind: "dataset",
        datasetId: "ph_funnel",
        funnelSteps: ["account_created", "handle_verification_started", "first_post_onboarding_action"],
      },
      "30d",
    );
    assert.match(funnel.query, /min\(if\(event = \{step_0\}, timestamp, NULL\)\)/);
    assert.match(funnel.query, /t_1 >= t_0/);
    assert.match(funnel.query, /t_2 >= t_1/);
    assert.deepEqual(funnel.funnelSteps, [
      "account_created",
      "handle_verification_started",
      "first_post_onboarding_action",
    ]);

    const yearBand = compileDatasetQuery({ kind: "dataset", datasetId: "pg_arena_solves_by_band" }, "365d");
    assert.match(yearBand.query, /date_trunc\('week', day\)/);
  });

  it("compiles all 9 new IDE, Arena ROI, Gitgud delta, and cross-app datasets with date-range, ratingTier, and LIMIT bounds", () => {
    const newDatasetIds: DatasetId[] = [
      "ph_ide_time_to_first_run",
      "ph_ide_verdicts",
      "ph_ide_engines_latency",
      "ph_ide_exit_classification",
      "ph_ide_feature_adoption",
      "ph_arena_feature_roi",
      "ph_gitgud_delta_outcomes",
      "ph_arena_to_ide_funnel",
      "ph_ide_to_arena_acquisition",
    ];

    for (const id of newDatasetIds) {
      const compiled = compileDatasetQuery(
        { kind: "dataset", datasetId: id },
        "14d",
        { app: "arena", ratingTier: "specialist" },
      );
      assert.equal(compiled.engine, "hogql");
      assert.equal(validateHogQLQueryText(compiled.query).ok, true, `${id} failed sql-guard`);
      assert.match(compiled.query, /INTERVAL 14 DAY/, `${id} missing 14d date window`);
      assert.match(compiled.query, /\bLIMIT \d+\b/, `${id} missing explicit LIMIT`);
      assert.equal(compiled.hogqlValues?.rating_tier, "specialist", `${id} missing ratingTier filter`);
    }

    // Verify exact emitted IDE property names & verdict mapping (outcome + output_matched -> compile_error/output_match)
    const ttfr = compileDatasetQuery({ kind: "dataset", datasetId: "ph_ide_time_to_first_run" }, "30d");
    assert.match(ttfr.query, /properties\.run_index_in_session/);
    assert.match(ttfr.query, /properties\.time_since_open_sec/);
    assert.match(ttfr.query, /properties\.active_sec_before_run/);
    assert.deepEqual(ttfr.yColumns, ["p50_active_sec", "p90_active_sec", "p50_wall_sec", "p90_wall_sec"]);

    const verdicts = compileDatasetQuery({ kind: "dataset", datasetId: "ph_ide_verdicts" }, "30d");
    assert.match(verdicts.query, /properties\.outcome/);
    assert.match(verdicts.query, /properties\.output_matched/);
    assert.match(verdicts.query, /'compile_error'/);
    assert.match(verdicts.query, /sum\(runs\) OVER \(\)/);

    const engines = compileDatasetQuery({ kind: "dataset", datasetId: "ph_ide_engines_latency" }, "30d");
    assert.match(engines.query, /properties\.runner_kind/);
    assert.match(engines.query, /properties\.duration_ms/);
    assert.match(engines.query, /properties\.offline/);

    const exits = compileDatasetQuery({ kind: "dataset", datasetId: "ph_ide_exit_classification" }, "30d");
    assert.match(exits.query, /groupArrayIf/);
    assert.match(exits.query, /arrayExists/);
    assert.match(exits.query, /'ce', 're', 'tle', 'error', 'rate_limited'/);

    // Verify properties.app filter is set on single-app datasets and omitted on cross-app datasets
    const singleApp = compileDatasetQuery(
      { kind: "dataset", datasetId: "ph_ide_verdicts" },
      "30d",
      { app: "ide", ratingTier: "expert" },
    );
    assert.equal(singleApp.hogqlValues?.app, "ide");
    assert.match(singleApp.query, /properties\.app/);

    for (const crossId of [
      "ph_ide_exit_classification",
      "ph_arena_feature_roi",
      "ph_arena_to_ide_funnel",
      "ph_ide_to_arena_acquisition",
    ] as const) {
      const compiled = compileDatasetQuery(
        { kind: "dataset", datasetId: crossId },
        "30d",
        { app: "arena", ratingTier: "expert" },
      );
      assert.equal(compiled.hogqlValues?.app, undefined, `${crossId} should not restrict cross-app join to one app`);
      assert.equal(compiled.hogqlValues?.rating_tier, "expert");
    }

    // Verify cross-app funnel step metadata and windowFunnel / OAuth semantics
    const arenaToIde = compileDatasetQuery({ kind: "dataset", datasetId: "ph_arena_to_ide_funnel" }, "30d");
    assert.match(arenaToIde.query, /windowFunnel\(86400\)\(\s*toDateTime\(timestamp\)/);
    assert.deepEqual(arenaToIde.funnelSteps, [
      "arena_to_ide_clicked",
      "ide_run",
      "ide_code_copied",
      "cf_problem_solved",
    ]);

    const ideToArena = compileDatasetQuery({ kind: "dataset", datasetId: "ph_ide_to_arena_acquisition" }, "30d");
    assert.match(ideToArena.query, /'account_signed_in'/);
    assert.match(ideToArena.query, /max\(if\(/);
    assert.deepEqual(ideToArena.funnelSteps, ["anonymous_ide_visitor", "arena_signed_in_or_created"]);

    const roi = compileDatasetQuery({ kind: "dataset", datasetId: "ph_arena_feature_roi" }, "30d");
    assert.match(roi.query, /CROSS JOIN active_base/);
    assert.match(roi.query, /any\(active_base\.total_active_users\)/);

    const gitgud = compileDatasetQuery({ kind: "dataset", datasetId: "ph_gitgud_delta_outcomes" }, "30d");
    assert.match(gitgud.query, /reroll_rate_pct/);
  });
});

describe("buildOrderedFunnelSteps", () => {
  it("computes monotonic conversion rates and reports 0% pctOfPrev when zero users match", () => {
    const steps = ["arena_to_ide_clicked", "ide_run", "ide_code_copied", "cf_problem_solved"];
    const empty = buildOrderedFunnelSteps(["step_0", "step_1", "step_2", "step_3"], [[0, 0, 0, 0]], steps);
    assert.equal(empty.funnel[0].pctOfFirst, 0);
    assert.equal(empty.funnel[0].pctOfPrev, 0);
    assert.deepEqual(empty.tableRows[0], ["arena_to_ide_clicked", 0, "0%", "0%"]);

    const populated = buildOrderedFunnelSteps(
      ["step_0", "step_1", "step_2", "step_3"],
      [[100, 60, 30, 15]],
      steps,
    );
    assert.equal(populated.funnel[0].pctOfFirst, 100);
    assert.equal(populated.funnel[0].pctOfPrev, 100);
    assert.equal(populated.funnel[1].pctOfFirst, 60);
    assert.equal(populated.funnel[1].pctOfPrev, 60);
    assert.equal(populated.funnel[2].pctOfPrev, 50);
    assert.equal(populated.funnel[3].pctOfFirst, 15);
    assert.equal(populated.funnel[3].pctOfPrev, 50);
  });
});

describe("STARTER_DASHBOARDS integrity", () => {
  it("validates every starter dashboard widget spec and preserves upgraded IDE & Arena widgets", () => {
    const validEvents = new Set<string>(PXL_EVENT_CATALOG.map((e) => e.event));
    for (const dash of STARTER_DASHBOARDS) {
      const seenWidgetIds = new Set<string>();
      for (const w of dash.widgets) {
        assert.equal(seenWidgetIds.has(w.id), false, `Duplicate widget id ${w.id} in ${dash.slug}`);
        seenWidgetIds.add(w.id);
        const check = validateWidgetQuerySpec(w.querySpec);
        assert.equal(check.ok, true, `Invalid widget ${dash.slug}/${w.id}: ${!check.ok ? check.error : ""}`);
        if (w.querySpec.kind === "dataset") {
          const compiled = compileDatasetQuery(w.querySpec, dash.defaultRange);
          if (compiled.engine === "hogql") {
            assert.equal(validateHogQLQueryText(compiled.query).ok, true);
          } else {
            assert.equal(validateReadOnlyAnalyticsSql(compiled.engine, compiled.query).ok, true);
          }
          if (w.querySpec.event) {
            assert.equal(validEvents.has(w.querySpec.event), true, `Unknown event ${w.querySpec.event}`);
          }
        }
      }
    }

    const ideDash = getStarterDashboard("starter-ide");
    assert.ok(ideDash);
    const ideDatasets = new Set(
      ideDash.widgets.flatMap((w) => (w.querySpec.kind === "dataset" ? [w.querySpec.datasetId] : [])),
    );
    for (const required of [
      "ph_ide_time_to_first_run",
      "ph_ide_verdicts",
      "ph_ide_engines_latency",
      "ph_ide_exit_classification",
      "ph_ide_feature_adoption",
      "ph_ide_languages",
    ] as const) {
      assert.equal(ideDatasets.has(required), true, `starter-ide missing ${required}`);
    }

    const arenaDash = getStarterDashboard("starter-arena");
    assert.ok(arenaDash);
    const arenaDatasets = new Set(
      arenaDash.widgets.flatMap((w) => (w.querySpec.kind === "dataset" ? [w.querySpec.datasetId] : [])),
    );
    for (const required of [
      "ph_arena_feature_roi",
      "ph_gitgud_delta_outcomes",
      "ph_arena_to_ide_funnel",
      "ph_ide_to_arena_acquisition",
      "ph_funnel",
    ] as const) {
      assert.equal(arenaDatasets.has(required), true, `starter-arena missing ${required}`);
    }
  });
});

describe("joinDualSeries", () => {
  it("merges PostHog and Postgres daily series on normalized ISO dates in chronological order", () => {
    const joined = joinDualSeries({
      leftColumns: ["day", "active_users"],
      leftRows: [
        ["2026-12-27T00:00:00Z", 42],
        ["2026-12-25", 18],
      ],
      leftXCol: "day",
      leftYCol: "active_users",
      leftLabel: "Active Users",
      rightColumns: ["day", "solves"],
      rightRows: [
        ["2026-12-26", 90],
        ["2026-12-27", 115],
      ],
      rightXCol: "day",
      rightYCol: "solves",
      rightLabel: "Solves",
      joinKey: "day",
    });

    assert.deepEqual(joined.columns, ["day", "Active Users", "Solves"]);
    assert.deepEqual(joined.rows, [
      ["2026-12-25", 18, 0],
      ["2026-12-26", 0, 90],
      ["2026-12-27", 42, 115],
    ]);
  });
});

describe("pivotSeriesRows", () => {
  it("pivots long rating-band solve rows into wide stacked-bar columns", () => {
    const pivoted = pivotSeriesRows(
      ["day", "rating_band", "solves"],
      [
        ["2026-12-27", "<1200", 12],
        ["2026-12-27", "1200-1599", 8],
        ["2026-12-28", "<1200", 5],
      ],
      "day",
      "rating_band",
      "solves",
    );
    assert.deepEqual(pivoted.columns, ["day", "<1200", "1200-1599"]);
    assert.deepEqual(pivoted.rows, [
      ["2026-12-27", 12, 8],
      ["2026-12-28", 5, 0],
    ]);
  });
});

describe("formatSafeCsv", () => {
  it("escapes quotes/commas and neutralizes spreadsheet formula injection including leading spaces and newlines", () => {
    const csv = formatSafeCsv(
      ["name", "formula", "note"],
      [
        ["Alice", "=SUM(A1:A5)", 'hello, "world"'],
        ["Bob", "+cmd|' /C calc'!A0", "@evil"],
        ["Carol", " =HYPERLINK(\"http://x\")", "\n=1+1"],
        ["Dave", "-10", "\tleadtab"],
      ],
    );
    const lines = csv.split("\r\n");
    assert.equal(lines[0], "name,formula,note");
    assert.equal(lines[1], `Alice,'=SUM(A1:A5),"hello, ""world"""`);
    assert.equal(lines[2], "Bob,'+cmd|' /C calc'!A0,'@evil");
    assert.equal(lines[3], `Carol,"' =HYPERLINK(""http://x"")","'\n=1+1"`);
    assert.equal(lines[4], "Dave,'-10,'\tleadtab");
  });
});

describe("validateWidgetQuerySpec", () => {
  it("accepts valid dataset, dual_join, and raw specs and rejects unknown datasets", () => {
    assert.equal(validateWidgetQuerySpec({ kind: "dataset", datasetId: "pg_arena_solves_daily" }).ok, true);
    assert.equal(validateWidgetQuerySpec({ kind: "dataset", datasetId: "ph_ide_time_to_first_run" }).ok, true);
    assert.equal(validateWidgetQuerySpec({ kind: "dataset", datasetId: "ph_hiit_ide_funnel" }).ok, true);
    assert.equal(validateWidgetQuerySpec({ kind: "dataset", datasetId: "unknown_table" }).ok, false);
    assert.equal(
      validateWidgetQuerySpec({
        kind: "dual_join",
        left: { kind: "dataset", datasetId: "ph_active_users_daily" },
        right: { kind: "dataset", datasetId: "pg_arena_solves_daily" },
        joinKey: "day",
        leftLabel: "Users",
        rightLabel: "Solves",
      }).ok,
      true,
    );
  });
});
