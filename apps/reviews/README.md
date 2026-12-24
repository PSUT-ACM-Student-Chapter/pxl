# PXL Reviews — ACM PSUT Anonymous Lecture Reviews

**Live:** https://reviews.psutacm.com · **Monorepo:** `PSUT-ACM-Student-Chapter/pxl` (`apps/reviews`)

Anonymous feedback for the **PSUT ACM Student Chapter** problem-solving trainings.
After each lecture the trainer shows a short code / QR; students rate the session in under a minute,
and the committee gets real per-trainer statistics. Everything can be downloaded as a spreadsheet (CSV).

It is one of four chapter apps in this monorepo, each with its own Coolify app, `Dockerfile`, and (where needed) separate PostgreSQL database on the VPS:

| App | URL | Folder |
| --- | --- | --- |
| Landing page | https://psutacm.com | `apps/site` |
| PXL Arena (Codeforces leaderboards, duels, coaching, training) | https://arena.psutacm.com | `apps/arena` |
| **PXL Reviews** (this app) | https://reviews.psutacm.com | `apps/reviews` |
| PXL IDE (online compiler) | https://ide.psutacm.com | `apps/ide` |

The apps never share a database or logins (see [Anonymity](#anonymity--what-is-and-isnt-stored)).

**New here?** Read [How it works](#how-it-works), then [Local development](#local-development), then
[Making a change](#making-a-change-branch--pr--merge). Handing the chapter over? Go to
[Accounts & hand-over](#accounts--hand-over-checklist).

---

## Contents

- [How it works](#how-it-works) — roles, the review flow, moderation, anti-abuse, anonymity
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Repository map](#repository-map)
- [Local development](#local-development)
- [Environment variables](#environment-variables)
- [Database & migrations](#database--migrations)
- [Making a change: branch → PR → merge](#making-a-change-branch--pr--merge)
- [CI & deployment](#ci--deployment)
- [Backups](#backups)
- [Domain & DNS](#domain--dns)
- [Accounts & hand-over checklist](#accounts--hand-over-checklist)
- [How-tos](#how-tos)
- [Troubleshooting](#troubleshooting)

---

## How it works

```
 Student ──(live code / QR)──▶ /r/CODE ──▶ review saved in Postgres (anonymous)
                                               │
 Trainer ──▶ /trainer  (own lectures, stats, comments, ⇩ CSV)
                                               │
 Committee ──▶ /admin  (all trainers & lectures, moderation, activity log, ⇩ CSV)
```

**Rated per lecture (1–5):** clarity, pace, interactivity, overall. Students also give perceived
difficulty (too easy / just right / too hard) and two **required** comments ("what was nice",
"what could be better"; a short sentence each, 10+ characters), so every review gives the trainer something to act on.

A typical lecture:

1. At the **end** of the session the trainer (or an admin) creates the lecture: title, level, date and
   the **number of students in the room** (required — it is also the review cap).
2. They press **▶ PRESENT**: the projector shows a code + QR that change every 30 seconds.
3. Students scan the QR or type the code at https://reviews.psutacm.com, rate, and submit.
4. Reviews close automatically 30 minutes after the lecture was created.
5. The trainer sees averages, the difficulty split, a lecture-to-lecture progress chart and the
   (moderated) comments. Admins see everything.

The UI follows the chapter's Instagram look: ACM blue + navy, halftone sky backgrounds, notebook paper,
checkerboard strips, pixel fonts, and **PXL** — the beige retro computer with the green CRT face — drawn as
pixel art in [`src/components/Pxl.tsx`](src/components/Pxl.tsx).

### Who can see what

| Role | Logs in at | Can |
| --- | --- | --- |
| **Student** | nothing (live code / QR) | Submit one anonymous review per lecture |
| **Trainer** | `/trainer/login` (email + password) | See **only their own** stats, lectures and comments; create lectures, show the live code, set attendance, close/reopen reviews, report a comment. Can delete a lecture only if it has no reviews. |
| **Admin** (committee) | `/admin/login` (own email + password) | Everything: all trainers, any lecture, trainer and admin accounts, comment moderation, deleting reviews, activity log, exports |

**Giving a trainer access:** Admin → trainer → *Access* panel → enter their email → **Create invite link**
→ send them the link (valid 7 days, works once). They choose a password and land in their portal.
The same button issues a new link if they forget their password. **Revoke access** (or unchecking
*Active trainer*) logs them out everywhere immediately.

**Admin accounts:** the very first time, `/admin/login` shows a one-time setup form: enter the shared
`ADMIN_PASSWORD` plus your own name, email and password. After that, the shared password stops working
and every committee member has their own login: *Admins* → **Create invite link** (also used for
password resets), and **Remove** logs them out everywhere. You can't remove yourself.

**Activity log** (`/admin/log`, plus *Recent activity* on each trainer's page): every admin and trainer
action, such as logins, lectures created/closed/reopened/deleted, attendance changes, comment
moderation and reports, review deletions, account changes, and CSV downloads, with who did it and when.
It can be filtered by person and type. Student reviews are never logged and no IP addresses are stored.

Passwords are hashed with scrypt; only an HMAC of invite tokens is stored. Every server action
re-checks that the caller is an admin or the trainer who owns the lecture.

### Trainer progress

Each trainer page has a **PROGRESS.DAT** chart: one dot per reviewed lecture (oldest left) for the chosen
question, and a verdict — *improving*, *holding steady* or *dipping* — that compares the review-weighted
average of the first lectures with the latest ones (up to 3 each, after at least 4 rated lectures; a
change of 0.2 or more counts). The admin dashboard shows the same idea as a small sparkline per trainer.
Logic: [`src/lib/trend.ts`](src/lib/trend.ts) (unit-tested).

### Offensive comments

| Layer | What happens |
| --- | --- |
| **Auto-filter** | Comments with offensive words (English, Arabic, Franco/Arabizi; handles `f.u.c.k`, `fuuuck`, lookalike letters, diacritics, و/ال prefixes) are **held**: the trainer never sees them. The student isn't told and their ratings still count. Matcher: `src/lib/moderation.ts`; word lists: `src/lib/moderation-words.ts`. |
| **Report button** | Trainers can ⚑ report any comment; it disappears from their view immediately. |
| **Admin inbox** | `/admin/moderation`, with a red badge and a dashboard alert when anything is waiting. **Approve** shows it to the trainer; **Keep hidden** hides it for good. Admins can also **delete** a review entirely (spam, trolling). |

### Keeping reviews honest

| Protection | How it works |
| --- | --- |
| **Live rotating code** | The projector (`…/lectures/<id>/present`) shows a code + QR that change every 30 s (the previous code is still accepted, so each lasts up to ~1 minute). Entering it gives that browser a 45-minute pass for the lecture. A forwarded link or an old code does nothing. |
| **Auto-close** | Reviews close automatically **30 minutes** after a lecture is created, so create it at the end of the session. Trainers and admins can close early, or reopen for another 30 minutes. |
| **Review cap = attendance** | The head count is **required** when creating a lecture, and the live code/QR doesn't appear (or work) without it. Once a lecture has as many reviews as students, further reviews are refused (checked inside a locked transaction, so simultaneous submits can't overshoot). Attendance can't be set below the reviews already received. Every turned-away review is counted and shown to admins, so a count set too low (to block reviews) stands out. |
| **Rate limiting** | Caps per network on reviews, wrong codes and failed logins. The key is `HMAC(secret, network + time window)`: no IP is stored, and rows expire with the window. |
| **One review per browser** | A signed anonymous cookie blocks repeat reviews; the page and a pop-up tell the student. |

> Campus Wi-Fi usually puts a whole room behind one public IP, so the per-network review limit is
> deliberately generous (120 / 10 min). Tune it with `RATE_LIMIT_REVIEWS`.

### Anonymity — what is and isn't stored

| Stored | Not stored |
| --- | --- |
| Ratings, difficulty, the two comments | Names, emails, student IDs, logins |
| The day the review was submitted (no time) | IP addresses, user agents, exact timestamps |
| Short-lived hashed rate-limit counters (deleted after 10–15 min) | Which network a review came from |
| `HMAC(secret, random-browser-id + lecture)` — only to block double-submits | Anything linking two reviews by the same student |

- Comments and CSV rows are shown in **random order** so position can't be matched to who left first.
- Duplicate protection is per browser: clearing cookies / another device allows a second review.
  The lecture code (only given out in the room) is what keeps outsiders out.
- The public explanation for students is the `/privacy` page — keep it in sync if any of this changes.

**Rules for anyone changing the code:** never add student logins, never store IPs or exact review times,
never log student reviews in the activity log, and never connect this app to the Arena's database.

---

## Tech stack

| Layer | What | Version (package.json) |
| --- | --- | --- |
| Framework | **Next.js** App Router (`output: "standalone"`), Server Components, Server Actions | 16.5.0 |
| UI | **React** + **`@pxl/ui`** Calm Retro primitives + **Tailwind CSS** v4 (`@pxl/ui/tokens.css` & `src/app/globals.css`) | 19.2.8 / 4 |
| Database | **PostgreSQL 16** (`pxl-postgres` on the VPS's internal Docker network), via **Drizzle ORM** and `postgres` (postgres.js) | drizzle-orm 0.45, drizzle-kit 0.31, postgres 3.4 |
| Validation | **zod** | 4 |
| Comment filter | **obscenity** (English dataset) + our own Arabic/Franco matcher | 0.4 |
| QR codes | **qrcode** (rendered as SVG on the server) | 1.5 |
| Local database | **PGlite** (Postgres compiled to WebAssembly — no Docker needed) | 0.5 |
| Tests | Node's built-in test runner via **tsx** | — |
| Hosting | Self-hosted on VPS via **Coolify** (`Dockerfile`, `/api/health`) | Node 24 |
| CI/CD | **GitHub Actions** (`.github/workflows/reviews.yml`) → Coolify webhook | — |
| Domain | `psutacm.com` at **Porkbun** (HTTPS via Coolify's Traefik proxy) | — |

---

## Architecture

There is no separate backend: everything runs inside the Next.js standalone container on the VPS.

- **Pages** are React Server Components in `src/app/`. They query the database directly through
  `src/lib/*` helpers (with `unstable_cache` / `revalidateTag` in `src/lib/cache.ts`) and render HTML on the server.
  Only interactive pieces (forms, the live code, progress & attendance charts, seasonal effects) are client components (`"use client"`).
- **Mutations** are **Server Actions** (`src/app/actions.ts`, `src/app/lecture-actions.ts`,
  `src/app/admin/actions.ts`, `src/app/admin/test-actions.ts`, `src/app/trainer/actions.ts`). A Server Action is a public POST endpoint,
  so **every action checks permissions itself** (`requireAdmin`, `requireTrainer`, `requireLectureScope`)
  — never rely on the page or layout having checked.
- **Route Handlers**: `/j/<code>` (where the projector QR points), `/export` (CSV downloads, with optional `?semester=<slug>`),
  `/api/policy/sync` (receives HMAC-authenticated push invalidation hints from Arena), and `/api/health` (container readiness check).
- **Central Policy Control Plane (`@pxl/policy`):** When `PXL_SSO_SECRET` is configured (unless `POLICY_SYNC_MODE=local`), Reviews stays in sync with Arena's central role & feature policy via a 3-tier resilient cache (in-memory → Postgres `policy_sync_cache` → local DB fallback) using best-effort push (`/api/policy/sync`) + ETag pull (`GET arena/api/policy/snapshot?app=reviews`). Central principals fail closed while local break-glass admins remain usable, and **student `/r/[code]` reviews never depend on Arena logins or share identity**. Admins can view sync status and trigger a manual **Sync now** at `/admin/policy`.
- **Auth** (`src/lib/auth.ts`): admins and trainers have email + password accounts (plus optional Arena SSO handoff for staff). A session is a signed
  cookie (`acm_admin`, 12 h / `acm_trainer`, 7 days) containing the account id and a `session_version`;
  bumping the version in the database logs that person out everywhere. Invite links carry a random token
  of which only an HMAC is stored.
- **Students** never log in. Entering the live code sets a signed 45-minute pass cookie (`acm_pass`) for
  that lecture; a random anonymous id cookie (`acm_anon`) is used only to block double reviews.
- **Live codes** (`src/lib/live-code.ts`) are not stored: they are an HMAC of the lecture id and the
  current 30-second window. `liveCodeBatch` pre-generates 30 codes (15 minutes) so `LiveCode.tsx` rotates QR codes
  locally and only requests a fresh batch when needed.
- **Admin vs trainer views share components.** Lecture pages, the trainer dashboard and the projector
  view live in `src/components/portal/` and take a `portal` prop (`"admin"` or `"trainer"`) that decides
  links and which login is required (`src/lib/access.ts`).
- **Admin panel tabs:** `▣ DASHBOARD` (alerts, `SemesterNav`, weekly & per-semester `AttendanceChart`, trainers table,
  `SemesterForms`), `⚑ NEEDS REVIEW` (`/admin/moderation`), `☰ ACTIVITY LOG` (`/admin/log`), `☺ ADMINS` (`/admin/admins`),
  `⚙ POLICY` (`/admin/policy`), and `🧪 TEST ACCOUNTS` (`/admin/test-accounts`).
- **Ephemeral sandboxed test accounts (`/admin/test-accounts`):** Admins can generate temporary test admins or
  trainers seeded with sample lectures and reviews, switch into them with one click (`TestModeBanner` at the top to
  return), and inspect intercepted production mutations in `test_reactions` without polluting real data.
- **Secrets:** `APP_SECRET` keys every HMAC (cookies, invite tokens, live codes, submission keys,
  rate-limit buckets). Changing it logs everyone out, invalidates open invite links and live codes, and
  lets a browser review an already-reviewed lecture again — only rotate it if it leaked.

Data model (`src/db/schema.ts`):

```
semesters 1──* lectures 1──* reviews     admins             audit_log (who did what)
trainers  1──* lectures                  rate_limits        (hashed, short-lived counters)
                                         policy_sync_cache  (last verified Arena policy snapshot)
                                         test_reactions     (sandboxed test-admin side effects)
```

---

## Repository map

| Path | What it is |
| --- | --- |
| [`src/`](src/README.md) | All application code |
| [`src/app/`](src/app/README.md) | Routes (pages, layouts, route handlers incl. `/api/health`, `/api/policy/sync`) and Server Actions |
| [`src/app/admin/`](src/app/admin/README.md) | Committee panel, admin login, admin invites, policy sync status, test accounts, admin actions |
| [`src/app/trainer/`](src/app/trainer/README.md) | Trainer portal, trainer login, trainer actions |
| [`src/components/`](src/components/README.md) | Shared UI (PXL mascot, windows, buttons, meters, `AttendanceChart`, `SemesterNav`, `TestModeBanner`, `LookFx`) |
| [`src/components/portal/`](src/components/portal/README.md) | Screens shared by the admin panel and the trainer portal |
| [`src/lib/`](src/lib/README.md) | Business logic: auth, access checks, policy sync, stats, cache, semesters, trend, moderation, CSV, rate limits, test accounts |
| [`src/db/`](src/db/README.md) | Drizzle schema (the source of truth for tables) and the database client |
| [`drizzle/`](drizzle/README.md) | Generated SQL migrations — committed, applied on container startup by `scripts/migrate.mjs` |
| `scripts/migrate.mjs` | Startup migration runner guarded by a Postgres advisory lock |
| `Dockerfile`, `.dockerignore` | Multi-stage Node 24 standalone image for Coolify (`node scripts/migrate.mjs && exec node server.js`) |
| [`.github/workflows/`](../../.github/workflows/README.md) | CI + Coolify deploy webhook |
| `public/` | Static files served as-is (currently empty; the site icons live in `src/app/`) |
| `drizzle.config.ts` | drizzle-kit settings (schema path, migrations folder, `DATABASE_URL`) |
| `next.config.ts` | Standalone output and `allowedDevOrigins` for testing on a phone |
| `.env.example` | Template for `.env.local` (names only, no real values) |
| `eslint.config.mjs`, `tsconfig.json`, `postcss.config.mjs` | Lint, TypeScript and Tailwind/PostCSS config |
| `AGENTS.md`, `CLAUDE.md` | Notes for AI coding assistants |

---

## Local development

See [`LOCAL_DEV.md`](../../LOCAL_DEV.md) for the full monorepo local setup & seeding guide. Requirements: Node.js 22+ (CI and Docker use 24) and npm.

```bash
cd apps/reviews
npm install
cp .env.example .env.local      # set APP_SECRET (32+ chars), ADMIN_PASSWORD, and local DATABASE_URL
npm run db:local                # terminal 1: local Postgres (PGlite) on :5433, no Docker needed
npm run db:migrate              # create the tables in the local database
npm run db:seed                 # optional: seed demo admin, trainers, lectures, reviews & moderation queue
npm run dev                     # terminal 2: http://localhost:3000
```

- `APP_SECRET`: **required** random 32+ character string (`openssl rand -base64 32`) — throws `APP_SECRET must be set (32+ chars)` if missing or short.
- `DATABASE_URL` for the local database: `postgres://postgres:postgres@localhost:5433/postgres`.
- **Never point local development at production.** Always use the local PGlite URL on port 5433 (`npm run db:seed` refuses non-local hosts).
- After `npm run db:seed`, sign in at `/admin/login` with `admin@seed.local` / `seed-admin-pass` (or `/trainer/login` with `trainer@seed.local` / `seed-trainer-pass`), or use code `SEED01` for an open demo lecture. Re-run with `npm run db:seed -- --reset` to wipe & re-seed, or use `/admin/test-accounts` for ephemeral sandboxed accounts. Without seeding, visit `/admin/login` for the one-time setup form (uses `ADMIN_PASSWORD`).
- To test from a phone on the same Wi-Fi, put your LAN IP in `allowedDevOrigins` in `next.config.ts` and open the
  admin page via that IP, so the QR points at your machine.
- The local PGlite server mixes up replies across connections, so local dev uses a pool of 1
  (`DATABASE_POOL_MAX`). That's expected.

Useful scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates Next's route types, then `tsc --noEmit` |
| `npm test` | Unit tests in `src/lib/*.test.ts` + shared `packages/pxl-policy/src/*.test.ts` |
| `npm run db:local` | Local Postgres (PGlite) on port 5433, data kept in `.pglite/` |
| `npm run db:generate` | Create a migration from changes to `src/db/schema.ts` |
| `npm run db:migrate` | Apply pending migrations to `DATABASE_URL` |
| `npm run db:studio` | Browse the database in the browser (Drizzle Studio) |
| `npm run build` | Production build |

Run `npm run lint && npm run typecheck && npm test` before pushing — CI runs exactly these.

---

## Environment variables

Set in Coolify → project `pxl` → app `reviews` → Environment Variables (and in `.env.local` for local development).
Values are secrets; never commit them. See [`infra/DEPLOY.md`](../../infra/DEPLOY.md) for the full VPS setup.

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string (`postgres://reviews_prod:<pass>@<postgres-host>:5432/reviews_prod` on the internal Docker network). |
| `APP_SECRET` | yes | 32+ random characters; key for every HMAC (see [Architecture](#architecture)). |
| `ADMIN_PASSWORD` | first setup | Shared password for creating the very first admin account. Ignored once an admin exists. |
| `NEXT_PUBLIC_APP_URL` | yes in prod | `https://reviews.psutacm.com` — used to build QR and invite links. **Mark as Build Variable in Coolify.** |
| `PXL_SSO_SECRET` | for central sync | Shared 32+ char HMAC secret matching Arena's `PXL_SSO_SECRET` (enables staff Arena SSO and central `@pxl/policy` sync). |
| `NEXT_PUBLIC_ARENA_URL` | — | Arena base URL (defaults to `https://arena.psutacm.com`). |
| `ARENA_POLICY_SNAPSHOT_URL` | — | Override pull URL for central policy snapshots (recommended internal Docker URL: `http://pxl-arena-prod:3000/api/policy/snapshot?app=reviews`). |
| `POLICY_SYNC_MODE` | — | Set to `local` to bypass central Arena sync and evaluate purely from Reviews' local DB. |
| `DATABASE_POOL_MAX` | — | Connections per container (default 5 in production, 1 locally; set `10` on VPS). |
| `APP_ENV` / `PREVIEW_DATABASE_URL` | for previews | When `APP_ENV=preview`, forces `PREVIEW_DATABASE_URL` so previews can never touch live data. |
| `SKIP_MIGRATIONS` | — | Set to `1` to skip `scripts/migrate.mjs` on container startup. |
| `RATE_LIMIT_REVIEWS` | — | Reviews per network per 10 min (default 120). |
| `RATE_LIMIT_BAD_CODES` | — | Wrong codes per network per 10 min (default 40). |
| `RATE_LIMIT_BAD_LOGINS` | — | Failed logins per network per 15 min (default 10). |
| `CODE_ROTATE_SECONDS` | — | How often the live code changes (default 30). |

GitHub repository secrets (Settings → Secrets and variables → Actions):

| Name | Used by | Purpose |
| --- | --- | --- |
| `COOLIFY_TOKEN` | `reviews.yml` | Coolify API token (`deploy` permission), shared by all apps. |
| `COOLIFY_REVIEWS_WEBHOOK` | `reviews.yml` | Deploy webhook URL for the `reviews` Coolify app. |

---

## Database & migrations

`src/db/schema.ts` is the source of truth. The SQL files in `drizzle/` are generated from it and applied
in order; the database records which ones ran (`drizzle.__drizzle_migrations`).

To change the database:

1. Edit `src/db/schema.ts`.
2. `npm run db:generate` → a new `drizzle/NNNN_*.sql` file (+ `drizzle/meta/` snapshot). Give it a
   descriptive name if you like (`npx drizzle-kit generate --name add_x`), read the SQL, and check it is
   what you meant.
3. `npm run db:migrate` against your **local** database and test.
4. Commit the schema change and the generated files together, open a PR.
5. On merge to `main`, Coolify builds the new container and runs `node scripts/migrate.mjs` (guarded by a Postgres
   advisory lock) on startup **before** `server.js` starts listening.

Rules:

- **Never edit or delete a migration that has been merged** — production already ran it. Fix mistakes
  with a new migration.
- **Keep migrations backwards compatible**: the old container keeps serving traffic while the new container boots.
  Add columns/tables (nullable or with a default) freely; to rename or drop something, first ship code
  that no longer uses it, then remove it in a later PR.
- If a migration fails, the new container exits before `/api/health` passes and Traefik keeps serving the previous
  healthy container with zero downtime.

---

## Making a change: branch → PR → merge

Anyone in the GitHub organization with write access to `pxl` can ship a change:

```bash
git switch main && git pull
git switch -c my-change          # work on a branch, never directly on main
cd apps/reviews
# …edit, then check locally:
npm run lint && npm run typecheck && npm test
git push -u origin my-change     # open a PR; CI checks the branch
```

Open a pull request on GitHub. The **reviews / check** result shows on the PR; fix anything red. When it's
green and someone has looked at it, **merge** — that's all. Merging to `main` triggers Coolify to build, migrate on
startup, and roll out https://reviews.psutacm.com within a few minutes (watch it under the repo's **Actions** tab and
Coolify's deployment logs).

---

## CI & deployment

`.github/workflows/reviews.yml` (repo root) runs on every PR and push to `main` touching `apps/reviews/**`:

| Job | When | Steps |
| --- | --- | --- |
| `check` | every PR / push to `main` | `npm ci` → `npm run lint` → `npm run typecheck` → `npm test` |
| `deploy` | push/merge to `main`, after `check` passes | POSTs to `COOLIFY_REVIEWS_WEBHOOK` with `COOLIFY_TOKEN` |

Coolify has **Auto Deploy OFF**, so GitHub Actions gates every release. When triggered, Coolify builds
`apps/reviews/Dockerfile`, runs `scripts/migrate.mjs` on boot, verifies `/api/health`, and swaps Traefik traffic
with zero downtime.

The **Run workflow** button (Actions → reviews) on `main` redeploys by hand. Rolling back: pick the previous
deployment in Coolify (then revert the bad commit on `main`).

---

## Backups

- **VPS / Coolify:** Configure scheduled PostgreSQL backups directly on `pxl-postgres` in Coolify to a private S3/R2
  bucket (see [`infra/DEPLOY.md`](../../infra/DEPLOY.md)). Never upload dumps as GitHub Actions artifacts.
- **Restore:** `pg_restore --clean --no-owner -d "<database url>" acm-reviews-YYYY-MM-DD.dump`.
- The dump contains trainer/admin emails and password hashes, so only trusted maintainers should have access to it.

---

## Domain & DNS

- `psutacm.com` is registered at **Porkbun**. DNS for this app points `reviews.psutacm.com` to the VPS IP.
- Coolify's Traefik proxy issues and renews the Let's Encrypt HTTPS certificate automatically.
- If the domain ever changes: update it in Coolify, update `NEXT_PUBLIC_APP_URL` (Build Variable), and redeploy.

---

## Accounts & hand-over checklist

Everything the app depends on, and what the next technical lead needs access to:

| Service | What lives there | Hand-over |
| --- | --- | --- |
| **GitHub** org `PSUT-ACM-Student-Chapter` | The `pxl` monorepo, Actions, secrets | Add the new committee to the org and give them write (and one person admin) on the repo |
| **VPS & Coolify** (project `pxl`, app `reviews` + `pxl-postgres`) | Hosting, env vars, domains, PostgreSQL 16 database, logs, backups | Give the new lead Coolify admin access and VPS SSH access |
| **Porkbun** | `psutacm.com` registration and DNS (shared by all four apps) | Make sure auto-renew is on and the account is chapter-owned, with 2FA |

Each year:

- [ ] Verify `COOLIFY_TOKEN` and webhooks are working in GitHub Actions secrets.
- [ ] Add the new committee as **admins** in the app (Admins → invite) and remove people who left.
- [ ] Deactivate trainers who stopped training (don't delete them — their history stays in the stats).
- [ ] Check the domain renewal date at Porkbun and VPS billing/renewal.
- [ ] Verify a fresh database backup can be restored.

---

## How-tos

**Add a committee admin** — `/admin/admins` → name + email → **Create invite link** → send them the link
(7 days, one use). Same form with an existing email = password reset.

**Add a trainer** — `/admin` → *+ ADD TRAINER* → open the trainer → *Access* → their email → **Create
invite link** → send it. Unchecking *Active trainer* blocks their login without losing their data.

**Run a lecture** — at the end of the session: trainer portal (or admin → trainer) → *New lecture* →
title, level, date, students in the room → **▶ PRESENT** on the projector. Reviews close after 30 min;
**Reopen** gives another 30.

**Start a new semester / training season** — the site is an archive of semesters: every lecture belongs
to the semester it was made in. `/admin` → *Semesters archive* → **▶ Start the next semester** → name it
(e.g. Spring 2027), pick the start date, untick the trainers who aren't continuing (they're deactivated,
their history stays), confirm. The old semester stays one click away in the **SEMESTER** tabs on the admin
dashboard and on each trainer's page (theirs too), with its stats, attendance plot and ⇩ CSV. Then add the
new trainers. Re-activating a trainer later keeps all their past semesters.

**Test safely without touching real data** — `/admin/test-accounts` → spin up a temporary test admin or trainer with
seeded lectures and reviews, switch into it with one click, and return via the top banner.

**Export data** — every view has **⇩ CSV** (see table below).

**Change the offensive-word lists** — edit `src/lib/moderation-words.ts` (instructions at the top of the
file), run `npm test` (it checks thousands of disguised spellings and a corpus of clean feedback with
"trap" words), open a PR.

**Add or change a rating question** — schema change (`src/db/schema.ts` column on `reviews`) + migration,
then `CRITERIA` in `src/lib/criteria.ts`, `ReviewInput` in `src/app/actions.ts`, and the CSV columns
follow automatically. Old reviews will have no value for a new question, so make the column nullable.

**Restore a backup** — see [Backups](#backups).

### Exporting reviews

| Where | What you get |
| --- | --- |
| Admin dashboard → *Download CSV* (current semester) | That semester's reviews from every trainer (`?semester=<slug>`) |
| Admin dashboard → *EVERY SEMESTER* | Every review from every trainer across all semesters |
| Admin → a trainer → *Download CSV* | That trainer's reviews (filtered by selected semester or all) |
| Trainer portal → *Download CSV* | The trainer's own reviews only |
| Any lecture page → *CSV* | That lecture's reviews |

Rows contain only ratings, difficulty, comments and the lecture's details, shuffled within each lecture.
Comments that are held or hidden show as "(under committee review)" / "(hidden by admin)" in a trainer's
export. Cells that start with `=`, `+`, `-` or `@` are escaped so a comment can never run as a
spreadsheet formula. Downloads are recorded in the activity log.

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| CI **check** is red | Open the run (Actions tab) and read the failing step. Run the same commands locally: `npm run lint && npm run typecheck && npm test`. |
| CI deploy fails calling Coolify webhook | Check `COOLIFY_TOKEN` and `COOLIFY_REVIEWS_WEBHOOK` in GitHub Actions secrets. |
| Container fails on startup / `/api/health` never passes | Check Coolify container logs — `scripts/migrate.mjs` likely failed on a migration or Postgres is unreachable on the Docker network. Previous healthy container stays live. |
| Site shows the old version after a merge | Check the Actions run finished, then check Coolify → `reviews` → Deployments for build or healthcheck errors. |
| `PREVIEW_DATABASE_URL is not set` | `APP_ENV=preview` is set without `PREVIEW_DATABASE_URL`. |
| `APP_SECRET must be set (32+ chars)` | Missing or too short in the Coolify environment variables. |
| Students: "That code isn't valid" | Codes change every 30 s — type the one on screen now. Also check the lecture has an attendance count and is still open (auto-closes after 30 min; reopen it). |
| Students: "already has as many reviews as there were students present" | The attendance count is too low — raise it on the lecture page. |
| Students: "Too many reviews from this network" | Many students behind one Wi-Fi IP; wait 10 min or raise `RATE_LIMIT_REVIEWS`. |
| A trainer can't log in | Check they are *Active* and have a password (Access panel says ACTIVE); otherwise send a new invite link. Too many failed attempts locks the network for 15 min. |
| Lost every admin account | While no *active* admin exists, `/admin/login` shows the first-time setup form again (needs `ADMIN_PASSWORD` in Coolify). Use an email that isn't already in the `admins` table. If admins exist but nobody can log in, another admin can send a reset link from *Admins*. |
| Local dev errors connecting to the database | Is `npm run db:local` running? Is `DATABASE_URL` pointing at `localhost:5433`? |
