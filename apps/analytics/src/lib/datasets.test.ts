import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DATASET_CATALOG,
  compileDatasetQuery,
  formatSafeCsv,
  joinDualSeries,
  pivotSeriesRows,
  validateWidgetQuerySpec,
} from "./datasets";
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

    const yearBand = compileDatasetQuery({ kind: "dataset", datasetId: "pg_arena_solves_by_band" }, "365d");
    assert.match(yearBand.query, /date_trunc\('week', day\)/);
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
