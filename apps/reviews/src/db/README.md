# `src/db/` — database schema and client

| File | What it is |
| --- | --- |
| `schema.ts` | Every table, column, enum and index, defined with Drizzle. **The source of truth**: migrations in `drizzle/` are generated from it. |
| `index.ts` | Exports `db` (the Drizzle client) and re-exports everything from `schema.ts`, so code imports `{ db, lectures, reviews } from "@/db"`. |

## Tables

| Table | Holds |
| --- | --- |
| `semesters` | Training semesters (`slug`, `name`, `starts_on`, `is_current`) for archiving lecture history |
| `trainers` | Name, login email, password hash, invite token hash + expiry, `session_version`, `active`, plus `test_expires_at` / `test_group_id` for ephemeral test trainers |
| `lectures` | Belongs to a trainer & semester (`semester_id`): title, level, date (`held_on`), permanent `code`, open/closes-at, `attendance` (the review cap), `review_count`, `blocked_reviews` |
| `reviews` | Belongs to a lecture: four 1–5 ratings, difficulty, two required comments (what was nice, what could be better), comment status/flag, `submission_key`, `created_on` (day only). **No student identity.** |
| `admins` | Committee accounts (same login fields as trainers, plus `test_expires_at` / `test_group_id` for ephemeral test admins) |
| `audit_log` | Activity log: when, who (snapshot of the name), action, target, the trainer concerned, details |
| `rate_limits` | Hashed per-network counters that expire after their window |
| `policy_sync_cache` | Last verified HMAC-signed `@pxl/policy` snapshot synced from Arena (`0017_policy_sync_cache.sql`), used as Tier 2 offline fallback across container restarts |
| `test_reactions` | Intercepted side effects from ephemeral sandboxed test admin accounts |

Deleting a trainer deletes their lectures, and deleting a lecture deletes its reviews (`ON DELETE CASCADE`);
the app only allows the first when the trainer has no lectures.

## Connection details (`index.ts`)

- Uses `DATABASE_URL` (pointing at `pxl-postgres` on the internal Docker network in production). When `APP_ENV=preview`, it uses `PREVIEW_DATABASE_URL` instead and refuses to start without it, so previews can never write to live data.
- `prepare: false` keeps it compatible with pooled Postgres connections.
- Pool size: 5 per server instance in production (recommended `DATABASE_POOL_MAX=10` on VPS), 1 locally (the PGlite stand-in can't handle more).
- In development the client is cached on `globalThis` so hot reloads don't open new connections each time.
- Container startup runs `scripts/migrate.mjs` (guarded by a Postgres advisory lock) before `server.js` starts.

Changing the schema: see "Database & migrations" in the app README.
