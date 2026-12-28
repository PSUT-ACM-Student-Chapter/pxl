// Pure, strict SQL safety validator and allowlisted view catalog for PXL Analytics read-only queries.
// Defense-in-depth layered ON TOP of Postgres `pxl_analytics_ro` role permissions (`USAGE + SELECT` on `analytics` only)
// and `BEGIN TRANSACTION READ ONLY; SET LOCAL statement_timeout = '5000';`.

export type PostgresSourceEngine = "postgres_arena" | "postgres_reviews" | "postgres_ide";
export type AnalyticsQueryEngine = "hogql" | PostgresSourceEngine;

export type AnalyticsViewMeta = {
  readonly engine: PostgresSourceEngine;
  readonly view: string;
  readonly label: string;
  readonly description: string;
  readonly columns: readonly string[];
};

export const ALLOWED_ANALYTICS_VIEWS: readonly AnalyticsViewMeta[] = [
  // Arena (arena_prod) — zero PII, zero hidden/banned/test accounts
  {
    engine: "postgres_arena",
    view: "analytics.members_summary",
    label: "Members Cohort Summary",
    description: "Daily member counts & average CF ratings grouped by kind, batch, verified status, Discord link, and rating tier.",
    columns: ["day", "kind", "batch", "is_verified", "has_discord", "cf_rating_tier", "member_count", "avg_cf_rating"],
  },
  {
    engine: "postgres_arena",
    view: "analytics.solves_daily",
    label: "Daily Problem Solves",
    description: "Daily accepted Codeforces solves, unique solvers, and total GP grouped by problem rating band.",
    columns: ["day", "rating_band", "solve_count", "unique_solvers", "total_gp"],
  },
  {
    engine: "postgres_arena",
    view: "analytics.duels_daily",
    label: "Daily 1v1 Duels",
    description: "Daily duel counts grouped by resolution status and rated flag.",
    columns: ["day", "status", "rated", "duel_count"],
  },
  {
    engine: "postgres_arena",
    view: "analytics.forms_daily",
    label: "Daily Form Submissions",
    description: "Daily chapter form submission counts and total participant headcount (zero respondent PII).",
    columns: ["day", "form_slug", "form_title", "submission_count", "total_participants"],
  },
  {
    engine: "postgres_arena",
    view: "analytics.nav_tabs_summary",
    label: "Open Menu Tabs (Nav Prefs)",
    description: "Aggregated counts of which navigation menu groups active members keep open across sessions.",
    columns: ["tab_key", "open_users_count"],
  },
  {
    engine: "postgres_arena",
    view: "analytics.contests_daily",
    label: "Contests Calendar",
    description: "Daily Codeforces contest counts tracked by Arena.",
    columns: ["day", "contest_count"],
  },
  // Reviews (reviews_prod) — strictly coarse aggregates only (averages suppressed below 3 reviews)
  {
    engine: "postgres_reviews",
    view: "analytics.reviews_lectures_aggregate",
    label: "Reviews Lecture Totals",
    description: "Coarse daily lecture counts, review totals, and attendance totals per semester & level (zero individual reviews).",
    columns: ["held_day", "semester_slug", "level", "lecture_count", "total_reviews", "total_attendance"],
  },
  {
    engine: "postgres_reviews",
    view: "analytics.reviews_ratings_aggregate",
    label: "Reviews Semester Ratings",
    description: "Coarse semester & level average scores (suppressed when count < 3; zero comments or student identifiers).",
    columns: ["semester_slug", "level", "review_count", "avg_overall", "avg_clarity", "avg_pace", "avg_interactivity"],
  },
  // IDE (ide_prod) — coarse room counts only
  {
    engine: "postgres_ide",
    view: "analytics.ide_rooms_daily",
    label: "IDE Collab Rooms Daily",
    description: "Daily collaborative coding room counts by join mode and default role (zero room tokens or code).",
    columns: ["day", "join_mode", "default_role", "rooms_created"],
  },
] as const;

const ALLOWED_VIEWS_BY_ENGINE: Record<PostgresSourceEngine, ReadonlySet<string>> = {
  postgres_arena: new Set(ALLOWED_ANALYTICS_VIEWS.filter((v) => v.engine === "postgres_arena").map((v) => v.view)),
  postgres_reviews: new Set(ALLOWED_ANALYTICS_VIEWS.filter((v) => v.engine === "postgres_reviews").map((v) => v.view)),
  postgres_ide: new Set(ALLOWED_ANALYTICS_VIEWS.filter((v) => v.engine === "postgres_ide").map((v) => v.view)),
};

const MAX_SQL_LENGTH = 8_000;

const FORBIDDEN_KEYWORDS_RE =
  /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|call|do|execute|prepare|deallocate|set|reset|vacuum|analyze|lock|listen|notify|load|checkpoint|cluster|reindex|security|into\s+temp|into\s+outfile|set_config|current_setting|pg_sleep|pg_read_file|pg_read_binary_file|pg_stat_file|pg_ls_dir|pg_stat_[a-z0-9_]*|pg_roles|pg_user|pg_shadow|query_to_xml|table_to_xml|database_to_xml|schema_to_xml|cursor_to_xml|dblink|lo_import|lo_export)\b/i;

