# `src/db/` — database schema and client

| File | What |
| --- | --- |
| `schema.ts` | Every table, enum and index, defined with Drizzle. **The source of truth** for the database: change it, then generate a migration (see [`drizzle/`](../../drizzle/README.md)) |
| `index.ts` | Creates the `db` client (postgres.js, `prepare: false` for Neon's pooler) and re-exports the schema, so code imports both from `@/db`. Preview deployments must use `PREVIEW_DATABASE_URL` and never fall back to production |

## Tables

| Table | Holds |
| --- | --- |
| `users` | Accounts: Google email/name, kind (student/alumni/trainer), admin/developer/head-of-training/hidden/banned flags, session version, Codeforces handle + cached profile + sync cursor, encrypted API key, quest combo, duel rating/record, badge showcase |
| `allowlist` | Non-student emails admins let in |
| `handle_checks` | Open "submit a compile error" verifications (one per user) |
| `problems` | The Codeforces problemset (refreshed daily) |
| `contests` | Finished Codeforces rounds (start, length) for upsolving and in-round badges |
| `solves` | One row per problem a member solved (first AC), with points fixed at that time |
| `rating_changes` | Members' Codeforces rating history |
| `duels`, `duel_events` | Duels and every judged submission during them |
| `quests` | GIT GUD quests and their GP |
| `daily_problems`, `daily_solves` | Daily Gud problems per day/tier and who solved them when |
| `trainings` | Training ladder runs |
| `minidivs`, `minidiv_players`, `minidiv_problems`, `minidiv_events` | Mini Div contests |
| `live_events` | Members' submissions in official rounds, for `/live` (kept 60 days) |
| `user_badges`, `club_badges`, `weekly_results` | Earned badges, committee badges, weekly/monthly top 3 |
| `semesters`, `semester_heads` | Training semesters (exactly one current; the rest are the archive) and each semester's head(s) of training. `current_semester_id()` (SQL, migration 0018) is the default semester for new training rows |
| `tracks`, `track_trainers`, `track_students`, `track_items` | Training tracks (levels 0–2; permanent), and per semester: who trains each, each trainer's students, and the lectures/resources/announcements (links only) |
| `kv` | Small key/value store: sync timestamps, locks, caches, season start |

Every timestamp is `timestamptz` (stored in UTC); "days" and "weeks" are computed in Amman time in
`src/lib/scoring.ts`. Browse the data with `npm run db:studio` (Drizzle Studio) against a local database.
