# PXL Arena — PSUT ACM Codeforces Leaderboard & Duels

**Live:** https://arena.psutacm.com · **Repo:** `PSUT-ACM-Student-Chapter/pxl-arena` (private)

Leaderboards, 1v1 duels, practice quests and live contest standings for **PSUT** students, built on the
public Codeforces API by the **PSUT ACM Student Chapter**. Sister app of [PXL Reviews](https://reviews.psutacm.com/)
(anonymous lecture reviews): same retro look and PXL mascot, but **completely separate** code, database and
login (see [Privacy rules](#privacy-rules-do-not-break-these)). The chapter's landing page is
[psutacm.com](https://psutacm.com).

This README is the handbook for whoever runs the Arena next: what it does, how it is built, how changes
reach the live site, and which accounts to hand over. Each folder with something non-obvious in it has its
own README (linked in the [repo map](#repo-map)).

**Contents:** [Features](#features) · [Privacy rules](#privacy-rules-do-not-break-these) ·
[Tech stack](#tech-stack) · [Architecture](#architecture) · [Repo map](#repo-map) ·
[Local development](#local-development) · [Environment variables](#environment-variables) ·
[Database & migrations](#database--migrations) · [Making a change (CI/CD)](#making-a-change-cicd) ·
[Scheduled jobs](#scheduled-jobs) · [Domain & DNS](#domain--dns) · [Accounts & hand-over](#accounts--hand-over) ·
[Common tasks](#common-tasks) · [Troubleshooting](#troubleshooting)

---


> **New semester or new committee?** Follow [`HANDOVER.md`](HANDOVER.md): starting a semester, archiving training, passing admin and the accounts on.

## Features

| Page | What it does |
| --- | --- |
| `/` | Members: **Today** (Daily Gud, your gitgud, this week and level, duels, next round, streak). Everyone: the live feed of solves and badge unlocks |
| `/leaderboard` | Four scoreboards: **GIT GUD points** (this week, this month or all time), **Codeforces rating** (with each member's gain this season), **streaks** and **duels**, filterable by **batch**, then everyone not on the board yet. |
| `/u/<handle>` | Profile: stats, heatmap, rating graph, difficulty chart, top tags, badges, recent solves, duel record |
| `/duels` | Challenge someone, incoming/outgoing challenges, your history, Arena feed |
| `/duels/<id>` | Live duel: countdown, problem link, both scoreboards, judge feed, resign, rematch |
| `/gitgud` | **Gitgud**, **Gimme** and **Upsolve** (contest leftovers, then problems you tried and never got accepted), in a side menu, plus your combo and weekly GP. The Daily Gud is on `/daily` |
| `/daily` | The Daily Gud: today's four problems to play, then the calendar of every round with its four first bloods (click a day for its full results) |
| `/minidiv`, `/minidiv/<id>` | Mini Divs: member-hosted timed mashup contests with live ICPC standings |
| `/live` | During an official Codeforces round: PSUT-only submission feed and unofficial standings |
| `/contests` | Upcoming Codeforces rounds, AtCoder contests and Mini Divs, plus a calendar feed |
| `/wrapup` | Every week's story as a calendar of weeks; click one for its podiums, hardest solve, daily first bloods, duels and Mini Divs |
| `/stalk` | Solved list for a member (database) or any Codeforces handle (live) |
| `/me` | Link and verify your Codeforces handle, your batch (required: until it's set every page asks for it, and saving takes you to your batch's scoreboard), notification preferences (In-App, Discord DM, Email, per-track mutes), hide yourself, API key, log out everywhere |
| `/notifications` | In-app notification inbox (bell icon in the top bar) with unread/category filters and mark-read actions |
| `/admin` | Admin panel: members (search, type, batch, ban, delete…), allowlist with custom member types and end dates, club badges, site announcement, notifications (global switches, targeted broadcasts, delivery log), Daily Gud/duel/Mini Div tools, sync and season, CSV export, activity log |
| `/privacy` | What the Arena stores and what it never does |
| `/coach` | Coaching (see [`SPEC.md`](SPEC.md)): any member can get a coach and coach others, so coaches form a tree. Members join the pool and star coaches they'd like; approved coaches (cap and bio, set by them) send offers, and accepting starts the pair (never a loop, never past the cap). The trainee's page `/coach/<handle>` is the pair's workspace, opening on NEXT (the active block and its days left, overdue problems, the next one, rule windows still open with what's left, the next block): the coach plans training blocks of 2–4 weeks (each with a report once it starts), assigns problems (by ID or link, including Codeforces group links, which show "(join group)"; a pasted list, or from the trainee's unsolved tries; ticked off by the sync, or right away with CHECK NOW), edits them (link, name, note, due date) and orders them with ↑/↓, with up to 3 hints each that unlock over time once the trainee presses START (a hint opened before the solve marks it "needed help" in PROGRESS, for good; the coach can still change the others after START), gives feedback the trainee reads (on the pair, or on a solved problem, which links to its accepted submission on Codeforces), sets goals, switches on training rules (Stretch: solve something above your peak from each contest you take part in; Bare minimum: upsolve what you tried up to your peak; each judged PASS / FAIL / OPEN per contest within N days, NOT JUDGED when nothing in the round is that hard) and keeps private notes, and writes a learning plan on TOPICS (topics to learn in order, each with an optional link and note and its problems done/total, as problems can be tied to an item; the trainee and the coach both set TO LEARN / LEARNING / GOT IT), next to a tracker (rating, activity; its numbers over 7 / 30 / 90 days, since coaching started, this block or custom dates, each against the period before it), a DASHBOARD of charts the coach builds from menus (submissions, solves, rejected tries, average solved rating or help share, by verdict, tag, rating band, week, contest, minutes into the contest or failing test, each over its own time frame; the trainee and managers read them) and the trainee's NOTEBOOK (their notes on problems, general notes and one cheat sheet: only they write it, it stays theirs across coaches, and their current coach and managers read it); past coaches keep read-only access to their own pairs. In a new semester both sides answer KEEP or END. Approved coaches get a COACH badge on their profile. The head of training (or an admin) approves and removes coaches, sets caps up to 10, pairs members directly, ends pairs and sees the whole tree in `/coach/manage` (all logged), and on its TRAINEES tab every pair's numbers (last solve, solves in 14 days, overdue problems, rule FAILs in 30 days, the active block's progress) with red flags, sortable by any column |
| `/help` | **help ?** in the top bar (and the footer): suggest an add-on or report a bug (the page you came from is filled in), and see the status and the committee's reply on yours. 5 a day per member. Admins answer in `/admin` → FEEDBACK |

### Points
A problem at **your own rating is worth 10**; every 300 above it doubles, every 300 below halves (1–40).
Unrated members count as 800. Brand-new problems (not rated yet) score 5 until Codeforces rates them, then
the daily sync re-scores them. Only your **first** accepted submission per problem counts.
(Code: `solvePoints` in `src/lib/scoring.ts`.)

### Duels (CPC rules)
1. Challenger picks opponent, problem rating (800–3500) and time (30/45/60/90 min). Challenges expire in 15 min.
2. On accept, the site picks a random problem at that rating that **neither player has ever submitted to**
   (no interactive problems), after checking **no official Codeforces round is running** (slow judge queue).
3. 20-second countdown, then the problem appears. Submissions count only between start and end.
4. Score = time to accepted + **20 min per rejected attempt** before it. Compile errors are free. Lowest wins;
   ties → draw; nobody solves → draw. Decided early once the other player can't catch up.
5. Submissions still being judged when time ends are waited for (up to 10 min).
6. Duel rating: Elo (K=32), starts at 1200. At most **3 rated duels per pair per week** (anti-farming).

All timing comes from **Codeforces' submission timestamps**, never the browser. (Code: `src/lib/duels.ts`,
`decideDuel` / `elo` in `src/lib/scoring.ts`.)

### GIT GUD (gitguds)
Home page or `/gitgud` → pick a rating or a range like 1400 to 1700 (and optionally a topic) → **GIT GUD** rolls a random problem you've never
solved and makes it your active **gitgud** (one at a time, expires after 7 days; the code calls it a *quest*: `quests` table, `src/lib/quests.ts`). Solve it on Codeforces, then press
**✔ I SOLVED IT** (or wait for the sync). Gud Points: solve points × 1.5, × 1.5 if accepted within an hour of
rolling (× 1.25 within a day), × 1.25 if never rerolled, × (1 − 0.1 per reroll after the first free one), × combo
(×1 → 1.2 → 1.5 → 2 for quests finished in a row; abandoning or expiring resets it). An accepted submission from
*before* the roll voids the quest (no GP, combo kept). A gitgud rolled from a range (`quests.chosen_rating_to`) or BY LETTER
hides its rating until it's finished; rerolls stay in the same range. Quest problems can be turned into an unrated duel.
(Code: `src/lib/quests.ts`, `questGp` in `src/lib/scoring.ts`.)

### From the PSUT TLE bot
| Page | TLE command | What it does here |
| --- | --- | --- |
| `/leaderboard` (Weekly / Monthly / All-time GG) | `;gitgudders`, `;mgg`, `;wgg` | GIT GUD points boards; top 3 of each finished week and month are saved (`weekly_results`, scopes `gg-week` / `gg-month`) for crown badges. Points are doubled in the month's last 7 days, and a quest can only be abandoned 2 h after rolling (`;nogud`). |
| `/gitgud` (tabs) | `;gitgud`, `;gimme`, `;upsolve`, `;retry` | One page for practice: **Gitgud**, **Gimme** (recommendation with rating range, ± tags and division, or BY LETTER with division + letter picks like gitgud's: a random one of the 25 newest matches) and **Upsolve** (unsolved problems from your rated contests, then attempted-never-accepted ones). Any of them can become your gitgud. TLE's `;training` ladder was tried and retired. |
| `/minidiv` | `;mashup` | A real timed mini round: host schedules it, up to 12 members join, problems (±300 of average rating + offset, unsolved by all players) are revealed at the start, live ICPC standings. |
| `/contests` + `/api/contests.ics` | `;remind` | Upcoming Codeforces rounds, **AtCoder** contests and Mini Divs, plus a subscribable calendar with alarms 1 h and 10 min before each (`?only=codeforces` / `?only=atcoder` for one site). AtCoder has no contest API, so its upcoming table on atcoder.jp is read at most every 3 h and cached (`src/lib/atcoder.ts`, parser tested against a saved copy). |
| `/leaderboard?board=pace` | `;slackers` | **Below pace**: this week's solves vs the member's own last 10 weeks (z ≤ −0.5 and fewer than 2 solves). |
| `/wrapup` | `;wrapup` | Weekly wrap-up: top gitgudders, most solves, biggest rating gains, hardest solve, Daily Gud first bloods, duels and Mini Divs. |
| `/stalk` | `;stalk` | Filterable solved list for members (database) or any Codeforces handle (live). |
| Profile → GIT_GUD.STATS | `;gitgudplot` | GP per week, quests by rating, time to solve per rating. |

### PXL IDE (`/ide`)
Write, run and test **C++ 20, Java 21 and Python 3** in the browser, then submit on Codeforces. Files are saved per member
(autosave), with stdin, a Tests panel (paste a problem's samples: each test shows passed / wrong answer / runtime error / time limit)
read-only share links (`/ide/s/<token>`, copyable) and **⇩ DOWNLOAD** to save the code as a `.cpp` / `.py` named after the title, or a `.java` named after its public class. **Open in PXL IDE** on gitguds, the Daily Gud and Gimme (and **Code it** in
Discord) opens your file for that problem; so does pasting a Codeforces problem link when making a new file (`problemFromLink` in `src/lib/ide.ts`). Codeforces blocks automated page fetches, so samples can't be scraped; instead
**⇩ IMPORT FROM CODEFORCES** asks you to copy the problem page (Ctrl/⌘+A, Ctrl/⌘+C) and paste it, and `src/lib/ide-samples.ts`
reads the samples out of it. They're then shared in `problem_samples`, so everyone who opens that problem later starts with
the tests already filled in (the latest import wins).

Code runs in a **Vercel Sandbox** (`src/lib/ide-runner.ts`): one persistent microVM, `pxl-ide-runner`, with g++/Java/Python
installed once from `/admin` → PXL IDE → *Prepare the IDE runner*. It sleeps when idle and resumes on the next run. Each run gets
a throwaway Linux user, no network (`deny-all`), CPU/memory/process/output limits, 20 s to compile and 5 s per test. C++ compiles with
`-Wall -Wextra -Wshadow`. `src/lib/ide-diagnostics.ts` reads line numbers out of g++ / javac messages, Python tracebacks and
Java stack traces: the editor underlines those lines (hover for the message, a mark in the gutter) and a PROBLEMS list under
the output jumps to each one. Members can
run 60 times an hour and 300 a day (`code_runs`). On the free plan (5 h sandbox CPU, 5,000 starts a month) the IDE pauses
until next month if that runs out, with no charge. Auth is the project's OIDC token (automatic on Vercel). Locally,
`IDE_LOCAL_RUNNER=1` runs code on your own machine instead (development only, never in production).

### Daily Gud
Every day at **00:00 Amman** (midnight; the first rounds, before 2026-10-24, started at 08:00) four problems drop — 800, 1200, 1600, 2000 —
the same for all of PSUT and picked from problems no member has solved. Solves within the next 24 hours rank by time
after the drop; the first PSUT solver per tier takes FIRST BLOOD. (Code: `src/lib/daily.ts`.)

### Badges
Around 45 badge families in `src/lib/badge-catalog.ts` (growth, habits, topic mastery, contests, GIT GUD, duels,
club, secret). Each family is measured by one number with tier targets (e.g. UPSOLVER 1/10/50); `src/lib/badges.ts`
measures members after every sync (everyone on the daily run), after duels, Mini Divs and imports, and when a
profile is opened, and stores each tier reached in `user_badges`. A member's first evaluation is stored quietly;
later unlocks are announced in the home feed. Profiles show progress bars, rarity ("12% of PSUT") and up to 3
pinned badges. Secret badges show as "?" until earned, and how one is earned shows only on its owner's own
profile: on anyone else's it just says it's a secret. Weekly top 3 are saved at the Sunday reset in `weekly_results` for the crown badges.
Club badges (Marathon finalist, PCPC team…) are created and awarded by admins in `/admin`.

### Shop (`/shop`, from your own profile)
Members spend GIT GUD points on cosmetics: **outlines** around their avatar, **name colors**, **name glows**, **icons** next
to their name, « **titles** », **avatar skins**, **banners** on their player card and collectible **badges** (about 110 items,
`src/lib/shop-catalog.ts`). The wallet is all-time GP minus what's been spent (`purchases`); the scoreboards keep counting
earned GP, so buying never lowers a rank. Items come in four rarities; some also need a **goal** first (a streak, gitguds
solved, Daily Gud solves, a rating, a level or duel wins), with a progress bar. Three items are **featured** each week at 25%
off, and holiday items are only sold on their holidays. Clicking an item tries it on in a live preview; bought items are
worn right away and can be swapped any time (`users.equipped`). They show on the profile, the scoreboards, the podium, the
top bar and in Mini Div lobbies. The shop isn't in the menus: it's the 🛒 SHOP button on your own profile.

### Joining
- **Sign in with Google**, restricted to `@std.psut.edu.jo`. Graduates/trainers: an admin adds their email to the allowlist.
- **Handle verification:** submit a compile error to a problem we pick within 10 minutes. One handle per account.
- Admins: emails in `ADMIN_EMAILS` become admins on sign-in; admins can promote others in `/admin`, or make them
  developers (system tools and feedback only).

### Look and feel
- **Top bar** (`src/lib/nav.ts`): the logo, then five sections (▶ practice, 📚 learn, 🧑‍🏫 coach, ⚔ compete, ▤ community; one ☰ menu on tablets, 768–1279px), then search, colors, help and your account (profile, settings,
  admin, log out). Dots mark what needs you: today's Daily Gud, duel challenges, a live round, a reply to your Help report.
  COACH is there for everyone signed in: Coaching, your plan, each of your trainees, and the coaching manager.
  Phones get a bottom tab bar (home, practice, coach, compete, more; learn instead of coach when signed out); MORE opens a
  sheet with every page and your account.
- **Search:** Ctrl/⌘+K (or the search button) jumps to any page or tab you can open (built with the menus in
  `src/lib/nav.ts`, so nothing is missing), a member, a problem or your IDE files. Every word you type must match.
- **PXL's tour** (`src/components/PxlTour.tsx`): for anyone who's lost, PXL walks through the real pages (home, Git gud,
  Daily Gud, Duels, Mini Div, Live, Contests, Coaching, Wrap-up, Scoreboards, Stalk, PXL IDE, profile, Settings, Help, then search
  and colors). Each step opens its page, scrolls to the part it explains (marked `data-tour="…"`, e.g. `Window`'s `tour` prop)
  and spotlights it. Signed-out visitors get only the public pages. Start it with **🗺 Tour with PXL** on the home page, Help,
  the account menu, MORE or the ☰ menu, or "tour" in Ctrl/⌘+K; first-time visitors to the home page get a one-time offer.
- **Colors:** the site follows the device until a member presses the ☾ / ☀ button, which switches between light and dark (kept in a cookie, `src/lib/theme.ts`). Colors come from the
  semantic tokens in `globals.css`, so every page follows, charts included; the IDE editor has its own syntax colors.
- **Style:** "refined retro": the pixel font for titles and numbers, a readable mono font for labels and chips, light
  window frames.
- **The PXL IDE is full screen:** a file takes the whole window. Its bar groups the file (name, language, saved) and the actions (▶ RUN, ✔ TESTS, the problem link, a FILE menu with download / share / my files, colors). The editor fills the height; beside it two tabs: **Run** (input and output) and **Tests** (one line per test; failing ones open to show input, expected and your output). Empty pages show PXL with the next step.

## Privacy rules (do not break these)

- **The Arena never connects to the PXL Reviews database, and Reviews never uses Arena logins.** Separate repos,
  Vercel projects, Neon databases, subdomains.
- The session cookie is **host-only** (no `Domain`), so it is never sent to another subdomain
  (in particular never to `reviews.psutacm.com`).
- Links to Reviews use `rel="noreferrer"`, so Reviews never learns which Arena page someone came from.
- The Arena does **not** track attendance or anything tied to lectures.
- No IP addresses are stored. Members can hide themselves from every public page.

## Tech stack

| Layer | What | Version / where |
| --- | --- | --- |
| Framework | **Next.js** (App Router, Server Components, Server Actions, `proxy.ts`) | 16.3.8 |
| UI | **React** | 19.2.8 |
| Styling | **Tailwind CSS v4** (theme tokens in `src/app/globals.css`), pixel fonts | 4.x |
| Language | **TypeScript** (strict) | 5.x |
| Database | **PostgreSQL** on **Neon** (free tier, Frankfurt), added through the Vercel Marketplace | Neon |
| DB access | **Drizzle ORM** + **postgres.js** driver; migrations with **drizzle-kit** | 0.45 / 3.4 / 0.31 |
| Validation | **zod** (server action input) | 4.x |
| Hosting | **Vercel** Hobby (free), region `fra1` (Frankfurt) | `vercel.json` |
| Login | **Google OAuth** (hand-rolled, PKCE) + signed session cookie | `src/lib/google.ts`, `src/lib/auth.ts` |
| Data source | **Codeforces API** (public + optional per-member API keys), AtCoder contest page | `src/lib/cf.ts`, `src/lib/atcoder.ts` |
| CI/CD, cron, backups | **GitHub Actions** | `.github/workflows/` |
| Tests | Node's built-in test runner via **tsx** | `npm test` |
| Local DB | **PGlite** (Postgres in WebAssembly) served on port 5434 | `npm run db:local` |

No auth framework, no UI component library, no state library: everything is plain Next.js + React.

## Architecture

```
 Browser ──► Vercel (fra1) ──► src/proxy.ts          sets a per-request CSP nonce
                 │
                 ├─► Server Components (src/app/**/page.tsx)  read the DB via src/lib/*
                 ├─► Server Actions  (src/app/**/actions.ts)   forms: duels, quests, admin…
                 └─► Route handlers  (src/app/api/*, src/app/auth/*)
                          │
                          ▼
                 src/lib/*  (business logic) ──► src/db (Drizzle) ──► Neon Postgres
                          │
                          └─► Codeforces API (one call per 2.1 s, queued)  /  atcoder.jp
```

- **Rendering.** Every page is rendered on the server per request (the layout reads the session cookie).
  Client components (`"use client"`) are only used for interactive bits: countdowns, live views, charts, forms.
  Live pages (`/live`, `/duels/<id>`, `/minidiv/<id>`) poll a JSON route every few seconds.
- **Business logic lives in `src/lib`**, not in pages. Pages and actions call into it; `src/lib/scoring.ts` is
  pure (no DB, no network) so the rules are unit-tested.
- **Auth.** `/auth/google` → Google → `/auth/google/callback` → `admit()` decides who may join (student domain,
  allowlist, or `ADMIN_EMAILS`) → `startSession()` sets an HMAC-signed, host-only, 30-day cookie
  (`userId.sessionVersion.expires.sig`). Every request re-checks the user in the DB, so bans and
  "log out everywhere" (bumping `sessionVersion`) apply immediately. Every protected page **and** every server
  action calls `requireUser()` / `requireMember()` / `requireAdmin()`.
- **Security.** Strict CSP with nonces (`src/proxy.ts`), security headers (`next.config.ts`), same-origin checks on
  POST route handlers (`src/lib/origin.ts`), members' Codeforces API keys encrypted with AES-256-GCM
  (`src/lib/crypto.ts`), `APP_SECRET` used for all signing.
- **Codeforces sync** (free-tier friendly, `src/lib/sync.ts`):

  | Trigger | What runs |
  | --- | --- |
  | Page view, data older than 15 min | Background light sync (after the response, via `after()`) |
  | GitHub Actions, asked for every 30 min (`.github/workflows/arena-sync.yml`) | `GET /api/cron/sync` (light) |
  | Vercel Cron, daily 01:00 UTC (`vercel.json`) | `GET /api/cron/sync?daily=1` (+ problemset refresh, everyone's badges) |
  | Opening a profile, or a coaching tracker (`/coach/<handle>`), older than 5 min | `POST /api/refresh/<handle>` refreshes that one member |
  | CHECK NOW on a tracker's problem set (the trainee and their coach) | The same, with `?soon=1`: at most once a minute |
  | Viewing a duel / Mini Div / `/live` | Polls the players' latest submissions (rate-limited per round) |

  A light sync makes **one** `user.info` call for everyone, then fetches new submissions only for members who were
  online on Codeforces since the last sync (or not synced for 6 h), within a 40 s budget. Calls are spaced 2.1 s
  apart (Codeforces' limit). After a sync, quests and Daily Gud solves are completed and badges re-measured.

  **GitHub doesn't keep the 30-minute schedule.** Scheduled workflows run when GitHub has capacity: between
  2026-11-10 and 2026-11-18 it ran every 4–8 hours. So a solve only shows up quickly where a page asks for it (a
  profile, a coaching tracker, CHECK NOW, or a page view starting a light sync); don't rely on the cron for speed.

  **Coached members' submissions.** While a member has a coach, the sync also stores each judged submission (verdict,
  failing test, participant type, time into the contest) in `coach_submissions`, for training rules and dashboards.
  When a pair starts, the trainee's whole history is stored once (one `user.status` call, `coaching:subs-backfill:`
  in `kv`): on the next refresh of that trainee, or by the cron (two pairs per run). Rows stay after the pair ends.
- **Locks.** Concurrent work (sync, live polling, profile refresh) is serialised with short-lived locks stored in
  the `kv` table (`tryLock` / `unlock` in `src/lib/sync.ts`), because Vercel may run several instances at once.

## Repo map

| Path | What's there |
| --- | --- |
| [`src/`](src/README.md) | All application code |
| [`src/app/`](src/app/README.md) | Pages, server actions and route handlers (Next.js App Router) — route map inside |
| [`src/app/api/`](src/app/api/README.md) | JSON / calendar / cron endpoints |
| [`src/app/auth/`](src/app/auth/README.md) | Google sign-in, dev login, logout |
| [`src/app/admin/`](src/app/admin/README.md) | The admin panel |
| [`src/lib/`](src/lib/README.md) | Business logic: sync, scoring, boards, duels, quests, badges, auth… |
| [`src/components/`](src/components/README.md) | Shared UI components (pixel windows, charts, PXL mascot…) |
| [`src/db/`](src/db/README.md) | Drizzle schema (every table) and the database client |
| `src/proxy.ts` | Runs before every page: Content-Security-Policy with a fresh nonce |
| [`drizzle/`](drizzle/README.md) | SQL migrations generated from the schema (applied by CI on deploy) |
| [`.github/workflows/`](../../.github/workflows/README.md) | CI/CD, the 30-minute sync scheduler, monthly backups |
| `vercel.json` | Region (`fra1`) and the daily Vercel Cron |
| `next.config.ts` | Security headers |
| `drizzle.config.ts` | Where drizzle-kit finds the schema, migrations and database |
| `.env.example` | Template for `.env.local` (names only; never commit real values) |
| `.vercelignore` | Files never uploaded to Vercel (local secrets, local DB) |
| `eslint.config.mjs`, `tsconfig.json`, `postcss.config.mjs` | Tooling config |
| `AGENTS.md`, `CLAUDE.md` | Notes for AI coding assistants (this Next.js version has breaking changes; read `node_modules/next/dist/docs/`) |

## Local development

Requirements: Node.js 20.9 or newer (CI and Vercel use 24) and npm.

```bash
npm install
cp .env.example .env.local        # set APP_SECRET (openssl rand -base64 32); DEV_LOGIN=1 enables a fake login
npm run db:local                  # local Postgres (PGlite) on :5434 — leave running in another terminal
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx drizzle-kit migrate
npm run dev                       # http://localhost:3000
```

In `.env.local` point `DATABASE_URL` at the local database (`postgres://postgres:postgres@localhost:5434/postgres`).
**Never point a local `.env.local` at the production database** — a dev server would sync into and write to the
live data. With `DEV_LOGIN=1` the login page offers "sign in as any email" (ignored in production).
Then open `/admin` → **Sync now** once to load the Codeforces problemset.

Checks (the same ones CI runs on every push):

```bash
npm run lint        # ESLint
npm run typecheck   # next typegen (route types) + tsc --noEmit
npm test            # scoring rules, crypto, AtCoder parser
```

## Environment variables

Set in Vercel → Project → Settings → Environment Variables (Production). Locally in `.env.local`.
Names and purpose only — values live in Vercel and in the password manager of whoever runs the chapter.

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (set automatically by the Neon integration) |
| `PREVIEW_DATABASE_URL` | for previews | Separate database for Vercel preview deployments; previews refuse to start without it, so they can never touch live data |
| `DATABASE_POOL_MAX` | no | Connections per instance (default 5 in production, 1 in dev) |
| `APP_SECRET` | yes | 32+ random characters; signs session/OAuth cookies and encrypts members' API keys. **Changing it logs everyone out and makes stored API keys unreadable** |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | yes | Google OAuth client ("PXL Arena") |
| `ADMIN_EMAILS` | yes | Comma-separated emails that become admins on sign-in (bootstrap admins) |
| `DISCORD_BOT_TOKEN` | no | The PXL Discord bot's token (Developer Portal → app → Bot). Without it nothing is posted to Discord. Set it as **sensitive** in Vercel; never commit it |
| `RESEND_API_KEY` | no | Resend API key for outbound notification emails (coaching, training, duels, broadcasts, `/help` replies). Without it, email delivery is skipped gracefully. Set it as **sensitive** in Vercel; never commit it |
| `EMAIL_FROM` | no | Sender address for notification emails (defaults to `PXL Arena <arena@psutacm.com>`) |
| `GITHUB_ISSUES_TOKEN` | no | Fine-grained GitHub token (Issues: write, this repo only) for OPEN AS GITHUB ISSUE in /admin → FEEDBACK. Without it the button is hidden. Set it as **sensitive** in Vercel; never commit it. Locally, `GITHUB_ISSUES_REPO=<owner>/<throwaway>` sends issues somewhere else |
| `CRON_SECRET` | yes | Bearer token required by `/api/cron/sync` (Vercel Cron sends it automatically; GitHub Actions has it as a secret) |
| `NEXT_PUBLIC_APP_URL` | yes | `https://arena.psutacm.com` — used for OAuth redirects and absolute links |
| `NEXT_PUBLIC_REVIEWS_URL` | no | Link to PXL Reviews (default `https://reviews.psutacm.com/`) |
| `DEV_LOGIN` | dev only | `1` enables the fake login locally; ignored in production |

`NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.

## Database & migrations

The schema is defined in TypeScript in [`src/db/schema.ts`](src/db/README.md); the SQL that creates it lives in
[`drizzle/`](drizzle/README.md). To change the database:

1. Edit `src/db/schema.ts`.
2. `npm run db:generate` — drizzle-kit writes a new `drizzle/NNNN_name.sql` (+ snapshot in `drizzle/meta/`).
   Read the SQL it produced.
3. Apply it to your local database (`DATABASE_URL=…5434… npx drizzle-kit migrate`) and test.
4. Commit the schema change **and** the generated files together, open a PR, merge.
5. On merge to `main`, CI runs `drizzle-kit migrate` against production **before** deploying the new code.

Rules:
- **Migrations must work with the code that is still live** for the minute until the deploy finishes. Add
  columns/tables (nullable or with defaults); don't rename or drop something the live code uses in the same change —
  stop using it in one deploy, drop it in a later one.
- **Never edit or delete a migration that has been merged** — production has already run it. Write a new one.
- **Size.** Neon's free plan allows 1 GB per project; past it, writes that grow the database fail. Check it in the Neon
  console (Vercel → Storage → Neon → the project's **Storage** figure) or with
  `select pg_size_pretty(pg_database_size(current_database()));`, and the biggest tables with
  `select relname, pg_size_pretty(pg_total_relation_size(relid)) from pg_statio_user_tables order by pg_total_relation_size(relid) desc limit 10;`.
  The largest growing table is `coach_submissions` (~200 bytes a row; about 25 MB for 40 coached members, ~160 MB at
  worst).
- Backups: a full `pg_dump` runs monthly (see [Scheduled jobs](#scheduled-jobs)); Neon also offers point-in-time
  restore for its history window. Take a manual backup (Actions → "Database backup" → Run workflow) before a risky
  migration.

## Making a change (CI/CD)

Everything is in [`.github/workflows/arena.yml` (repo root)](../../.github/workflows/README.md):

```
push to any branch      ->  check: npm ci, lint, typecheck, tests
merge / push to main    ->  check, then migrate the production database, then deploy to Vercel production
```

The workflow for collaborators:

1. `git checkout -b my-change` (never commit straight to `main` for anything non-trivial).
2. Make the change, run `npm run lint && npm run typecheck && npm test` locally.
3. Push the branch and open a pull request on GitHub. The **CI** check runs on the branch; fix it until it's green.
4. Get someone to review, then **merge**. CI runs again on `main`, migrates and deploys. In 2–4 minutes the change is
   live on arena.psutacm.com. If the Vercel build fails, the site keeps serving the previous version.
5. To redeploy without a code change: Actions → CI → **Run workflow** on `main`.

Why GitHub Actions and not Vercel's own Git integration: the repo is a **private repo owned by a GitHub
organization**, and Vercel's free Hobby plan can't auto-deploy those (it also blocks commits by people who
aren't on the Vercel team). The workflow uploads the code with the Vercel CLI and a token instead, so anyone with
write access to the repo can ship. Vercel still builds it with the env vars in its dashboard.

Repository secrets (GitHub → repo → Settings → Secrets and variables → Actions):

| Secret | Used by | What |
| --- | --- | --- |
| `VERCEL_TOKEN` | arena.yml | Vercel access token for the team (**expires yearly** — see hand-over) |
| `ARENA_DATABASE_URL` | arena.yml (migrations), arena-backup.yml | Production database URL |
| `ARENA_URL` | arena-sync.yml | `https://arena.psutacm.com` |
| `CRON_SECRET` | arena-sync.yml | Same value as the Vercel env var |

## Scheduled jobs

| Job | When | Where | What |
| --- | --- | --- | --- |
| Codeforces sync | every 30 min (:11 and :41) | `.github/workflows/arena-sync.yml` | Calls `/api/cron/sync` (light sync, duel/Mini Div polling, post-round sweep) |
| Daily sync | 01:00 UTC daily | `vercel.json` (Vercel Cron) | `/api/cron/sync?daily=1`: problemset refresh, everyone's badges, old live events cleanup |
| Database backup | 03:00 UTC on the 1st of each month | `.github/workflows/arena-backup.yml` | `pg_dump` stored as a workflow artifact for 90 days |

## Domain & DNS

- `psutacm.com` is registered at **Porkbun** (chapter account). DNS is managed there.
- `arena.psutacm.com` is a **CNAME** to the target Vercel shows under Project → Settings → Domains.
  Vercel issues the HTTPS certificate automatically.
- The old `pxl-arena.vercel.app` address permanently redirects (308) to `arena.psutacm.com`.
- Sister sites: `reviews.psutacm.com` (PXL Reviews), `psutacm.com` (landing page) — separate Vercel projects.
- If the domain ever changes: add it in Vercel, update `NEXT_PUBLIC_APP_URL`, the Google OAuth redirect URI, and the
  `ARENA_URL` GitHub secret, then redeploy.

## Accounts & hand-over

Everything the Arena depends on, and what the next president / technical lead must receive:

| Service | What it holds | Hand-over |
| --- | --- | --- |
| **GitHub** org `PSUT-ACM-Student-Chapter` | This repo, its secrets and Actions | Make the successor an org owner; give the tech team write access to the repo |
| **Vercel** team (project `pxl-arena`) | Hosting, env vars, domain, daily cron, logs | Invite the successor to the team as Owner; consider moving the team to a chapter-owned account |
| **Neon** (via Vercel Marketplace) | The production database | Comes with the Vercel team; check Storage → Neon |
| **Google Cloud** project | OAuth client "PXL Arena" (client id/secret, redirect URI `https://arena.psutacm.com/auth/google/callback`) | Add the successor as project Owner |
| **Porkbun** | `psutacm.com` domain + DNS | Transfer the account or add the successor; keep auto-renew on |
| Secrets | `APP_SECRET`, `CRON_SECRET`, `VERCEL_TOKEN`, DB URLs | Live in Vercel / GitHub; never in the repo or chat |

Checklist each year:
- [ ] **Renew `VERCEL_TOKEN`** before it expires (Vercel → Account Settings → Tokens → create one scoped to the
      team, then update the GitHub secret). Deploys fail with an auth error when it has expired.
- [ ] New committee members added to the GitHub org / repo and, if needed, `ADMIN_EMAILS` or `/admin`.
- [ ] Old committee members' admin flags and access removed.
- [ ] Domain auto-renew and payment method still valid at Porkbun.
- [ ] Download a fresh backup artifact and keep it somewhere safe.

## Common tasks

**Add an admin.** If they've signed in once: `/admin` → Members → **+ADMIN**. To make someone admin on their
first sign-in, add their email to `ADMIN_EMAILS` in Vercel and redeploy.

**Add a developer** (someone who maintains the site but shouldn't manage members): `/admin` → Members → **+DEV**.
They get the admin panel's OVERVIEW, SYNC & DATA (no members CSV), PXL IDE, ACTIVITY LOG and FEEDBACK, nothing else.

**Let in a non-student** (graduate, trainer, guest from another university…): `/admin` → Allowlist → add their email(s) with a type and, for guests, an end date. Need a new type? `/admin` → Member types.

**Add a club badge** (e.g. "PCPC 2026 team"): `/admin` → Club badges → create, then award by handles. No code needed.

**Add an automatic badge.** Add a family to `FAMILIES` in `src/lib/badge-catalog.ts` (id, name, icon, category,
tiers), then compute `v["<family-id>"]` in `measure()` in `src/lib/badges.ts`. It is awarded on the next sync.

**Add a page.** Create `src/app/<route>/page.tsx` (a Server Component). Call `requireUser()` / `requireMember()` at
the top if it needs sign-in, put data access in `src/lib`, wrap content in `<Window>`, and link it from the nav in
`src/app/layout.tsx`. Forms use a server action in an `actions.ts` next to the page (start it with the same
`require…()` check).

**Change scoring or rules.** Edit `src/lib/scoring.ts` and update/add tests in `src/lib/scoring.test.ts`.

**Restore a backup.** Actions → "Database backup" → pick a run → download the artifact, then
`pg_restore --clean --no-owner -d "<database url>" pxl-arena-YYYY-MM-DD.dump`. Restore into a new Neon branch
first to check it, then point `DATABASE_URL` at it or restore into production.

**Start a new season.** `/admin` → Season start (otherwise it follows the PSUT semester automatically).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| CI "deploy" step fails with an auth/token error | `VERCEL_TOKEN` expired or was revoked → create a new team token and update the secret |
| CI "Migrate the database" fails | The migration is invalid for production data; nothing was deployed and the migration was rolled back. Fix it with a new migration |
| Site live but data stale | Actions → "Codeforces sync" runs failing or disabled? Check `ARENA_URL` / `CRON_SECRET` secrets match Vercel; the daily Vercel Cron still runs regardless |
| "Codeforces didn't answer" | Codeforces is down or rate-limiting; the app retries on the next sync. Nothing to fix |
| Google sign-in error `redirect_uri_mismatch` | The OAuth client's redirect URI doesn't match the domain → add `https://<domain>/auth/google/callback` in Google Cloud |
| Sign-in says "Only @std.psut.edu.jo accounts" | Non-student email → add it to the allowlist |
| Preview deployment crashes: "PREVIEW_DATABASE_URL is not set" | Intended: previews must use their own database. Set `PREVIEW_DATABASE_URL` or don't use previews |
| Everyone got logged out | `APP_SECRET` changed (also breaks stored API keys; members reconnect them on `/me`) |
| Neon says compute hours exhausted | Free tier is 100 CU-hours/month: keep compute at the minimum size (0.25 CU) with scale-to-zero |
| Function timeouts in Vercel logs | The sync stops at its time budget and continues next run; `maxDuration` is set on cron (120 s) and refresh (60 s) routes |

Logs: Vercel → Project → Logs (runtime) and Deployments (builds); GitHub → Actions (CI, sync, backups).

## Discord (the PXL bot)

The Arena posts to the club's Discord server through the **PXL** bot (code: `src/lib/discord.ts`):

| Channel | What appears | Who can post |
| --- | --- | --- |
| `#arena-announcements` | Admin announcements (`/admin` → ANNOUNCEMENT → "Also post in #arena-announcements", optionally pinging @Arena), and Codeforces / AtCoder rounds: 📣 when announced (Codeforces doesn't publish when registration opens) a ☀ "Today's rounds" digest each morning (posted by the 04:00 Amman daily job), and 🚨 1 hour before each round (a Vercel Workflow per round sleeps until then: `src/workflows/round-reminder.ts`, free within Hobby's 50k workflow events a month). The digest and the 1-hour post can ping @Arena. Rounds starting together share a post; times show in each reader's time zone. Each round in the next 14 days is also a Discord scheduled event (server Events list); members who mark it *Interested* get Discord's own reminder when it starts. Events need the bot's Manage Events permission (re-invite it from `/admin` → DISCORD → step 2) | Only the bot and server admins; members read and react |
| `#arena-commands` | The pinned guide to every command (`/admin` → DISCORD → Publish the commands guide; pressing it again edits it in place) | Only the bot |
| `#arena` | Daily Gud drop at midnight (Amman), first bloods, weekly/monthly GIT GUD winners, finished duels, new and finished Mini Divs | Only the bot; members react and discuss in each post's thread |

- **Setup** is a step-by-step page at `/admin` → DISCORD: token check, invite link (with exactly the permissions it needs), server, a button that creates the
  `PXL ARENA` category and both channels with their permissions (run it again to repair them), which events to post, and test messages.
- **When posts go out:** with the 30-minute sync (`/api/cron/sync` calls `discordTick()`), and right away when someone records a daily solve. Every event is
  posted once (remembered in `kv` under `discord:*`); events from before Discord was connected are never posted.
- **The @Arena role** is the opt-in ping list. The daily drop (every morning, so nobody slacks), weekly/monthly winners and announcements mention it;
  each can be switched off in `/admin` → DISCORD. First bloods, duels and Mini Divs never ping. The role isn't mentionable, so only the bot can ping it.
  Members join it through Discord's *Channels & Roles* (Community servers) or an admin gives it.
- **Safety:** nothing can ever ping @everyone, users or other roles (`allowed_mentions` only ever contains @Arena), names are markdown-escaped, and Discord
  failing never breaks the Arena.
- **Slash commands** (code: `src/lib/discord-bot.ts` and, for the interactive ones, `src/lib/discord-play.ts`; endpoint
  `src/app/api/discord/interactions/route.ts`): `/gitgud` (roll / ✔ solved / reroll / abandon buttons), `/gimme` (make it my quest / another), `/duel`
  (accept / decline / cancel, pings the opponent), `/graph` (rating history, solved by difficulty, top topics or solves per week, drawn as a PNG by `/api/graph/<chart>?handle=`), `/board` (the website's four scoreboards: GIT GUD points with a `period`, Codeforces rating with season gain, streaks, duels; older board names still work), `/rank`, `/daily`, `/profile`, `/stalk` (anyone's latest or hardest solves, by rating and topic; any Codeforces handle, like the site's `/stalk`), `/contests`, `/wrapup`, `/ide` (a button to open a problem in PXL IDE), `/help` (a button to the Help page), `/link`, `/pings`. The pinned guide groups them like the site's menus (play, compete, ranks, code). Replies about yourself
  are private except gitguds and duels, which are public (only their owner can press their buttons); buttons check who presses them. Replies are sent directly when ready within ~2 s; slower ones (e.g. Codeforces lag) say "thinking…" and are edited in. They use the same functions as the website, so a gitgud or duel is the same in both places. Discord sends them, signed, to `https://arena.psutacm.com/api/discord/interactions` (the app's *Interactions
  Endpoint URL*); unsigned or forged requests are refused. Commands that read data answer "thinking…" first and edit in the reply. After changing
  `COMMANDS`, press **Register slash commands** in `/admin` → DISCORD.
- **Linking:** `/link` sends a private one-time link (15 minutes, HMAC-signed with `APP_SECRET`); opening it while signed in stores the Discord user ID in
  `users.discord_id` (`/link/discord`). Members disconnect in `/me`. `/pings` (or the button posted from `/admin`) toggles their @Arena role.
- **Coaching DMs:** members who linked Discord get a DM when they get a coaching offer, their offer is accepted,
  the other side ends their pair, or the new-semester KEEP/END question is waiting (sent once per pair per semester by the cron, `renewalDms()`).
  Trainees also hear when their coach adds problems (at most once a day per pair), and both sides when a training block
  ends (once per block, by the cron, `blockDms()`). A training rule turning FAIL for a contest DMs the trainee what
  was missing (once per pair, rule and contest, by the cron, `ruleDms()`). New feedback from the coach DMs the trainee
  (at most once a day per pair). A study session running 4 hours DMs the trainee "still there?" with an I'M STILL HERE
  button (`session:here:<id>`, once per 4-hour round, by the cron, `sessionChecks()`); no answer within an hour stops
  it at the time of the DM, and without Discord (or when the DM fails) it stops at 4 hours.
  Only an approved coach, a manager or the cron can cause a coaching DM, so no member can make the bot message people
  (starring a coach sends nothing; they see stars on `/coach`). Coaching never posts in a channel, and a failed DM
  never fails the action.
- **`DISCORD_PUBLIC_KEY`** (optional) overrides the app's public key in `discord-bot.ts`; it's public by design and only verifies Discord's signatures.
- **Ownership:** the Discord application should belong to a club account or a Discord developer team, not one person. If the token leaks: Developer Portal →
  Bot → Reset Token, then update `DISCORD_BOT_TOKEN` in Vercel and redeploy.