const FORBIDDEN_SCHEMAS_RE = /\b(public|pg_catalog|information_schema|pg_toast)\s*\./i;

/** Strip SQL comments and single-quoted string literals so keyword/schema checks inspect executable SQL only. */
function stripSqlCommentsAndLiterals(
  raw: string,
  opts: { rejectDoubleQuotes?: boolean; rejectDollarQuotes?: boolean } = {},
): { ok: true; stripped: string } | { ok: false; error: string } {
  let out = "";
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const ch = raw[i];
    const next = i + 1 < n ? raw[i + 1] : "";

    // Reject double-quoted identifiers in Postgres read-only SQL (prevents `"public"."users"` / `"pg_catalog"` smuggling).
    if (opts.rejectDoubleQuotes && ch === '"') {
      return { ok: false, error: "Double-quoted identifiers are not allowed; use unquoted analytics.* view names." };
    }

    // Reject PostgreSQL E'...' escape strings (backslash escapes could desync quote matching).
    if ((ch === "E" || ch === "e") && next === "'") {
      const prev = i > 0 ? raw[i - 1] : " ";
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        return { ok: false, error: "PostgreSQL E'...' escape string literals are not allowed; use standard '...' literals." };
      }
    }

    // Dollar-quoted strings (`$$...$$` or `$tag$...$tag$`) are disallowed in read-only Postgres SQL.
    if (opts.rejectDollarQuotes && ch === "$") {
      if (next === "$" || /[A-Za-z_]/.test(next)) {
        return { ok: false, error: "Dollar-quoted SQL strings are not allowed in the Query Lab." };
      }
    }

    // Line comment `-- ... \n`
    if (ch === "-" && next === "-") {
      i += 2;
      while (i < n && raw[i] !== "\n") i++;
      out += " ";
      continue;
    }

    // Block comment `/* ... */` (supports PostgreSQL nested block comment depth tracking)
    if (ch === "/" && next === "*") {
      i += 2;
      let depth = 1;
      while (i + 1 < n && depth > 0) {
        if (raw[i] === "/" && raw[i + 1] === "*") {
          depth++;
          i += 2;
          continue;
        }
        if (raw[i] === "*" && raw[i + 1] === "/") {
          depth--;
          i += 2;
          continue;
        }
        i++;
      }
      if (depth !== 0) return { ok: false, error: "Unterminated SQL block comment." };
      out += " ";
      continue;
    }

    // Single-quoted string literal `'...'` (with `''` escapes)
    if (ch === "'") {
      i++;
      let closed = false;
      while (i < n) {
        if (raw[i] === "'") {
          if (i + 1 < n && raw[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return { ok: false, error: "Unterminated SQL string literal." };
      out += " '' ";
      continue;
    }

    out += ch;
    i++;
  }
  return { ok: true, stripped: out };
}

/** Extract CTE names declared via `WITH cte_name AS (...)`. */
function extractCteNames(strippedSql: string): Set<string> {
  const ctes = new Set<string>();
  const re = /(?:\bwith(?:\s+recursive)?|,)\s*([a-z_][a-z0-9_]*)\s*(?:\([^)]*\)\s*)?as\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(strippedSql)) !== null) {
    ctes.add(match[1].toLowerCase());
  }
  return ctes;
}

const ALLOWED_SET_RETURNING_FUNCTIONS = new Set([
  "generate_series",
  "unnest",
  "jsonb_array_elements",
  "jsonb_array_elements_text",
]);

/**
 * Neutralize standard SQL scalar functions that use the `FROM` keyword inside parentheses
 * (`EXTRACT(MONTH FROM day)`, `TRIM(BOTH '' FROM col)`, `SUBSTRING(col FROM 1 FOR 3)`)
 * so relation scanning only inspects actual `FROM` / `JOIN` clauses.
 */
function neutralizeScalarFromKeywords(strippedSql: string): string {
  return strippedSql
    .replace(/\bextract\s*\([^()]*\bfrom\b[^()]*\)/gi, " extract() ")
    .replace(/\btrim\s*\([^()]*\bfrom\b[^()]*\)/gi, " trim() ")
    .replace(/\bsubstring\s*\([^()]*\bfrom\b[^()]*\)/gi, " substring() ");
}

/**
 * Detect any legacy comma-join inside a `FROM` clause at the same parenthesis depth
 * (catches `FROM a, b`, `FROM (SELECT ...) a, b`, and `FROM a JOIN b ON true, c`).
 */
function hasCommaJoinInFromClause(sqlForScan: string): boolean {
  const fromRe = /\bfrom\b/gi;
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(sqlForScan)) !== null) {
    let i = m.index + m[0].length;
    let depth = 0;
    while (i < sqlForScan.length) {
      const ch = sqlForScan[i];
      if (ch === "(") {
        depth++;
        i++;
        continue;
      }
      if (ch === ")") {
        if (depth === 0) break;
        depth--;
        i++;
        continue;
      }
      if (depth === 0) {
        if (ch === ",") return true;
        const rest = sqlForScan.slice(i);
        if (/^(?:where|group|having|order|limit|offset|fetch|union|intersect|except|window|for)\b/i.test(rest)) {
          break;
        }
      }
      i++;
    }
  }
  return false;
}

