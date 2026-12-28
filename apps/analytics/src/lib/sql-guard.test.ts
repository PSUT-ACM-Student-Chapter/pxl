import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLOWED_ANALYTICS_VIEWS,
  validateHogQLQueryText,
  validateReadOnlyAnalyticsSql,
} from "./sql-guard";

describe("validateReadOnlyAnalyticsSql", () => {
  it("accepts simple SELECT and WITH CTE queries on allowlisted views for the matching engine", () => {
    const simple = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      "SELECT day, SUM(solve_count) AS solves FROM analytics.solves_daily GROUP BY day ORDER BY day DESC;",
    );
    assert.equal(simple.ok, true);
    if (simple.ok) {
      assert.deepEqual(simple.referencedViews, ["analytics.solves_daily"]);
      assert.equal(simple.normalizedSql.endsWith(";"), false);
    }

    const cte = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      `WITH recent AS (
        SELECT day, solve_count FROM analytics.solves_daily WHERE day >= CURRENT_DATE - INTERVAL '30 days'
      )
      SELECT r.day, r.solve_count, d.duel_count
      FROM recent r
      LEFT JOIN analytics.duels_daily d ON d.day = r.day`,
    );
    assert.equal(cte.ok, true);
    if (cte.ok) {
      assert.deepEqual(cte.referencedViews.sort(), ["analytics.duels_daily", "analytics.solves_daily"]);
    }
  });

  it("allows string literals containing SQL words without false positives", () => {
    const res = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      "SELECT form_title FROM analytics.forms_daily WHERE form_title != 'delete drop public.users'",
    );
    assert.equal(res.ok, true);
  });

  it("rejects queries referencing views belonging to a different engine", () => {
    const wrongEngine = validateReadOnlyAnalyticsSql(
      "postgres_reviews",
      "SELECT * FROM analytics.solves_daily",
    );
    assert.equal(wrongEngine.ok, false);
  });

  it("rejects unallowlisted tables, public/system schemas, bypass techniques, and multi-statement queries", () => {
    const cases = [
      "SELECT * FROM public.users",
      'SELECT * FROM "public"."users"',
      'SELECT * FROM "pg_catalog"."pg_roles"',
      "SELECT * FROM analytics.solves_daily, pg_stat_activity",
      "SELECT * FROM analytics.solves_daily s, public.users u",
      "SELECT * FROM (SELECT * FROM analytics.solves_daily) a, pg_class c",
      "SELECT * FROM analytics.solves_daily a JOIN analytics.duels_daily d ON a.day = d.day, pg_class c",
      "SELECT * FROM pg_get_viewdef('analytics.solves_daily')",
      "SELECT * FROM analytics.solves_daily JOIN pg_tablespace_databases(1663) ON true",
      "SELECT * FROM users",
      "SELECT * FROM pg_catalog.pg_roles",
      "SELECT * FROM information_schema.tables",
      "SELECT * FROM analytics.nonexistent_view",
      "SELECT * FROM analytics.solves_daily; DROP TABLE users",
      "DELETE FROM analytics.solves_daily",
      "UPDATE analytics.solves_daily SET solve_count = 0",
      "INSERT INTO analytics.solves_daily VALUES (1)",
      "CREATE TABLE analytics.evil (x int)",
      "SET statement_timeout = '0'",
      "SELECT set_config('statement_timeout', '0', true) FROM analytics.solves_daily",
      "SELECT pg_sleep(5) FROM analytics.solves_daily",
      "SELECT query_to_xml('SELECT 1', true, false, '') FROM analytics.solves_daily",
      "SELECT pg_read_file('/etc/passwd') FROM analytics.solves_daily",
      "SELECT $$dollar quoted$$ FROM analytics.solves_daily",
      "SELECT E'escaped\\'quote' FROM analytics.solves_daily",
      "SELECT 1", // no allowlisted view referenced
      "/* unclosed comment SELECT * FROM analytics.solves_daily",
      "/* outer /* inner */ still unclosed SELECT * FROM analytics.solves_daily",
    ];

    for (const sql of cases) {
      const res = validateReadOnlyAnalyticsSql("postgres_arena", sql);
      assert.equal(res.ok, false, `Expected rejection for: ${sql}`);
    }
  });

  it("allows standard EXTRACT/TRIM/SUBSTRING FROM scalar expressions, nested comments, and safe generate_series", () => {
    const extractRes = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      "SELECT EXTRACT(MONTH FROM day) AS m, TRIM(BOTH ' ' FROM form_title), SUBSTRING(form_title FROM 1 FOR 3) FROM analytics.forms_daily",
    );
    assert.equal(extractRes.ok, true);

    const seriesRes = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      "SELECT gs::date AS d, COALESCE(SUM(s.solve_count), 0) FROM generate_series(CURRENT_DATE - 7, CURRENT_DATE, INTERVAL '1 day') gs LEFT JOIN analytics.solves_daily s ON s.day = gs::date GROUP BY 1",
    );
    assert.equal(seriesRes.ok, true);

    const nestedComment = validateReadOnlyAnalyticsSql(
      "postgres_arena",
      "/* outer /* inner */ done */ SELECT day FROM analytics.solves_daily",
    );
    assert.equal(nestedComment.ok, true);
  });

  it("exposes zero-PII reviews aggregates on postgres_reviews and ide rooms on postgres_ide", () => {
    const reviewsRes = validateReadOnlyAnalyticsSql(
      "postgres_reviews",
      "SELECT semester_slug, level, avg_overall FROM analytics.reviews_ratings_aggregate",
    );
    assert.equal(reviewsRes.ok, true);

    const ideRes = validateReadOnlyAnalyticsSql(
      "postgres_ide",
      "SELECT day, rooms_created FROM analytics.ide_rooms_daily ORDER BY day DESC",
    );
    assert.equal(ideRes.ok, true);
    assert.ok(ALLOWED_ANALYTICS_VIEWS.length >= 9);
  });
});

describe("validateHogQLQueryText", () => {
  it("accepts SELECT and WITH HogQL queries including PostHog $ properties and strips trailing semicolon", () => {
    const res = validateHogQLQueryText(
      "SELECT properties.$feature_flag, count() FROM events WHERE timestamp > now() - INTERVAL 7 DAY GROUP BY 1;",
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.normalizedQuery.endsWith(";"), false);
    }
  });

  it("rejects empty, non-SELECT, or multi-statement HogQL queries", () => {
    assert.equal(validateHogQLQueryText("   ").ok, false);
    assert.equal(validateHogQLQueryText("DROP TABLE events").ok, false);
    assert.equal(validateHogQLQueryText("SELECT 1; SELECT 2").ok, false);
    assert.equal(validateHogQLQueryText("SELECT 1 /* ; */ ; SELECT 2").ok, false);
  });
});
