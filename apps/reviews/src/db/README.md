# `src/db/` — database schema and client

| File | What it is |
| --- | --- |
| `schema.ts` | Every table, column, enum and index, defined with Drizzle. **The source of truth**: migrations in `drizzle/` are generated from it. |
| `index.ts` | Exports `db` (the Drizzle client) and re-exports everything from `schema.ts`, so code imports `{ db, lectures, reviews } from "@/db"`. |

## Tables

| Table | Holds |
| --- | --- |
| `trainers` | Name, login email, password hash, invite token hash + expiry, `session_version`, `active` |
| `lectures` | Belongs to a trainer: title, level, date (`held_on`), permanent `code`, open/closes-at, `attendance` (the review cap), `blocked_reviews` |
| `reviews` | Belongs to a lecture: four 1–5 ratings, difficulty, two required comments (what was nice, what could be better), comment status/flag, `submission_key`, `created_on` (day only). **No student identity.** |
| `admins` | Committee accounts (same login fields as trainers) |
| `audit_log` | Activity log: when, who (snapshot of the name), action, target, the trainer concerned, details |
| `rate_limits` | Hashed per-network counters that expire after their window |

Deleting a trainer deletes their lectures, and deleting a lecture deletes its reviews (`ON DELETE CASCADE`);
the app only allows the first when the trainer has no lectures.

## Connection details (`index.ts`)

- Uses `DATABASE_URL`. On a Vercel **preview** deployment it uses `PREVIEW_DATABASE_URL` instead and refuses
  to start without it, so previews can never write to live data.
- `prepare: false` keeps it compatible with Neon's connection pooler.
- Pool size: 5 per server instance in production, 1 locally (the PGlite stand-in can't handle more);
  override with `DATABASE_POOL_MAX`.
- In development the client is cached on `globalThis` so hot reloads don't open new connections each time.

Changing the schema: see "Database & migrations" in the root README.
