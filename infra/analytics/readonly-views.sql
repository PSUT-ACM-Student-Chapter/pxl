-- =============================================================================
-- PXL Analytics: Blast-Radius Isolated Read-Only Postgres Views & Role Setup
--
-- Security & Privacy Invariants:
-- 1. `pxl_analytics_ro` receives USAGE + SELECT ONLY on the `analytics` schema.
--    It has ZERO permissions on `public.*` tables (no emails, student IDs,
--    OAuth/session tokens, CF API keys, passwords, or individual student reviews).
-- 2. Reviews views expose ONLY coarse daily and per-lecture aggregate counts
--    (and averages only when review_count >= 3). Individual reviews, comments,
--    and exact timestamps are NEVER exposed.
-- 3. Default transaction mode for `pxl_analytics_ro` is READ ONLY with a hard
--    5-second `statement_timeout`.
--
-- Usage on `pxl-postgres`:
--   1. Create the dedicated read-only login role once (replace password!):
--        CREATE ROLE pxl_analytics_ro LOGIN PASSWORD '<STRONG_RANDOM_PASSWORD>';
--        ALTER ROLE pxl_analytics_ro SET default_transaction_read_only = on;
--        ALTER ROLE pxl_analytics_ro SET statement_timeout = '5000';
--        ALTER ROLE pxl_analytics_ro SET search_path = analytics;
--   2. Run Section A against `arena_prod`
--   3. Run Section B against `reviews_prod`
--   4. Run Section C against `ide_prod`
-- =============================================================================

-- -----------------------------------------------------------------------------
-- SECTION A: Run against `arena_prod`
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS analytics;

-- Non-PII member cohort summary (excludes hidden/banned/ephemeral test accounts;
-- suppresses avg_cf_rating when fewer than 3 rated members exist in a cohort cell).
CREATE OR REPLACE VIEW analytics.members_summary AS
SELECT
  date_trunc('day', created_at)::date AS day,
  kind,
  batch,
  (cf_verified_at IS NOT NULL) AS is_verified,
  (discord_linked_at IS NOT NULL) AS has_discord,
  CASE
    WHEN cf_rating IS NULL OR cf_rating <= 0 THEN 'unrated'
    WHEN cf_rating < 1200 THEN 'newbie'
    WHEN cf_rating < 1400 THEN 'pupil'
    WHEN cf_rating < 1600 THEN 'specialist'
    WHEN cf_rating < 1900 THEN 'expert'
    ELSE 'cm+'
  END AS cf_rating_tier,
  COUNT(*)::int AS member_count,
  CASE
    WHEN COUNT(*) FILTER (WHERE cf_rating > 0) >= 3
      THEN ROUND(AVG(cf_rating) FILTER (WHERE cf_rating > 0))::int
    ELSE NULL
  END AS avg_cf_rating
FROM public.users
WHERE NOT hidden AND NOT banned AND test_expires_at IS NULL
GROUP BY 1, 2, 3, 4, 5, 6;

-- Daily accepted problem solves aggregated by date and rating bucket (no user PII).
CREATE OR REPLACE VIEW analytics.solves_daily AS
SELECT
  date_trunc('day', solved_at)::date AS day,
  CASE
    WHEN problem_rating IS NULL THEN 'unrated'
    WHEN problem_rating < 1200 THEN '<1200'
    WHEN problem_rating < 1600 THEN '1200-1599'
    WHEN problem_rating < 2000 THEN '1600-1999'
    ELSE '2000+'
  END AS rating_band,
  COUNT(*)::int AS solve_count,
  COUNT(DISTINCT user_id)::int AS unique_solvers,
  COALESCE(SUM(points), 0)::int AS total_gp
FROM public.solves
WHERE NOT private
GROUP BY 1, 2;

-- Daily 1v1 duel activity by status (buckets by starts_at when started, else created_at).
CREATE OR REPLACE VIEW analytics.duels_daily AS
SELECT
  date_trunc('day', COALESCE(starts_at, created_at))::date AS day,
  status::text AS status,
  rated,
  COUNT(*)::int AS duel_count
FROM public.duels
GROUP BY 1, 2, 3;

-- Daily chapter form submissions (aggregate counts & party headcount only — zero respondent PII/answers).
CREATE OR REPLACE VIEW analytics.forms_daily AS
SELECT
  date_trunc('day', r.submitted_at)::date AS day,
  f.slug AS form_slug,
  f.title AS form_title,
  COUNT(*)::int AS submission_count,
  COALESCE(SUM(r.party_size), 0)::int AS total_participants
FROM public.form_responses r
JOIN public.forms f ON f.id = r.form_id
WHERE f.deleted_at IS NULL
GROUP BY 1, 2, 3;

-- Aggregated open menu-tab preferences across active members (zero user identifiers).
CREATE OR REPLACE VIEW analytics.nav_tabs_summary AS
SELECT
  tab_key,
  COUNT(*)::int AS open_users_count
