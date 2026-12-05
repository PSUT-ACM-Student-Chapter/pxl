# `src/db/` — database schema and client

| File | What |
| --- | --- |
| `schema.ts` | Every table, enum and index (53 tables), defined with Drizzle. **The source of truth** for the database: change it, then generate a migration (see [`drizzle/`](../../drizzle/README.md)) |
| `index.ts` | Creates the `db` client (postgres.js, `prepare: false`, pool size via `DATABASE_POOL_MAX`, default 5 prod / 1 dev) and re-exports the schema, so code imports both from `@/db`. When `APP_ENV=preview` (or `VERCEL_ENV=preview`), enforces `PREVIEW_DATABASE_URL` and never falls back to production |

## Tables

| Table(s) | Holds |
| --- | --- |
| `users`, `member_kinds`, `allowlist`, `handle_checks` | Accounts (Google email/name, kind, admin/developer/committee/hidden/banned flags, session version, CF handle/cache/API key, Discord ID, `home_layout`, `notify_prefs`, `ide_templates`, `equipped`, `test_expires_at` / `test_group_id`), custom member types, non-PSUT allowlist, and CE handle verifications |
| `problems`, `problem_ratings`, `problem_tries`, `contests`, `solves`, `rating_changes` | Codeforces problemset, coach-shared Gym/Group rating estimates, attempted-unsolved tries, finished rounds, first-AC solves with points, and rating history |
| `duels`, `duel_events` | 1v1 CPC duels and judged submissions during them |
| `quests`, `daily_problems`, `daily_solves`, `trainings` | GIT GUD quests, Daily Gud drops/solves, and historical training ladder runs |
| `minidivs`, `minidiv_players`, `minidiv_problems`, `minidiv_events` | Member-hosted Mini Div mashup contests |
| `tournaments`, `tournament_players`, `tournament_problems`, `tournament_matches` | Knockout & Swiss tournaments, auto-seeded brackets, curated problem banks, and scheduled matches |
| `hiit_editions`, `hiit_days`, `hiit_checks` | Seasonal HIIT daily problem campaigns, hints/editorials, and participant checks |
| `live_events` | Members' submissions in official rounds, for `/live` (kept 60 days) |
| `user_badges`, `club_badges`, `weekly_results`, `purchases` | Earned badges, committee badges, weekly/monthly top 3, and cosmetic shop purchases |
| `semesters`, `semester_heads`, `tracks`, `track_trainers`, `track_students`, `track_items`, `track_lecture_done`, `track_problems`, `track_problem_checks`, `track_templates` | Semester archive, heads of training, 3 tracks, draft/scheduled/live/published lectures & resources, attached problems/hints/checks, completion ticks, and Markdown templates |
| `coaches`, `coach_pool`, `coach_stars`, `coach_offers`, `coachings`, `coaching_renewals`, `coach_blocks`, `coach_submissions`, `coach_rules`, `coach_assignments`, `coach_hints`, `coach_goals`, `coach_topics`, `trainee_notes`, `coach_feedback`, `coach_charts`, `coach_sessions` | Full coaching subsystem: roster, pool/stars/offers, pairs & semester renewals, 2–4 week blocks, cached trainee submissions, training rules, problem assignments & hints, goals, learning-plan topics, trainee notebook, feedback, custom dashboard charts, and timed study sessions |
| `code_files`, `problem_samples`, `code_runs`, `public_runs` | PXL IDE saved files (with 30-day soft-delete `deleted_at` and club `template_kind`), shared problem samples, member run logs, and anonymous `ide.psutacm.com` public run counts |
| `forms`, `form_responses`, `form_templates`, `form_nudges` | Custom event/registration forms, responses, reusable form templates, and recommendation/connection nudges |
| `notifications`, `notification_batches`, `reminder_rules` | In-app notifications, admin broadcast delivery batches, and smart reminder automation rules |
| `feedback`, `admin_log`, `test_reactions`, `kv` | `/help` reports, admin audit log, sandboxed test-account intercepted side effects, and key/value settings/locks/caches |

Every timestamp is `timestamptz` (stored in UTC); "days" and "weeks" are computed in Amman time in
`src/lib/scoring.ts`. Browse the data with `npm run db:studio` (Drizzle Studio) against a local database.
