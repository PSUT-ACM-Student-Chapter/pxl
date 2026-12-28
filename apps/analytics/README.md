# PXL Analytics (`analytics.psutacm.com`)

Dedicated admin & committee analytics workspace for PSUT ACM PXL apps (Arena, IDE, Site, Discord, and coarse aggregate Reviews).

## Security & Isolation
- **Own Postgres database:** `analytics_prod` (`DATABASE_URL`, `DATABASE_POOL_MAX=5`).
- **Arena SSO + Policy Sync:** Uses dedicated `PXL_ANALYTICS_SSO_SECRET` (host-only `pxl_analytics_session` cookie + CSRF `state` cookie) and pulls signed `@pxl/policy` snapshots from Arena (`GET /api/policy/snapshot?app=analytics`).
- **Read-Only Source Isolation:** Connects via dedicated `pxl_analytics_ro` Postgres URLs (`ARENA_READONLY_DATABASE_URL`, `REVIEWS_READONLY_DATABASE_URL`, `IDE_READONLY_DATABASE_URL`) restricted to allowlisted `analytics.*` views (`infra/analytics/readonly-views.sql`) with `max: 3`, `READ ONLY` transactions, 5s `statement_timeout`, and a 1,000-row cap.
- **Reviews Anonymity Invariant:** Student review pages (`/r/[code]`) never send client telemetry; `reviews_prod` only exposes coarse aggregate views with averages suppressed below 3 reviews.

## Required Environment Variables (Coolify)
- `DATABASE_URL` — `analytics_prod` Postgres URL
- `PXL_ANALYTICS_SSO_SECRET` — strong 32+ char shared secret (also set identically on Arena!)
- `NEXT_PUBLIC_APP_URL` — `https://analytics.psutacm.com`
- `NEXT_PUBLIC_ARENA_URL` — `https://arena.psutacm.com` (and optional internal `ARENA_INTERNAL_URL=http://pxl-arena-prod:3000`)
- `POSTHOG_PERSONAL_API_KEY` (`query:read` scope), `POSTHOG_PROJECT_ID`, `POSTHOG_HOST`
- Optional read-only source URLs (after running `infra/analytics/readonly-views.sql`):
  - `ARENA_READONLY_DATABASE_URL`
  - `REVIEWS_READONLY_DATABASE_URL`
  - `IDE_READONLY_DATABASE_URL`