FROM public.users u,
LATERAL jsonb_array_elements_text(u.nav_prefs->'openGroups') AS tab_key
WHERE NOT u.hidden
  AND NOT u.banned
  AND u.test_expires_at IS NULL
  AND jsonb_typeof(u.nav_prefs->'openGroups') = 'array'
GROUP BY 1;

-- Contests schedule overview (public Codeforces contests).
CREATE OR REPLACE VIEW analytics.contests_daily AS
SELECT
  date_trunc('day', starts_at)::date AS day,
  COUNT(*)::int AS contest_count
FROM public.contests
GROUP BY 1;

REVOKE ALL ON SCHEMA public FROM pxl_analytics_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM pxl_analytics_ro;
GRANT USAGE ON SCHEMA analytics TO pxl_analytics_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO pxl_analytics_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO pxl_analytics_ro;

-- -----------------------------------------------------------------------------
-- SECTION B: Run against `reviews_prod`
-- STRICT ANONYMITY: Coarse aggregate counts ONLY. Averages suppressed when < 3 reviews.
-- Excludes soft-deleted lectures, soft-deleted reviews, and soft-deleted/ephemeral test trainers.
-- Zero student review rows, zero comments, zero hashes, zero exact timestamps.
-- -----------------------------------------------------------------------------
-- CREATE SCHEMA IF NOT EXISTS analytics;
--
-- CREATE OR REPLACE VIEW analytics.reviews_lectures_aggregate AS
-- SELECT
--   date_trunc('day', l.held_on)::date AS held_day,
--   s.slug AS semester_slug,
--   l.level::text AS level,
--   COUNT(DISTINCT l.id)::int AS lecture_count,
--   COALESCE(SUM(l.review_count), 0)::int AS total_reviews,
--   COALESCE(SUM(l.attendance), 0)::int AS total_attendance
-- FROM public.lectures l
-- JOIN public.semesters s ON s.id = l.semester_id
-- JOIN public.trainers t ON t.id = l.trainer_id
-- WHERE l.deleted_at IS NULL
--   AND t.deleted_at IS NULL
--   AND t.test_expires_at IS NULL
-- GROUP BY 1, 2, 3;
--
-- CREATE OR REPLACE VIEW analytics.reviews_ratings_aggregate AS
-- SELECT
--   s.slug AS semester_slug,
--   l.level::text AS level,
--   COUNT(r.id)::int AS review_count,
--   CASE WHEN COUNT(r.id) >= 3 THEN ROUND(AVG(r.overall)::numeric, 2) ELSE NULL END AS avg_overall,
--   CASE WHEN COUNT(r.id) >= 3 THEN ROUND(AVG(r.clarity)::numeric, 2) ELSE NULL END AS avg_clarity,
--   CASE WHEN COUNT(r.id) >= 3 THEN ROUND(AVG(r.pace)::numeric, 2) ELSE NULL END AS avg_pace,
--   CASE WHEN COUNT(r.id) >= 3 THEN ROUND(AVG(r.interactivity)::numeric, 2) ELSE NULL END AS avg_interactivity
-- FROM public.reviews r
-- JOIN public.lectures l ON l.id = r.lecture_id
-- JOIN public.semesters s ON s.id = l.semester_id
-- JOIN public.trainers t ON t.id = l.trainer_id
-- WHERE r.deleted_at IS NULL
--   AND l.deleted_at IS NULL
--   AND t.deleted_at IS NULL
--   AND t.test_expires_at IS NULL
-- GROUP BY 1, 2;
--
-- REVOKE ALL ON SCHEMA public FROM pxl_analytics_ro;
-- REVOKE ALL ON ALL TABLES IN SCHEMA public FROM pxl_analytics_ro;
-- GRANT USAGE ON SCHEMA analytics TO pxl_analytics_ro;
-- GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO pxl_analytics_ro;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO pxl_analytics_ro;

-- -----------------------------------------------------------------------------
-- SECTION C: Run against `ide_prod`
-- Coarse daily collaborative room creation counts (zero room tokens, code, or member payloads).
-- -----------------------------------------------------------------------------
-- CREATE SCHEMA IF NOT EXISTS analytics;
--
-- CREATE OR REPLACE VIEW analytics.ide_rooms_daily AS
-- SELECT
--   date_trunc('day', created_at)::date AS day,
--   join_mode,
--   default_role,
--   COUNT(*)::int AS rooms_created
-- FROM public.ide_rooms
-- GROUP BY 1, 2, 3;
--
-- REVOKE ALL ON SCHEMA public FROM pxl_analytics_ro;
-- REVOKE ALL ON ALL TABLES IN SCHEMA public FROM pxl_analytics_ro;
-- GRANT USAGE ON SCHEMA analytics TO pxl_analytics_ro;
-- GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO pxl_analytics_ro;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO pxl_analytics_ro;
