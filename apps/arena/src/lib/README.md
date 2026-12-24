# `src/lib/` — business logic

Everything the Arena *does* lives here; pages and actions only call into it. Modules marked **pure** have no
database or network access and are safe to import from client components and unit tests.

## Codeforces & data in

| Module | What |
| --- | --- |
| `cf.ts` | Thin Codeforces API client. Queues calls 2.1 s apart (Codeforces' limit), retries once on 503, signs requests with a member's own API key (or optional `CF_CLUB_API_KEY`). Also `problemKey` / `problemUrl` / `HANDLE_RE` |
| `discord.ts` | The PXL Discord bot: REST calls with `DISCORD_BOT_TOKEN`, creating `#arena` / `#arena-announcements` / `#contest-announcements`, `discordTick()` (Daily Gud, first bloods, winners, duels, rounds, Mini Divs, tournaments, HIIT, coaching DMs), `postRatedRound()`, and `discordName()` |
| `discord-bot.ts` | PXL's slash commands: signature check, command definitions, registration, `/link` tokens, replies, and the pinned guide |
| `discord-play.ts` | PXL's interactive commands `/gitgud`, `/gimme`, `/duel` and their buttons |
| `contest-reminders.ts` | 1-hour contest reminder logic called every 5 minutes by `/api/cron/reminders` |
| `notify.ts`, `notify-rules.ts` | Multi-channel notification dispatcher (In-App, Discord DM, Email via Resend), dedupe, rate limiting, batches, and pure category/role/precedence rules |
| `email.ts` | Resend email delivery and RFC 8058 HMAC-signed per-category unsubscribe tokens |
| `reminders.ts`, `reminder-messages.ts` | Cooldown-protected smart reminder automations (`tournament_unregistered`, `hiit_streak_risk`, etc.) evaluated during cron sync |
| `tag-colors.ts`, `graph-kinds.ts` | Fixed colors per Codeforces topic and the charts `/api/graph` can draw |
| `chart-data.ts` | **Pure.** Numbers behind the TLE `;plot` charts (performance, extremes, solve speed, curve, gitgud deltas, rating bands). Tested in `chart-data.test.ts` |
| `rating-heatmap.ts` | **Pure.** Rating-based calendar heatmap aggregation, Codeforces rating tiers, and week-grid builder. Tested in `rating-heatmap.test.ts` |
| `theme.ts`, `looks.ts`, `look-fx.ts` | Light/dark/device theme (`pxl-theme` cookie), seasonal looks, and holiday FX (kept in sync with Reviews and Site) |
| `level.ts` | Arena level from all-time GP and next Codeforces rank |
| `stalk.ts` | Solved list for members (DB) or any handle (live CF) |
| `nav.ts` | Top bar sections, account menu, notification unread count, and command palette pages built per viewer (`nav.test.ts`) |
| `tours.ts` | **Pure.** Modular role-aware PXL tours, contextual page nudges, and quick tips (`tours.test.ts`) |
| `search.ts` | Command palette search: members and problems |
| `today.ts`, `home-blocks.ts` | Home page's "Today" data and **pure** draggable/customizable home-block registry, normalization and ordering |
| `feedback.ts`, `github-issues.ts` | `/help` reports (5/day), admin inbox/replies, and `OPEN AS GITHUB ISSUE` integration |
| `ide.ts`, `ide-runner.ts`, `ide-workspace.ts`, `ide-contest*.ts`, `ide-policy.ts` | PXL IDE backend for `ide.psutacm.com`: `ide.ts` re-exports `@pxl/ide-protocol/ide`; `ide-runner.ts` routes to the primary native `pxl-worker` fleet (default unless `IDE_NATIVE_WORKER_POOL=0`) with optional Piston fallback (`IDE_RUNNER_URL`, `IDE_LOCAL_RUNNER=1`); `ide-workspace.ts` validates cloud workspaces; `ide-contest*.ts` powers Contest Mode & audit scoring; `ide-policy.ts` evaluates `ide.*` feature gates & capabilities (`ide.unlimited_runs`, `ide.contest_host`) |
| `sync.ts` | Codeforces sync: light sync, daily problemset refresh, one-member refresh/import |
| `kv.ts` | Small `kv` table: `getKv` / `setKv` for settings, caches, "posted once" markers, and `tryLock` / `unlock` |
| `atcoder.ts`, `atcoder-parse.ts` | Upcoming AtCoder contests scraped at most every 3 h (parser is pure and tested) |
| `live.ts` | `/live`: cached contest list, live round polling, post-round sweep, PSUT feed and unofficial standings |
| `verify.ts` | Handle linking: "submit a compile error within 10 minutes" |

## Rules & features

| Module | What |
| --- | --- |
| `scoring.ts` | **Pure.** Core rules and constants: solve points, Amman calendar (weeks start Sunday), streaks, duel scoring & Elo, GP, Daily Gud window, below-pace math, GIT GUD trend. Tested in `scoring.test.ts` |
| `boards.ts` | Leaderboards, season start, sleeper detection, profile data, home ticker |
| `progress.ts`, `progress-rules.ts` | Profile PROGRESS solo-rate and topic-weakness calculations |
| `shop.ts`, `shop-catalog.ts` | Cosmetic shop purchases, mystery packages (random unowned item, odds ∝ 1 / price), equipped cosmetics, wallet balance, and ~125-item catalog with holiday and season (e.g. winter) limited editions |
| `duels.ts` | 1v1 CPC duels: challenge → accept → live polling → finish (Elo) → resign |
| `minidiv.ts` | Mini Div contests: lobby, problem pick, polling, ICPC standings, finish |
| `tournaments.ts`, `tournament-engine.ts` | Knockout (with byes) & Swiss (with Buchholz) tournaments, auto-seeded, curated problem banks, scheduled duel slots, site banner, and **pure** bracket/seeding engine |
| `quests.ts`, `gitgud.ts` | GIT GUD quests (by rating, range, or BY LETTER) and **pure** picker/range helpers |
| `daily.ts` | Daily Gud: 4 daily problems at 00:00 Amman, first bloods, calendar |
| `hiit.ts`, `hiit-rules.ts` | HIIT daily problem campaigns: editions, midnight unlocks, hints, editorials, on-time vs upsolve streaks, leaderboard |
| `gifts.ts`, `gift-season.ts` | December gift pile queries and season gating |
| `forms.ts`, `form-schema.ts` | Custom Event & Registration Forms: CRUD, role permissions, reusable templates, submissions, and **pure** 10-type schema, conditional branching, 4 built-in starters, CSV/TSV export |
| `training.ts` | Historical training ladder badge helper (`bestTraining`) |
| `semesters.ts` | Training semesters, archive, heads of training, `canAnnounce`, `startSemester()` |
| `tracks.ts`, `track-input.ts` | Training tracks v2: draft/scheduled/live/published lectures, attached problems/hints/checks, templates, cloning, homework matrix, and **pure** input parser |
| `todo.ts`, `todo-rules.ts` | The To-do list (`/todo`): owner-scoped blocks and tasks, the sort choice (kv), the day-before exam reminder, and **pure** sorting, badge, time-left, link and estimate rules (`todo-rules.test.ts`) |
| `tle-legacy.ts`, `tle-legacy-rules.ts` | GIT GUD points from the retired TLE Discord bot: the admin import (People → OLD BOT GP), claiming by Discord id or handle as one solved quest dated 2000-01-01, and **pure** export parsing and GP conversion (`tle-legacy-rules.test.ts`) |
| `coaching.ts`, `coach-topics.ts`, `coach-stats.ts`, `coach-charts.ts`, `coach-notebook.ts`, `coach-sessions.ts` | Full coaching subsystem: roster/pool/offers/pairs/blocks/rules/DMs, learning-plan topics, **pure** stats & unified problem parser, custom dashboard charts, trainee notebook & cheat sheet export, and timed study sessions |
| `practice.ts` | `;gimme`, `;upsolve`, `;retry` problem pickers and tag list |
| `tle-sheet.ts`, `sheet.ts` | TLE Eliminators CP-31 sheet (800–1900) progress, picker and board |
| `rating-moves.ts`, `rated-rounds.ts` | **Pure** rank deltas and `/ratings` post-round changes |
| `wrapup.ts` | Weekly wrap-up statistics |
| `badge-catalog.ts`, `badges.ts` | ~45 badge families (**pure** catalog) and measurement/award engine |
| `ical.ts` | **Pure.** Minimal iCalendar writer for `/api/contests.ics` |
| `markdown.ts`, `user-text.ts` | Safe Markdown rendering and `dir="auto"` text helpers |

## Platform & testing

| Module | What |
| --- | --- |
| `auth.ts` | Sessions (signed cookie, checked against DB each request), `requireUser` / `requireMember` / `requireAdmin` / `requireDeveloper`, `isCommittee`, `admit()`, and ephemeral test-account impersonation (`startTestSession` / `restoreReturnSession`) |
| `policy.ts`, `policy-sync.ts`, `policy-sync-core.ts` | Central `@pxl/policy` control plane: role/feature/override queries & transactional version bumps (`kv:policy:version`), `REPEATABLE READ` signed snapshot builders for Reviews (`?app=reviews`, staff principals) and IDE (`?app=ide`, zero-PII), and best-effort Reviews push notifications |
| `google.ts` | Google OAuth with PKCE, hand-rolled |
| `crypto.ts` | HMAC signing with `APP_SECRET`, constant-time compare, AES-256-GCM for stored API keys |
| `cache.ts` | Next.js `unstable_cache` wrapper with automatic fallback outside Next runtime (tests) |
| `filters.ts` | Shared query conditions: `visibleMember`, `normalProblem`, `atPosition` / `atRandomPosition` |
| `origin.ts`, `base-url.ts`, `clock.ts` | `sameOrigin()` CSRF check, public origin helper, `serverNow()` |
| `test-accounts.ts`, `test-presets.ts` | Ephemeral sandboxed test accounts: 6 presets + custom seeding, companion accounts, `recordTestReaction` side-effect interceptor, TTL cleanup |

## Tests

`npm test` runs all `src/lib/*.test.ts` unit tests plus the shared `packages/pxl-policy/src/*.test.ts` and `packages/pxl-ide-protocol/src/*.test.ts` suites with Node's test runner via `tsx --preserve-symlinks --test`.
Characterization tests in `src/lib/characterization/*.test.ts` pin down `kv`/locks, `visibleMember`, and Discord
helpers against a migrated local PGlite instance (run with `--conditions=react-server`, see root `CLAUDE.md`).
Rule changes in `scoring.ts` or other pure modules should come with unit tests.

## Conventions

- Functions that can fail for a user-facing reason return `{ ok: true, … } | { ok: false, error }` with a message
  ready to show, instead of throwing.
- Anything that talks to Codeforces must tolerate it being slow or down: catch, show "Codeforces didn't answer", let
  the next sync retry.
- Work that might overlap across requests or containers (syncs, polling) takes a lock in `kv` or uses a conditional
  `UPDATE … WHERE` so it happens once.
- Some modules import each other lazily (`await import("./badges")`) to avoid circular imports.