export type SqlValidationResult =
  | { ok: true; normalizedSql: string; referencedViews: string[] }
  | { ok: false; error: string };

/**
 * Strictly validate a read-only Postgres query before executing it against a source database.
 * Requires a single `SELECT` / `WITH` statement referencing ONLY allowlisted `analytics.<view>` views.
 */
export function validateReadOnlyAnalyticsSql(
  engine: PostgresSourceEngine,
  rawSql: string,
): SqlValidationResult {
  const trimmed = rawSql.trim();
  if (!trimmed) {
    return { ok: false, error: "SQL query cannot be empty." };
  }
  if (trimmed.length > MAX_SQL_LENGTH) {
    return { ok: false, error: `SQL query exceeds maximum length (${MAX_SQL_LENGTH} characters).` };
  }

  // Allow at most one optional trailing semicolon.
  const withoutTrailingSemi = trimmed.replace(/;\s*$/, "").trim();
  const strippedRes = stripSqlCommentsAndLiterals(withoutTrailingSemi, {
    rejectDoubleQuotes: true,
    rejectDollarQuotes: true,
  });
  if (!strippedRes.ok) return strippedRes;
  const stripped = strippedRes.stripped.trim();

  if (!stripped) {
    return { ok: false, error: "SQL query cannot be empty." };
  }
  if (stripped.includes(";")) {
    return { ok: false, error: "Only a single SELECT statement is allowed (no semicolon-chained statements)." };
  }
  if (!/^(select|with)\b/i.test(stripped)) {
    return { ok: false, error: "Only read-only SELECT / WITH queries are allowed." };
  }
  if (FORBIDDEN_KEYWORDS_RE.test(stripped)) {
    return { ok: false, error: "Query contains a forbidden write/DDL/admin SQL keyword or function." };
  }
  if (FORBIDDEN_SCHEMAS_RE.test(stripped)) {
    return { ok: false, error: "Direct access to public or system schemas is forbidden; query analytics.* views only." };
  }

  const scanSql = neutralizeScalarFromKeywords(stripped);

  if (hasCommaJoinInFromClause(scanSql)) {
    return { ok: false, error: "Use explicit JOIN syntax instead of comma-separated FROM tables." };
  }

  const ctes = extractCteNames(stripped);
  const allowedViews = ALLOWED_VIEWS_BY_ENGINE[engine];

  // Inspect every FROM / JOIN target identifier or set-returning function call (skipping subqueries `FROM (`).
  const relationRe = /\b(?:from|join)\s+(?:(?:only|lateral)\s+)*(?!\()([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)(\s*\()?/gi;
  let match: RegExpExecArray | null;
  const referenced = new Set<string>();
  while ((match = relationRe.exec(scanSql)) !== null) {
    const target = match[1].toLowerCase();
    const isFuncCall = Boolean(match[2]);
    if (isFuncCall) {
      if (!ALLOWED_SET_RETURNING_FUNCTIONS.has(target)) {
        return {
          ok: false,
          error: `Set-returning function "${target}()" is not allowed in read-only analytics SQL.`,
        };
      }
      continue;
    }
    if (ctes.has(target)) continue;
    if (!allowedViews.has(target)) {
      return {
        ok: false,
        error: `Table or view "${target}" is not in the allowlisted analytics.* views for ${engine}.`,
      };
    }
    referenced.add(target);
  }

  if (referenced.size === 0) {
    return {
      ok: false,
      error: `Query must reference at least one allowlisted analytics.* view for ${engine}.`,
    };
  }

  return { ok: true, normalizedSql: withoutTrailingSemi, referencedViews: [...referenced] };
}

/** Validate a HogQL query string for single-statement SELECT/WITH safety before forwarding to PostHog Query API. */
export function validateHogQLQueryText(rawQuery: string): { ok: true; normalizedQuery: string } | { ok: false; error: string } {
  const trimmed = rawQuery.trim().replace(/;\s*$/, "").trim();
  if (!trimmed) return { ok: false, error: "HogQL query cannot be empty." };
  if (trimmed.length > MAX_SQL_LENGTH) {
    return { ok: false, error: `HogQL query exceeds maximum length (${MAX_SQL_LENGTH} characters).` };
  }
  const strippedRes = stripSqlCommentsAndLiterals(trimmed);
  if (!strippedRes.ok) return strippedRes;
  const stripped = strippedRes.stripped.trim();
  if (!stripped) return { ok: false, error: "HogQL query cannot be empty." };
  if (stripped.includes(";")) {
    return { ok: false, error: "Only a single HogQL SELECT / WITH statement is allowed." };
  }
  if (!/^(select|with)\b/i.test(stripped)) {
    return { ok: false, error: "Only read-only HogQL SELECT / WITH queries are allowed." };
  }
  return { ok: true, normalizedQuery: trimmed };
}
