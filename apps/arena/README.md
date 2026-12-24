# PXL Arena — PSUT ACM Codeforces Leaderboard, Training & Duels

**Live:** https://arena.psutacm.com · **Staging:** https://dev-arena.psutacm.com · **Monorepo:** `PSUT-ACM-Student-Chapter/pxl` (`apps/arena`)

Leaderboards, 1v1 duels, tournaments, practice quests, HIIT campaigns, coaching, semester training management,
event registration forms, an online IDE, and live contest standings for **PSUT** students, built on the public
Codeforces API by the **PSUT ACM Student Chapter**. Sister apps in this monorepo: [PXL Reviews](https://reviews.psutacm.com/)
(anonymous lecture reviews), [PXL IDE](https://ide.psutacm.com) (standalone online compiler), and the chapter's
landing page [psutacm.com](https://psutacm.com). Same retro look and PXL mascot, **completely separate** databases
and logins (see [Privacy rules](#privacy-rules-do-not-break-these)).

This README is the handbook for whoever runs the Arena next: what it does, how it is built, how changes reach
`dev-arena` and `arena.psutacm.com` on our VPS (**Coolify**), and which accounts to hand over. For the full VPS
infrastructure guide, see [`infra/DEPLOY.md`](../../infra/DEPLOY.md). Each folder with something non-obvious in it
has its own README (linked in the [repo map](#repo-map)).

**Contents:** [Features](#features) · [Privacy rules](#privacy-rules-do-not-break-these) ·
[Tech stack](#tech-stack) · [Architecture](#architecture) · [Repo map](#repo-map) ·
[Local development](#local-development) · [Environment variables](#environment-variables) ·
[Database & migrations](#database--migrations) · [Making a change (CI/CD)](#making-a-change-cicd) ·
[Scheduled jobs](#scheduled-jobs) · [Domain & DNS](#domain--dns) · [Accounts & hand-over](#accounts--hand-over) ·
[Common tasks](#common-tasks) · [Troubleshooting](#troubleshooting) · [Discord (the PXL bot)](#discord-the-pxl-bot)

---

> **New semester or new committee?** Follow [`HANDOVER.md`](HANDOVER.md): starting a semester, archiving training, passing admin and the accounts on.

## Features

| Page | What it does |
| --- | --- |
| `/` | Verified members: **Today** with **draggable, customizable home blocks** (`HomeBlocks`: HIIT, Daily Gud, Gitgud, Week, Duels, Next Round, Training & Lectures, Latest Updates, Live Feed; each member customizes their layout, with global committee defaults set in `/admin?section=home`) + Getting Started checklist. Others: welcome, HIIT/Training spotlights, Latest Updates, Live Feed |
| `/leaderboard` | Four scoreboards: **GIT GUD points** (today, this week, this month or all time), **Codeforces rating** (with each member's gain this season), **streaks** and **duels**, filterable by **batch**, then everyone not on the board yet |
| `/u`, `/u/<handle>` | Find a player (`/u`) and member profiles (`/u/<handle>`): stats, heatmap, rating graph, difficulty chart, `ProfileCharts`, `Progress` (solo-rate & topic weaknesses), top tags, badges, recent solves, duel record, Discord link |
| `/shop` | Cosmetic shop (opened from your own profile): spend all-time GP on ~110 cosmetics without lowering scoreboard GP |
| `/duels`, `/duels/<id>` | 1v1 CPC duels: challenge, countdown, problem link, both scoreboards, judge feed, resign, rematch |
| `/tournaments`, `/tournaments/<id>` | Knockout (with byes) & Swiss (with Buchholz) tournaments: auto-seeded by CF rating, curated Easy/Medium/Hard problem banks, scheduled duel slots, `PlayerPxl` avatars, site-wide banner, configurable `CREATOR_ROLES` |
| `/gitgud` | **Gitgud**, **Gimme**, **Upsolve** (contest leftovers, then tried-unsolved), and **TLE CP-31 Sheet** in a side menu, plus your combo and weekly GP |
| `/daily` | The Daily Gud: today's four problems (800/1200/1600/2000), plus the calendar of every round with its four first bloods |
| `/hiit`, `/hiit/manage` | **HIIT** ("A question a day keeps the moon away"): seasonal daily problem campaigns with midnight Amman unlocks, progressive hints, next-day editorials, on-time vs upsolve streaks, leaderboard, and trainer/admin management workspace |
| `/gifts` | December's gift pile: every problem solved that month piled up as gifts |
| `/minidiv`, `/minidiv/<id>` | Mini Divs: member-hosted timed mashup contests with live ICPC standings |
| `/live` | During an official Codeforces round: PSUT-only submission feed and unofficial standings. Admins see a red **HIDE THIS ROUND** override there for an unrated round the name check missed (stored in `kv` `live:hidden`; also lifts the duel block) |
| `/contests` | Upcoming Codeforces rounds, AtCoder contests and Mini Divs, plus a subscribable `.ics` calendar feed |
| `/wrapup`, `/ratings` | Weekly wrap-up calendar (`/wrapup`) and official rated round rating changes & rank-ups (`/ratings`) |
| `/stalk` | Solved list for a member (database) or any Codeforces handle (live) |
| `/training`, `/training/<track>` | Semester-archived training overview & tracks (`Beginner`, `Intermediate`, `Skillful`), lectures (`draft`/`scheduled`/`live`/`published`), attached problem sets with progressive hints & manual checks, resources, PXL Reviews links/summaries, and embedded `/ide/s/<token>` code cards |
| `/training/<track>/manage` | 5-tab Unified Trainer Panel (`dashboard`, `lectures`, `resources`, `students`, `archive`): master-detail `LectureWorkspace`, drag-and-drop problem editor, Markdown templates, clone from past semester, homework matrix, and reminder rules |
| `/coach`, `/coach/<handle>`, `/coach/manage` | Peer coaching tree: pool, stars, offers, semester KEEP/END renewals, and a consolidated 5-tab pair workspace (`next`, `plan`, `targets`, `progress`, `notes`) with 2–4 week blocks, learning-plan topics, drag-and-drop `CoachProblemsEditor` (unified `"Name \| URL"` parsing, CF Group support, `HideRatingsScope` toggle, shared `problem_ratings`), hints, timed study sessions (with 4 h Discord check), training rules, coach-built dashboard charts, trainee notebook + TXT/PDF cheat sheet export, embedded IDE code in feedback, and `/coach/manage` red-flag dashboard. The original design notes behind the "coaching v2, phase N" comments are in git history: `git show cbce115:apps/arena/SPEC-coaching-v2.md` (also `SPEC.md`, `SPEC-coach-polish.md`, `SPEC-coach-problems.md`) |
| `/forms`, `/forms/new`, `/forms/<slug>` | **Custom Event & Registration Form Builder** (admins, `isCommittee`, heads of training): 10 question types, multi-section conditional branching & inline visibility rules, 4 built-in starters + saved templates, public vs PSUT-login access, capacity/deadlines, response analytics & formula-safe CSV/TSV export |
| `/todo` | **To-do list**: every member's private study list. Blocks per exam (priority, exam date, TODAY/TOMORROW badge, countdown, study time left, progress), quick add, todo/doing/done, notes, links, estimates, ↑/↓ order, archive, sort by date or priority, and a reminder at 09:00 the day before an exam |
| `/ide`, `/ide/<id>`, `/ide/s/<token>` | **PXL IDE**: C++ 20, Java 21, Python 3 on self-hosted **Piston**, Presentation mode, top-level Share, 30-day soft-delete trash, personal & club templates, upload validation (500 KB), append-to-cheat-sheet, shared Codeforces sample tests |
| `/notifications` | In-app notification inbox (bell icon + unread badge in top bar) with unread/category filters and mark-read actions |
| `/me` | Handle verification, batch, notification preferences (In-App, Discord DM, Email, per-track mutes, Discord-first fallback), CF API key, Discord unlink, hide yourself, log out everywhere |
| `/admin` | Admin & developer panel across **DASHBOARD** (`overview`, `growth`, `links`), **COMMUNITY** (`people`, `training`, `feedback`), and **OPERATIONS** (`policy` — central `@pxl/policy` roles, capabilities & feature switches across Arena, Reviews & IDE; `club`, `comms`, `system` incl. `data`, `ide`, `test-accounts`, `log`) |
| `/help`, `/privacy` | `/help` bug/add-on reports (5/day, status & committee replies); `/privacy` data promise |

### Points
A problem at **your own rating is worth 10**; every 300 above it doubles, every 300 below halves (1–40).
Unrated members count as 800. Brand-new problems (not rated yet) score 5 until Codeforces rates them, then
the daily sync re-scores them. Only your **first** accepted submission per problem counts.
(Code: `solvePoints` in `src/lib/scoring.ts`.)

### Duels (CPC rules) & Tournaments
1. Challenger picks opponent, problem rating (800–3500) and time (30/45/60/90 min). Challenges expire in 15 min.
2. On accept, the site picks a random problem at that rating that **neither player has ever submitted to**
   (no interactive problems), after checking **no official Codeforces round is running** (slow judge queue).
3. 20-second countdown, then the problem appears. Submissions count only between start and end.
4. Score = time to accepted + **20 min per rejected attempt** before it. Compile errors are free. Lowest wins;
   ties → draw; nobody solves → draw. Decided early once the other player can't catch up.
5. Submissions still being judged when time ends are waited for (up to 10 min).
6. Duel rating: Elo (K=32), starts at 1200. At most **3 rated duels per pair per week** (anti-farming).

**Tournaments (`/tournaments`):** Knockout (with byes) and Swiss (with Buchholz tiebreakers) brackets, auto-seeded
by Codeforces rating. Organizers curate Easy/Medium/Hard problem banks (Codeforces, Gym, Group, or Polygon links,
with CF fallback) and schedule match slots; `/api/cron/reminders` (every 5 min) and `/api/cron/sync` automatically
spawn Arena duels when slots become due. (Code: `src/lib/duels.ts`, `src/lib/tournaments.ts`, `src/lib/tournament-engine.ts`.)

### GIT GUD (gitguds)
Home page or `/gitgud` → pick a rating or a range like 1400 to 1700 (and optionally a topic) → **GIT GUD** rolls a random problem you've never
solved and makes it your active **gitgud** (one at a time, expires after 7 days; the code calls it a *quest*: `quests` table, `src/lib/quests.ts`). Solve it on Codeforces, then press
**✔ I SOLVED IT** (or wait for the sync). Gud Points: solve points × 1.5, × 1.5 if accepted within an hour of
rolling (× 1.25 within a day), × 1.25 if never rerolled, × (1 − 0.1 per reroll after the first free one), × combo
(×1 → 1.2 → 1.5 → 2 for quests finished in a row; abandoning or expiring resets it). An accepted submission from
*before* the roll voids the quest (no GP, combo kept). A gitgud rolled from a range (`quests.chosen_rating_to`) or BY LETTER
hides its rating until it's finished; rerolls stay in the same range. BY LETTER "D" matches D or D1 (the easy version of a
split problem), never D2/D3, which can be far harder. On a split problem the gitgud offers its other versions with their GP:
switching keeps the timer and isn't a reroll, and GP comes from the version solved. After solving one, **⬆ HARDER VERSION**
starts the next one up you haven't solved as a new gitgud (`versionsOf`, `switchVersion`, `rollHarderVersion` in `quests.ts`).
Quest problems can be turned into an unrated duel.
(Code: `src/lib/quests.ts`, `questGp` in `src/lib/scoring.ts`.)

### From the PSUT TLE bot
| Page | TLE command | What it does here |
| --- | --- | --- |
| `/leaderboard` (Weekly / Monthly / All-time GG) | `;gitgudders`, `;mgg`, `;wgg` | GIT GUD points boards; top 3 of each finished week and month are saved (`weekly_results`, scopes `gg-week` / `gg-month`) for crown badges. Points are doubled in the month's last 7 days, and a quest can only be abandoned 2 h after rolling (`;nogud`). |
| `/gitgud` (tabs) | `;gitgud`, `;gimme`, `;upsolve`, `;retry`, `;tle` | One page for practice: **Gitgud**, **Gimme** (rating range, ± tags, division, or BY LETTER), **Upsolve** (contest leftovers, then tried-unsolved), and **TLE CP-31 Sheet** (800–1900). Any of them can become your gitgud. |
| `/minidiv` | `;mashup` | A real timed mini round: host schedules it, up to 12 members join, problems (±300 of average rating + offset, unsolved by all players) are revealed at the start, live ICPC standings. |
| `/contests` + `/api/contests.ics` | `;remind` | Upcoming Codeforces rounds, **AtCoder** contests and Mini Divs, plus a subscribable calendar with alarms 1 h and 10 min before each (`?only=codeforces` / `?only=atcoder` for one site). |
| `/leaderboard?board=pace` | `;slackers` | **Below pace**: this week's solves vs the member's own last 10 weeks (z ≤ −0.5 and fewer than 2 solves). |
| `/wrapup` | `;wrapup` | Weekly wrap-up: top gitgudders, most solves, biggest rating gains, hardest solve, Daily Gud first bloods, duels and Mini Divs. |
| `/stalk` | `;stalk` | Filterable solved list for members (database) or any Codeforces handle (live). |
| Profile → GIT_GUD.STATS | `;gitgudplot` | GP per week, quests by rating, time to solve per rating. |

### PXL IDE (`/ide`)
Write, run and test **C++ 20, Java 21 and Python 3** in the browser, then submit on Codeforces. Files are saved per member
(autosave), with stdin, a Tests panel (with line-by-line `OutputDiff`), **Presentation mode** (`PRESENT`, 16–36 px font
controls, collapsible I/O for live teaching), a top-level **SHARE** button (`/ide/s/<token>`, plus `/ide/s/<token>/open`
to launch in standalone `ide.psutacm.com`), **30-day soft-delete Trash** (restore/purge/empty), **personal starter
templates** & **club templates library** (`template` / `trick` / `cheatsheet` / `starter`), **file upload validation**
(`.cpp/.cc/.cxx/.h/.hpp/.c/.java/.py`, 500 KB max), **append to coaching cheat sheet**, and **embedded code cards**
(`EmbeddedCode.tsx`) inside lectures and coach feedback. **⇩ IMPORT FROM CODEFORCES** parses copied problem pages into
shared `problem_samples`.

Code runs on our self-hosted **Piston** container (`pxl-piston`, `src/lib/ide-runner.ts` via `IDE_RUNNER_URL=http://pxl-piston:2000`),
strictly on the VPS's internal Docker network with `isolate` Linux namespaces/cgroups, no internet, CPU/memory/process/output
limits, 20 s compile timeout, and 5 s run timeout. Compilers (`gcc`, `java`, `python`) are installed once into the persistent
`piston-packages` volume from `/admin?section=ide` → **Prepare Runner**. C++ compiles with `-Wall -Wextra -Wshadow`, and
`src/lib/ide-diagnostics.ts` underlines compiler/runtime errors inline. Members can run 60 times/hour and 300/day (`code_runs`);
the standalone `ide.psutacm.com` calls `/api/ide/public-run` (capped at 400 runs/hour per network, logged anonymously in `public_runs`).
Locally, `IDE_LOCAL_RUNNER=1` runs code on your machine instead (development only, never in production).

### Notifications, Smart Reminders & Ephemeral Test Accounts
- **Notifications (`/notifications`, `/me#notifications`, `/admin?section=notifications`):** Multi-channel delivery
  (**In-App**, **Discord DM**, and **Email** via Resend with RFC 8058 one-click `/api/notifications/unsubscribe`).
  Members configure channel toggles, Discord-first email fallback, and per-track mutes on `/me`. Admins manage global
  switches, send targeted broadcasts with live reach previews (`notification_batches`), and configure cooldown-protected
  smart reminder automations (`reminder_rules`, e.g. `tournament_unregistered`, `hiit_streak_risk`).
- **Ephemeral Sandboxed Test Accounts (`/admin?section=test-accounts`):** Admins and developers can spin up temporary
  sandboxed test accounts (6 presets or custom builder, TTL 15 m–24 h, with isolated companion coach/trainee/duel
  accounts) hidden from public boards and CF sync. One-click impersonation switches sessions with a top `TestModeBanner`
  (offering quick live mutations, a `test_reactions` drawer that intercepts Discord/email/GitHub/admin side effects, and
  1-click return to your real account).

### Daily Gud, Badges & Shop
- **Daily Gud (`/daily`):** Every day at **00:00 Amman** four problems drop (800, 1200, 1600, 2000) unseen by all of PSUT.
  Solves within 24 h rank by time after drop; first PSUT solver per tier takes FIRST BLOOD (`src/lib/daily.ts`).
- **Badges:** ~45 badge families in `src/lib/badge-catalog.ts` (growth, habits, topic mastery, contests, GIT GUD, duels,
  club, secret) measured in `src/lib/badges.ts` and stored in `user_badges`, with rarity, progress bars, up to 3 pinned
  badges, and admin-awarded club badges.
- **Shop (`/shop`, from your own profile):** Spend all-time GP (minus `purchases`) on ~110 cosmetics (`src/lib/shop-catalog.ts`):
  outlines, name colors, name glows, icons, « titles », avatar skins, banners, and collectible badges, with weekly 25%-off
  featured items and holiday exclusives. Buying never lowers scoreboard ranks.

### Joining & Roles
- **Sign in with Google**, restricted to `@std.psut.edu.jo`. Graduates/trainers/guests: an admin adds their email to `/admin?section=access`.
- **Handle verification:** submit a compile error to a picked problem within 10 minutes. One handle per account.
- **Roles:** `ADMIN_EMAILS` bootstraps admins; admins toggle `+ADMIN` (full `/admin`), `+DEV` (system tools, test accounts,
  IDE, logs, feedback), and `+COMMITTEE` (event form builder in `/forms`) under `/admin?section=members`.

### Look and feel
- **Top bar** (`src/lib/nav.ts`): logo, five sections (▶ practice, 📚 learn, 🧑‍🏫 coach, ⚔ compete, ▤ community; one ☰ menu on tablets),
  search (`Ctrl/⌘+K`), notification bell with unread count, light/dark/device theme toggle, help, and account menu. Phones get a
  bottom tab bar with a MORE sheet.
- **PXL's tour** (`src/components/PxlTour.tsx`): interactive walkthrough spotlighting `data-tour` elements across pages.
- **Seasonal effects** (`LookFx.tsx` / `look-fx.ts`): holiday PXL outfits, drifting sprites, December gift pile, and music dock.

## Privacy rules (do not break these)

- **The Arena never connects to the PXL Reviews database, and Reviews never uses Arena logins.** Separate Coolify apps,
  separate PostgreSQL databases (`arena_prod`/`arena_dev` vs `reviews_prod`), and separate subdomains.
- The session cookie is **host-only** (no `Domain`), so it is never sent to another subdomain (never to `reviews.psutacm.com`).
- Links to Reviews use `rel="noreferrer"`, so Reviews never learns which Arena page someone came from.
- The Arena does **not** track attendance or anything tied to PXL Reviews.
- No IP addresses are stored. Members can hide themselves from every public page.

## Tech stack

| Layer | What | Version / where |
| --- | --- | --- |
| Framework | **Next.js** (App Router, `output: "standalone"`, Server Components, Server Actions, `proxy.ts`) | 16.5.0 |
| UI | **React** + shared **`@pxl/ui`** Calm Retro primitives (`packages/pxl-ui`) | 19.2.8 |
| Styling | **Tailwind CSS v4** (`@pxl/ui/tokens.css` + app theme tokens in `src/app/globals.css`), pixel fonts | 4.x |
| Language | **TypeScript** (strict) | 5.x |
| Database | **PostgreSQL 16** (`pxl-postgres` on the VPS's internal Docker network: `arena_prod` & `arena_dev`) | Postgres 16 |
| DB access | **Drizzle ORM** + **postgres.js** driver; startup migrations via `scripts/migrate.mjs` | 0.45 / 3.4 / 0.31 |
| IDE runner | Primary native Go **`pxl-worker`** fleet + optional self-hosted **Piston** fallback (`pxl-piston`) | `IDE_RUNNER_URL` |
| Email | **Resend** API + RFC 8058 one-click unsubscribe | `src/lib/email.ts` |
| Validation | **zod** (server action input) | 4.x |
| Hosting | Self-hosted on VPS via **Coolify** (`Dockerfile`, `/api/health`, Traefik HTTPS) | Node 24 |
| Login | **Google OAuth** (hand-rolled, PKCE) + signed session cookie | `src/lib/google.ts`, `src/lib/auth.ts` |
| Data source | **Codeforces API** (public + optional club/per-member API keys), AtCoder contest page | `src/lib/cf.ts`, `src/lib/atcoder.ts` |
| CI/CD & scheduling | **GitHub Actions** (gatekeeper + daily prod release) + **Coolify Scheduled Tasks** | `.github/workflows/`, `infra/DEPLOY.md` |
| Tests | Node's built-in test runner via **tsx** (`src/lib/*.test.ts` + `@pxl/policy` & `@pxl/ide-protocol` tests + characterization suite) | `npm test` |
| Local DB | **PGlite** (Postgres in WebAssembly) served on port 5434 | `npm run db:local` |

No third-party auth framework, third-party UI kit, or state library: everything is plain Next.js + React + our internal `@pxl/ui`, `@pxl/policy`, and `@pxl/ide-protocol` workspace packages.

## Architecture

```
 Browser ──► Traefik (Coolify VPS) ──► Next.js standalone container (Dockerfile)
                 │                        ├── startup: node scripts/migrate.mjs (PG advisory lock)
                 │                        ├── health:  GET /api/health (SELECT 1)
                 │                        └── src/proxy.ts (per-request CSP nonce)
                 │                               ├── Server Components (src/app/**/page.tsx)
                 │                               ├── Server Actions  (src/app/**/actions.ts)
                 │                               └── Route handlers  (src/app/api/*, src/app/auth/*)
                 │                                        │
                 │                                        ▼
                 │                               src/lib/* (business logic)
                 │                                  ├──► src/db (Drizzle) ──► pxl-postgres (internal)
                 │                                  ├──► pxl-piston:2000 (internal IDE sandbox)
                 │                                  └──► Codeforces API (2.1 s queue) / AtCoder / Discord / Resend
```

- **Rendering.** Every page is rendered on the server per request (the layout reads the session cookie).
  Client components (`"use client"`) are only used for interactive bits: countdowns, live views, charts, forms, drag-and-drop editors.
  Live pages (`/live`, `/duels/<id>`, `/minidiv/<id>`, `/tournaments/<id>`) poll a JSON route every few seconds.
- **Business logic lives in `src/lib`**, not in pages. Pages and actions call into it; pure modules (`scoring.ts`, `coach-stats.ts`,
  `tournament-engine.ts`, `form-schema.ts`, `home-blocks.ts`, `notify-rules.ts`, etc.) have no DB/network access and are unit-tested.
- **Auth.** `/auth/google` → Google → `/auth/google/callback` → `admit()` decides who may join (student domain,
  allowlist, or `ADMIN_EMAILS`) → `startSession()` sets an HMAC-signed, host-only, 30-day cookie
  (`userId.sessionVersion.expires.sig`). Every request re-checks the user in the DB, so bans and
  "log out everywhere" (bumping `sessionVersion`) apply immediately. Every protected page **and** every server
  action calls `requireUser()` / `requireMember()` / `requireAdmin()` / `requireDeveloper()`.
- **Security.** Strict CSP with nonces (`src/proxy.ts`), security headers (`next.config.ts`), same-origin checks on
  POST route handlers (`src/lib/origin.ts`), members' Codeforces API keys encrypted with AES-256-GCM
  (`src/lib/crypto.ts`), `APP_SECRET` used for all signing.
- **Codeforces sync & background jobs** (`src/lib/sync.ts`, `src/app/api/cron/*`):

  | Trigger | What runs |
  | --- | --- |
  | Page view, data older than 15 min | Background light sync (after the response, via `after()`) |
  | Coolify Scheduled Task on `arena-prod`, `*/30 * * * *` | `GET /api/cron/sync` (light sync, duels/Mini Divs/tournaments, Discord, notifications, reminders, coaching DMs, study sessions, expired test-account purge) |
  | Coolify Scheduled Task on `arena-prod`, `0 1 * * *` | `GET /api/cron/sync?daily=1` (+ problemset refresh, everyone's badges, old live events cleanup) |
  | Coolify Scheduled Task on `arena-prod`, `*/5 * * * *` | `GET /api/cron/reminders` (1-hour Discord contest reminders + due tournament slots) |
  | Opening a profile or coaching tracker (`/coach/<handle>`), older than 5 min | `POST /api/refresh/<handle>` refreshes that one member (`?soon=1` for CHECK NOW, max once/min) |
  | Viewing a duel / Mini Div / `/live` | Polls the players' latest submissions (rate-limited per round) |

  A light sync makes **one** `user.info` call for everyone, then fetches new submissions only for members who were
  online on Codeforces since the last sync (or not synced for 6 h), within a 40 s budget. Calls are spaced 2.1 s
  apart (Codeforces' limit). After a sync, quests and Daily Gud solves are completed and badges re-measured.

  **Coached members' submissions.** While a member has a coach, the sync also stores each judged submission (verdict,
  failing test, participant type, time into the contest) in `coach_submissions`, for training rules and dashboards.
  When a pair starts, the trainee's whole history is stored once (one `user.status` call, `coaching:subs-backfill:`
  in `kv`). Rows stay after the pair ends.
- **Locks.** Concurrent work (sync, live polling, profile refresh) is serialised with short-lived locks stored in
  the `kv` table (`tryLock` / `unlock` in `src/lib/kv.ts`).

## Repo map

| Path | What's there |
| --- | --- |
| [`src/`](src/README.md) | All application code |
| [`src/app/`](src/app/README.md) | Pages, server actions and route handlers (Next.js App Router) — full route map inside |
| [`src/app/api/`](src/app/api/README.md) | JSON / calendar / health / Piston IDE / cron endpoints |
| [`src/app/auth/`](src/app/auth/README.md) | Google sign-in, dev login, logout |
| [`src/app/admin/`](src/app/admin/README.md) | The admin & developer panel |
| [`src/lib/`](src/lib/README.md) | Business logic: sync, scoring, boards, duels, tournaments, quests, HIIT, coaching, training, forms, notifications, Piston IDE, test accounts, badges, auth |
| [`src/components/`](src/components/README.md) | Shared UI components (pixel windows, charts, PXL mascot, notifications, test banner…) |
| [`src/db/`](src/db/README.md) | Drizzle schema (all 53 tables) and the database client |
| `src/proxy.ts` | Runs before every page: Content-Security-Policy with a fresh nonce |
| [`drizzle/`](drizzle/README.md) | SQL migrations generated from the schema (applied on container startup by `scripts/migrate.mjs`) |
| `scripts/migrate.mjs` | Startup migration runner guarded by a Postgres advisory lock |
| `Dockerfile`, `.dockerignore` | Multi-stage Node 24 standalone image for Coolify (`node scripts/migrate.mjs && exec node server.js`) |
| [`.github/workflows/`](../../.github/workflows/README.md) | CI/CD (`arena.yml` → dev, `arena-prod.yml` → daily prod), legacy sync, monthly backups |
| [`infra/DEPLOY.md`](../../infra/DEPLOY.md), [`infra/piston/`](../../infra/piston/docker-compose.yml) | Coolify VPS setup guide and self-hosted Piston runner Compose stack |
| `next.config.ts` | Standalone output and security headers |
| `drizzle.config.ts` | Where drizzle-kit finds the schema, migrations and database |
| `.env.example` | Template for `.env.local` (names only; never commit real values) |
| `eslint.config.mjs`, `tsconfig.json`, `postcss.config.mjs` | Tooling config |
| `AGENTS.md`, `CLAUDE.md` | Notes for AI coding assistants |

## Local development

See [`LOCAL_DEV.md`](../../LOCAL_DEV.md) for the full monorepo local setup & seeding guide. Requirements: Node.js 22+ (CI and Docker use 24) and npm.

```bash
cd apps/arena
npm install
cp .env.example .env.local        # set APP_SECRET (32+ chars: openssl rand -base64 32), DEV_LOGIN=1, ADMIN_EMAILS=admin@seed.local
npm run db:local                  # local Postgres (PGlite) on :5434 — leave running in another terminal
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate
npm run db:seed                   # optional: populate local demo members, solves, quests, daily, duels, HIIT, training & tournament
npm run dev                       # http://localhost:3000
```

In `.env.local` point `DATABASE_URL` at the local database (`postgres://postgres:postgres@localhost:5434/postgres`) and **make sure `APP_SECRET` is set to 32+ characters** (otherwise auth/crypto throws `APP_SECRET must be set (32+ chars)`).
**Never point a local `.env.local` at a production or staging database** — a dev server would sync into and write to
live data. With `DEV_LOGIN=1` the login page offers "sign in as any email" (ignored in production; after `npm run db:seed`, sign in as `admin@seed.local` for full admin/dev access, or use `npm run db:seed -- --reset` to regenerate demo data). You can also spin up sandboxed roles in `/admin?section=test-accounts`. Set
`IDE_LOCAL_RUNNER=1` to run PXL IDE code on your own machine during local dev. Optionally open `/admin` → **Sync now** once
to load the live Codeforces problemset.

Checks (the same ones CI runs on every push):

```bash
npm run lint        # ESLint
npm run typecheck   # next typegen (route types) + tsc --noEmit
npm test            # src/lib/*.test.ts + shared @pxl/policy & @pxl/ide-protocol tests
```

Characterization tests (`src/lib/characterization/*.test.ts`, testing `kv`/locks, `visibleMember`, and Discord helpers
against a migrated local PGlite):

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts
```

## Environment variables

Set in Coolify → project `pxl` → `arena-prod` / `arena-dev` → Environment Variables. Locally in `.env.local`.
See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the exact `arena-prod` vs `arena-dev` split.

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (`postgres://arena_prod:<pass>@<postgres-host>:5432/arena_prod` on the internal Docker network; `arena_dev` on `arena-dev`) |
| `DATABASE_POOL_MAX` | no | Connections per container (default 5 in production, 1 in dev; recommended `15` on VPS) |
| `APP_ENV` / `PREVIEW_DATABASE_URL` | for previews | When `APP_ENV=preview`, forces `PREVIEW_DATABASE_URL` so previews can never touch live data |
| `SKIP_MIGRATIONS` | no | Set to `1` to skip `scripts/migrate.mjs` on container startup |
| `IDE_RUNNER_URL` | optional fallback | Internal Piston runner URL: `http://pxl-piston:2000` (used if 0 native `pxl-worker` nodes are online or `IDE_NATIVE_WORKER_POOL=0`) |
| `IDE_LOCAL_RUNNER` | dev only | `1` runs IDE code locally without workers/Piston; ignored in production |
| `PUBLIC_IDE_ORIGINS` | no | Comma-separated CORS origins allowed to call `/api/ide/*` & `/api/policy/snapshot?app=ide` (default `https://ide.psutacm.com`) |
| `NEXT_PUBLIC_IDE_URL` | no | Standalone IDE base URL (default `https://ide.psutacm.com`) — **Build Variable in Coolify** |
| `APP_SECRET` | yes | 32+ random characters; signs session/OAuth cookies and encrypts members' API keys. **Keep identical across migrations; changing it logs everyone out and makes stored API keys unreadable** (use a separate value on `arena-dev`) |
| `PXL_SSO_SECRET` | for Reviews/IDE sync | Shared 32+ random char HMAC secret matching `reviews` and `ide`; signs Reviews/Judge SSO tokens, `/api/policy/snapshot` envelopes, and Reviews push notifications |
| `REVIEWS_POLICY_SYNC_URL` | no | Override target for best-effort Arena → Reviews policy push hints (recommended internal Docker URL: `http://pxl-reviews:3000/api/policy/sync`) |
| `REVIEWS_POLICY_SYNC_ENABLED` | no | Set to `0` to disable Arena → Reviews push hints (Reviews still pulls on TTL / manual sync) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | yes | Google OAuth client ("PXL Arena") |
| `ADMIN_EMAILS` | yes | Comma-separated emails that become admins on sign-in (bootstrap admins) |
| `DISCORD_BOT_TOKEN` | no | The PXL Discord bot's token (live bot on `arena-prod`; separate PXL Dev bot on `arena-dev`). Without it nothing is posted to Discord |
| `DISCORD_PUBLIC_KEY`, `DISCORD_API_BASE` | no | Optional overrides for Discord signature verification / API base |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_API_BASE` | no | Resend API key and sender (`PXL Arena <arena@psutacm.com>`) for outbound notification emails; skipped gracefully if unset |
| `CF_CLUB_API_KEY`, `CF_CLUB_API_SECRET` | no | Optional club Codeforces API credentials |
| `GITHUB_ISSUES_TOKEN`, `GITHUB_ISSUES_REPO` | no | Fine-grained GitHub token (Issues: write) for **OPEN AS GITHUB ISSUE** in `/admin?section=feedback` (default repo `PSUT-ACM-Student-Chapter/pxl`) |
| `CRON_SECRET` | yes | Bearer token required by `/api/cron/sync` and `/api/cron/reminders` |
| `NEXT_PUBLIC_APP_URL` | yes | `https://arena.psutacm.com` (`https://dev-arena.psutacm.com` on `arena-dev`) — **Build Variable in Coolify** |
| `NEXT_PUBLIC_REVIEWS_URL` | no | Link to PXL Reviews (default `https://reviews.psutacm.com`) — **Build Variable in Coolify** |
| `DEV_LOGIN` | dev only | `1` enables the fake login locally; ignored in production |

`NEXT_PUBLIC_*` values are baked in at Docker build time: mark them as **Build Variables** in Coolify and rebuild after changing them.

## Database & migrations

The schema is defined in TypeScript in [`src/db/schema.ts`](src/db/README.md); the SQL that creates it lives in
[`drizzle/`](drizzle/README.md). To change the database:

1. Edit `src/db/schema.ts`.
2. `npm run db:generate` — drizzle-kit writes a new `drizzle/NNNN_name.sql` (+ snapshot in `drizzle/meta/`).
   Read the SQL it produced.
3. Apply it to your local database (`DATABASE_URL=…5434… npx drizzle-kit migrate`) and test.
4. Commit the schema change **and** the generated files together, open a PR, merge.
5. When Coolify deploys `arena-dev` (on merge to `main`) and later `arena-prod` (daily promotion), each container runs
   `node scripts/migrate.mjs` (guarded by a Postgres advisory lock) **before** `node server.js` starts listening.
   If a migration fails, the container exits before `/api/health` passes and Traefik keeps serving the previous healthy container.

Rules:
- **Migrations must work with the code that is still live** while the new container boots. Add columns/tables
  (nullable or with defaults); don't rename or drop something the live code uses in the same change — stop using it
  in one deploy, drop it in a later one.
- **Never edit or delete a migration that has been merged** — `arena-dev` or `arena-prod` has already run it. Write a new one.
- **Backups:** Configure scheduled Postgres backups on `pxl-postgres` in Coolify (to private S3/R2) and take a manual
  **Backup Now** before any risky migration (see [`infra/DEPLOY.md`](../../infra/DEPLOY.md)).

## Making a change (CI/CD)

Arena uses a two-stage **`dev` → `prod`** pipeline gated by GitHub Actions (Coolify **Auto Deploy is OFF**):

```
PR to main (apps/arena/**)            ->  arena.yml: npm ci, lint, typecheck, test
merge to main (apps/arena/**)         ->  arena.yml: check, then POST COOLIFY_ARENA_DEV_WEBHOOK -> dev-arena.psutacm.com
daily 12:00 UTC / 15:00 Amman         ->  arena-prod.yml: resolves healthy dev-arena commit, runs lint/typecheck/test/build,
  (or manual workflow_dispatch)           fast-forwards arena-prod branch, POST COOLIFY_ARENA_PROD_WEBHOOK -> arena.psutacm.com
```

The workflow for collaborators:

1. `git checkout -b my-change` (never commit straight to `main`).
2. Make the change, run `npm run lint && npm run typecheck && npm test` locally.
3. Push the branch and open a pull request on GitHub. Wait for the **arena / check** job to pass.
4. Get review, then **merge** (only when approved). `arena.yml` deploys `dev-arena.psutacm.com` within a few minutes.
5. `arena-prod.yml` automatically promotes tested changes to `arena.psutacm.com` daily at **12:00 UTC (15:00 Amman)** —
   or trigger an immediate/emergency release via Actions → **arena prod release** → **Run workflow** (with optional
   `force` and `skip_dev_health` inputs). Set repo variable `ARENA_PROD_PAUSED=true` to freeze scheduled prod releases.

Repository secrets & variables (GitHub → repo → Settings → Secrets and variables → Actions):

| Name | Type | Used by | What |
| --- | --- | --- | --- |
| `COOLIFY_TOKEN` | Secret | `arena.yml`, `arena-prod.yml` | Coolify API token (`deploy` + `read` permissions), shared by all apps |
| `COOLIFY_ARENA_DEV_WEBHOOK` | Secret | `arena.yml` | Deploy webhook URL for `arena-dev` |
| `COOLIFY_ARENA_PROD_WEBHOOK` | Secret | `arena-prod.yml` | Deploy webhook URL for `arena-prod` |
| `ARENA_DEV_URL` | Secret (optional) | `arena-prod.yml` | `https://dev-arena.psutacm.com` (healthchecked before prod promotion) |
| `ARENA_PROD_PAUSED` | Variable (optional) | `arena-prod.yml` | Set to `true` to temporarily freeze scheduled prod releases |
| `ARENA_URL`, `CRON_SECRET` | Secret (legacy) | `arena-sync.yml` | Legacy fallback sync (disable once Coolify's `*/30` task is active) |

## Scheduled jobs

Run inside Coolify as **Scheduled Tasks** on **`arena-prod` only** (never on `arena-dev`, so we don't double-hit
Codeforces; see [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for exact commands):

| Job | Schedule (UTC) | Where | What |
| --- | --- | --- | --- |
| Codeforces sync | `*/30 * * * *` | Coolify Scheduled Task (`arena-prod`) | Calls `/api/cron/sync` (light sync, duels/Mini Divs/tournaments, Discord, notifications, reminders, coaching DMs, test-account cleanup) |
| Daily full sync | `0 1 * * *` | Coolify Scheduled Task (`arena-prod`) | Calls `/api/cron/sync?daily=1` (problemset refresh, everyone's badges, old live events cleanup) |
| 1-hour round reminders & tournament slots | `*/5 * * * *` | Coolify Scheduled Task (`arena-prod`) | Calls `/api/cron/reminders` |
| Arena prod release | `0 12 * * *` | `.github/workflows/arena-prod.yml` | Promotes healthy `dev-arena` commit to `arena-prod` branch and deploys `arena.psutacm.com` if `apps/arena/` changed |
| Legacy fallback sync | `11 6,9,12,15,18,21 * * *` | `.github/workflows/arena-sync.yml` | Disable once Coolify's `*/30` task is active |
| Database backup | Daily (`0 2 * * *`) | Coolify `pxl-postgres` → private S3/R2 | Scheduled `pg_dump` backups |

## Domain & DNS

- `psutacm.com` is registered at **Porkbun** (chapter account). DNS is managed there.
- `arena.psutacm.com` and `dev-arena.psutacm.com` point to the VPS IP. Coolify's Traefik proxy issues and renews
  Let's Encrypt HTTPS certificates automatically.
- Sister sites: `reviews.psutacm.com` (PXL Reviews), `psutacm.com` (landing page), `ide.psutacm.com` (PXL IDE) — separate Coolify apps on the same VPS.
- If the domain ever changes: update it in Coolify, update `NEXT_PUBLIC_APP_URL` (Build Variable), and update the Google OAuth redirect URI.

## Accounts & hand-over

Everything the Arena depends on, and what the next president / technical lead must receive:

| Service | What it holds | Hand-over |
| --- | --- | --- |
| **GitHub** org `PSUT-ACM-Student-Chapter` | The `pxl` monorepo, secrets and Actions | Make the successor an org owner; give the tech team write access to `pxl` |
| **VPS & Coolify** (project `pxl`) | `arena-prod`, `arena-dev`, `pxl-postgres`, `pxl-piston`, env vars, scheduled tasks, logs, backups | Give the successor Coolify admin access and VPS SSH access |
| **Google Cloud** project | OAuth client "PXL Arena" (redirect URIs for `arena` and `dev-arena`) | Add the successor as project Owner |
| **Discord** developer portal | PXL bot (`DISCORD_BOT_TOKEN`) + PXL Dev bot | Transfer the app to a chapter developer team |
| **Resend** | Outbound notification emails (`RESEND_API_KEY`) | Transfer or add the successor |
| **Porkbun** | `psutacm.com` domain + DNS | Transfer the account or add the successor; keep auto-renew on |

Checklist each year:
- [ ] Verify `COOLIFY_TOKEN`, webhooks, and `GITHUB_ISSUES_TOKEN` are active.
- [ ] New committee members added to the GitHub org / repo and, if needed, `ADMIN_EMAILS` or `/admin`.
- [ ] Old committee members' admin flags and access removed.
- [ ] Domain auto-renew at Porkbun and VPS billing still valid.
- [ ] Verify a fresh Postgres backup can be restored.

## Common tasks

**Add an admin / developer / committee member.** Under `/admin?section=members`: **+ADMIN** (full admin), **+DEV**
(system tools, test accounts, IDE, logs, feedback), or **+COMMITTEE** (event form builder in `/forms`). To make
someone admin on their first sign-in, add their email to `ADMIN_EMAILS` in Coolify and redeploy.

**Let in a non-student** (graduate, trainer, guest…): `/admin?section=access` → add their email(s) with a type and
optional end date. Need a new type? `/admin?section=kinds`.

**Prepare/repair the IDE runner:** `/admin?section=ide` → **Prepare Runner** (installs `gcc`, `java`, and `python`
into the persistent `piston-packages` volume shared by `arena-dev` and `arena-prod`).

**Add a club badge** (e.g. "PCPC 2026 team"): `/admin?section=badges` → create, then award by handles.

**Add an automatic badge.** Add a family to `FAMILIES` in `src/lib/badge-catalog.ts`, then compute `v["<family-id>"]`
in `measure()` in `src/lib/badges.ts`. It is awarded on the next sync.

**Add a page.** Create `src/app/<route>/page.tsx` (a Server Component). Call `requireUser()` / `requireMember()` at
the top if it needs sign-in, put data access in `src/lib`, wrap content in `<Window>`, and link it in `src/lib/nav.ts`.
Forms use a server action in an `actions.ts` next to the page (start it with the same `require…()` check).

**Change scoring or rules.** Edit `src/lib/scoring.ts` and update/add tests in `src/lib/scoring.test.ts`.

**Restore a backup.** Download a dump from Coolify `pxl-postgres` backups (or your private S3/R2 bucket), then
`pg_restore --clean --no-owner -d "<database url>" pxl-arena-YYYY-MM-DD.dump`. Test restoring into a scratch database first.

**Start a new season.** `/admin?section=training` → **START THE NEXT SEMESTER** (or `/admin?section=data` → Season start).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| CI deploy step fails calling Coolify webhook | `COOLIFY_TOKEN` or `COOLIFY_ARENA_*_WEBHOOK` is missing/revoked → check GitHub Actions secrets |
| Container fails on startup / `/api/health` never passes | Check Coolify logs — `scripts/migrate.mjs` failed on a migration or `pxl-postgres` is unreachable on the Docker network. Previous healthy container stays live |
| `arena-prod` didn't update after merging to `main` | Merging to `main` deploys `dev-arena.psutacm.com` immediately; `arena-prod.yml` promotes daily at 12:00 UTC (15:00 Amman) (or run it manually in Actions). Check `ARENA_PROD_PAUSED` isn't `true` |
| PXL IDE says runner unavailable / language missing | Ensure `pxl-piston` is running on the same Coolify Docker network (`IDE_RUNNER_URL=http://pxl-piston:2000`) and press **Prepare Runner** in `/admin?section=ide` |
| Site live but data stale | Check Coolify Scheduled Tasks on `arena-prod` (`*/30` sync, `0 1 * * *` daily, `*/5` reminders) and verify `CRON_SECRET` |
| "Codeforces didn't answer" | Codeforces is down or rate-limiting; the app retries on the next sync. Nothing to fix |
| Google sign-in error `redirect_uri_mismatch` | Add `https://<domain>/auth/google/callback` in Google Cloud Console (both `arena` and `dev-arena`) |
| Sign-in says "Only @std.psut.edu.jo accounts" | Non-student email → add it to `/admin?section=access` |
| Everyone got logged out | `APP_SECRET` changed (also breaks stored API keys; members reconnect them on `/me`) |

Logs: Coolify → project `pxl` → `arena-prod` / `arena-dev` → Logs & Deployments; GitHub → Actions (CI, prod releases, backups).

## Discord (the PXL bot)

The Arena posts to the club's Discord server through the **PXL** bot (code: `src/lib/discord.ts`):

| Channel | What appears | Who can post |
| --- | --- | --- |
| `#arena-announcements` | Admin announcements (`/admin?section=announce` → "Also post in #arena-announcements", optionally pinging @Arena) | Only the bot and server admins; members read and react |
| `#contest-announcements` | Codeforces / AtCoder rounds (📣 when announced, ☀ morning "Today's rounds" digest at 04:00 Amman, 🚨 1-hour reminder via `/api/cron/reminders` every 5 min), Mini Div announcements, rated-round rating changes & rank-ups, and Discord Scheduled Events for rounds in the next 14 days (needs Manage Events permission) | Only the bot and server admins; members read and react |
| `#arena-commands` | The pinned guide to every command (`/admin?section=discord` → Publish the commands guide; pressing it again edits it in place) | Only the bot |
| `#arena` | Daily Gud drop at midnight (Amman), first bloods, weekly/monthly GIT GUD winners, finished duels, new and finished Mini Divs | Only the bot; members react and discuss in each post's thread |

- **Setup** is a step-by-step page at `/admin?section=discord`: token check, invite link (with exact permissions),
  server, a button that creates/repairs the `PXL ARENA` category and channels, event toggles, slash command
  registration, and test messages.
- **When posts go out:** with the 30-minute Coolify sync (`/api/cron/sync` calls `discordTick()`), every 5 minutes
  for 1-hour round reminders (`/api/cron/reminders`), and right away when someone records a daily solve. Every event
  is posted once (remembered in `kv` under `discord:*`).
- **The @Arena role** is the opt-in ping list. The daily drop, weekly/monthly winners, contest digest/reminders and
  announcements can mention it (each switchable in `/admin?section=discord`). First bloods, duels and Mini Divs never ping.
- **Safety:** nothing can ever ping @everyone, users or other roles (`allowed_mentions` only ever contains @Arena),
  names are markdown-escaped, and Discord failing never breaks the Arena.
- **Slash commands** (`src/lib/discord-bot.ts`, `src/lib/discord-play.ts`, endpoint `/api/discord/interactions`):
  `/gitgud`, `/gimme`, `/duel`, `/graph`, `/board`, `/rank`, `/daily`, `/profile`, `/stalk`, `/contests`, `/wrapup`,
  `/ide`, `/help`, `/link`, `/pings`. Replies are sent directly when ready within ~2 s and fall back to a deferred
  edit when slow. After changing `COMMANDS`, press **Register slash commands** in `/admin?section=discord`.
- **Linking:** `/link` sends a private one-time link (15 minutes, HMAC-signed with `APP_SECRET`); opening it while
  signed in stores the Discord user ID in `users.discord_id` (`/link/discord`). Members disconnect in `/me`.
- **Coaching & Notification DMs:** Linked members receive Discord DMs for coaching offers/accepts/ends, semester
  KEEP/END renewals, new problems (max once/day), block starts/ends, training rule FAILs, coach feedback, 4-hour
  study session "still there?" checks (`I'M STILL HERE` button), and any notification categories they enabled for
  Discord DM on `/me#notifications`.
- **Ownership:** the Discord application should belong to a club account or a Discord developer team. If the token
  leaks: Developer Portal → Bot → Reset Token, then update `DISCORD_BOT_TOKEN` in Coolify and redeploy.

