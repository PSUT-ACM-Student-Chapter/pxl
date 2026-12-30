# Local Development & Data Seeding

This guide covers running every app in the `pxl` monorepo locally, setting required secrets like **`APP_SECRET`**, and seeding realistic local data so you can test changes without an empty database.

> **Safety rule:** Never point a local `.env.local` at a production or staging database. Arena (`:5434`) and Reviews (`:5433`) both run locally on **PGlite** (no Docker required), and `npm run db:seed` refuses to run against any non-local host.

## Prerequisites

- **Node.js 22+** (CI and Docker use **Node 24**) and **npm**. Note: running `apps/ide` on Node 21 or older fails on `@tailwindcss/node` ESM `require()`; switch to Node 22/24 (e.g. `nvm use 24`).
- Run all `npm` commands **inside the app's folder** (`apps/arena`, `apps/reviews`, `apps/ide`, or `apps/site`).
- **Always sync with the latest `origin/main` before running or testing locally:**
  ```bash
  git fetch origin main
  git log --oneline HEAD..origin/main   # if non-empty, merge or rebase origin/main first!
  ```
  Then ensure `apps/arena/.env.local` has a 32+ char `APP_SECRET` + `DEV_LOGIN=1` + `ADMIN_EMAILS=admin@seed.local`, and run `npm run db:migrate && npm run db:seed` against local PGlite (`:5434`).
- **Make sure you're running the current `HEAD` (and a free port):** always start `npm run dev` from the **current worktree's `HEAD`** (check `git log -1 --oneline HEAD` vs `origin/main` so you aren't testing a branch created from a stale local `main`).

### Running multiple worktrees or tests in parallel

When another worktree or test is already running locally, keep each copy isolated instead of stopping or overwriting the other one:

- **App ports:** check what's already listening (`ss -tlnp | grep ':30'`) and pass an unused port (`npm run dev -- -p 3005`), then open that exact port.
- **Database (PGlite):** if you're testing read-only or compatible changes, you can reuse the already-running PGlite on `:5434` (Arena) / `:5433` (Reviews). If your branch adds migrations, seeds, or destructive changes, start an isolated PGlite instance on a separate port and data dir:
  ```bash
  npx pglite-server --db=.pglite-alt --port=5435 --max-connections=10
  ```
  and point `DATABASE_URL=postgres://postgres:postgres@localhost:5435/postgres` in that worktree's `.env.local`.
- **Sign-ins & cookies:** browsers share cookies across different ports on `localhost`. If two worktrees have different `APP_SECRET` values or you're signed in as different users, they will log each other out — open the second app in an **incognito window / separate browser profile** (or use `http://127.0.0.1:<port>` vs `http://localhost:<port>`).
- **Cross-app URLs:** when testing Arena + IDE or OAuth/redirects on a non-default port, point `NEXT_PUBLIC_APP_URL` / `NEXT_PUBLIC_RUN_URL` at that specific port (e.g. `http://localhost:3005`).

---

## Don't forget `APP_SECRET`

Both **PXL Arena** and **PXL Reviews** require `APP_SECRET` to be set to **at least 32 characters**. If it is missing or too short, sign-in, cookies, and API routes will throw:

```text
Error: APP_SECRET must be set (32+ chars)
```

Generate a random local secret with either command:

```bash
openssl rand -base64 32
# or (works everywhere Node is installed):
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Put that value in `apps/arena/.env.local` and/or `apps/reviews/.env.local`. Locally it only signs your local session cookies, live codes, and encrypted test keys — changing it just logs out your local browser.

---

## 1. PXL Arena (`apps/arena`)

### 1-Command Quickstart (Recommended)

```bash
cd apps/arena
npm ci
npm run dev:up
```

`npm run dev:up` does the entire local setup safely in one terminal:
1. Auto-creates `apps/arena/.env.local` (if missing) with a random 32-byte `APP_SECRET`, local PGlite `DATABASE_URL` (`:5434`), `DEV_LOGIN=1`, `ADMIN_EMAILS=admin@seed.local`, and `IDE_LOCAL_RUNNER=1`.
2. **Refuses to touch any non-local `DATABASE_URL`, non-local `PGHOST`/`PGHOSTADDR`, `APP_ENV=preview`, or `NODE_ENV=production`.**
3. Starts local PGlite (or reuses an already-listening local Postgres/PGlite), runs `db:migrate`, seeds demo data on first boot (`db:seed`, or re-runs idempotent `db:seed` when reusing an external local Postgres unless `--no-seed` is passed), and starts `next dev` with clean Ctrl+C shutdown.
4. Extra flags: pass `--seed` to re-run `db:seed`, `--no-seed` to skip seeding, or any `next dev` flags like `npm run dev:up -- -p 3005`.

Open `http://localhost:3000/login` and sign in as `admin@seed.local`.

### Manual setup (optional)

If you prefer running `.env.local` and PGlite in separate terminals, create `apps/arena/.env.local` (starting from `.env.example`):

```dotenv
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres
APP_SECRET=<paste 32+ char value from openssl rand -base64 32>
DEV_LOGIN=1
ADMIN_EMAILS=admin@seed.local
IDE_LOCAL_RUNNER=1
```

| Variable | Why you need it locally |
| --- | --- |
| `DATABASE_URL` | Points at local PGlite on port `5434` (never prod/staging). |
| `APP_SECRET` | **Required (32+ chars).** Signs session/OAuth cookies and encrypts CF API keys. |
| `DEV_LOGIN=1` | Enables "sign in as any email" on `/login` without needing Google OAuth credentials (ignored in production). |
| `ADMIN_EMAILS` | Grants admin on sign-in for listed emails (e.g. `admin@seed.local` or your own test email). |
| `IDE_LOCAL_RUNNER=1` | Optional: lets `/ide` compile and run C++/Java/Python directly on your machine without Piston (ignored in production). |

Start the local database, run migrations, seed demo data, and start Next.js:

```bash
# Terminal 1 — local Postgres (PGlite) on :5434 (keep running)
npm run db:local

# Terminal 2 — migrate, seed, and start the dev server
npm run db:migrate
npm run db:seed
npm run dev                  # http://localhost:3000
```

### Seeding & generating test data in Arena

You have three ways to populate local data depending on what you are testing:

1. **CLI seed script (`npm run db:seed`)** — best for testing public pages, leaderboards, duels, Daily Gud, HIIT, training, and tournaments immediately:
   - Seeds fixture problems, 6 verified public members across ratings (920–2040) and batches (2022–2025), solves, rating curves, badges, solved & active GIT GUD quests, today's & yesterday's Daily Gud, a finished duel + a pending duel challenge, upcoming contests, Beginner/Intermediate lectures & homework, an active HIIT campaign (`Seed HIIT 2026`), and a knockout tournament open for registration.
   - Sign in at `/login` (with `DEV_LOGIN=1`) using any seeded email:
     - `admin@seed.local` — Admin + Dev + Committee (`pxl_admin`, rating 1720)
     - `trainer@seed.local` — Trainer + Committee (`pxl_trainer`, rating 2040)
     - `sara@seed.local`, `omar@seed.local`, `lina@seed.local`, `zaid@seed.local` — Students across ratings
   - Idempotent (safe to re-run). To wipe seeded `@seed.local` data and regenerate fresh timestamps:
     ```bash
     npm run db:seed -- --reset
     ```
2. **In-app Ephemeral Test Accounts (`/admin?section=test-accounts`)** — best for testing specific user states, onboarding, coaching workspaces, or intercepted side effects:
   - Sign in as an admin (`admin@seed.local`), open `/admin?section=test-accounts`, pick one of the 6 presets (or custom builder), and click to impersonate.
   - Creates isolated companion accounts (coach/trainee/opponent) and logs intercepted Discord/email/GitHub/admin side effects in the `TestModeBanner` drawer without touching public boards.
3. **Live Codeforces problemset (optional):** open `/admin` → **Sync now** once if you want the full live Codeforces problemset cached in your local DB.

### Arena checks

```bash
npm run lint
npm run typecheck
npm test

# Characterization tests (require local PGlite running & migrated on :5434):
DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts
```

---

## 2. PXL Reviews (`apps/reviews`)

### Quickstart

```bash
cd apps/reviews
npm install
```

Create `apps/reviews/.env.local` (starting from `.env.example`):

```dotenv
DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres
DATABASE_POOL_MAX=1
APP_SECRET=<paste 32+ char value from openssl rand -base64 32>
ADMIN_PASSWORD=local-setup-password
```

| Variable | Why you need it locally |
| --- | --- |
| `DATABASE_URL` | Points at local PGlite on port `5433`. |
| `DATABASE_POOL_MAX=1` | Keeps PGlite on a single connection so replies don't interleave. |
| `APP_SECRET` | **Required (32+ chars).** Signs sessions, live codes, and anonymous submission keys. |
| `ADMIN_PASSWORD` | Only used for the one-time `/admin/login` bootstrap if you don't run `npm run db:seed`. |

Start the local database, migrate, seed, and run:

```bash
# Terminal 1 — local Postgres (PGlite) on :5433 (keep running)
npm run db:local

# Terminal 2 — migrate, seed, and start the dev server
npm run db:migrate
npm run db:seed
npm run dev                  # http://localhost:3000
```

### Seeding & generating test data in Reviews

1. **CLI seed script (`npm run db:seed`)**:
   - Seeds a ready-to-use admin, 3 active trainers, 6 lectures across `level_0`–`level_2` (including 4 past lectures for `PROGRESS.DAT` trend charts and 1 open demo lecture), ~27 anonymous reviews, and 2 held comments (`filter` + `report`) so `/admin/moderation` is ready to test.
   - Local logins created by the seed script:
     - **Admin (`/admin/login`):** `admin@seed.local` / `seed-admin-pass`
     - **Trainer (`/trainer/login`):** `trainer@seed.local` / `seed-trainer-pass`
     - **Open student lecture code:** `SEED01` (open for 60 minutes)
   - Re-run anytime; use `npm run db:seed -- --reset` to wipe & regenerate seeded records.
2. **In-app Ephemeral Test Accounts (`/admin/test-accounts`)**:
   - Spin up temporary test admins or trainers with configurable score profiles (`high`, `low`, `mixed`), switch into them with one click, and inspect intercepted mutations in `test_reactions`.

### Reviews checks

```bash
npm run lint
npm run typecheck
npm test
```

---

## 3. PXL IDE (`apps/ide`)

No database and no `APP_SECRET` required:

```bash
cd apps/ide
npm install
npm run dev                  # http://localhost:3000 (Python runs in-browser via Pyodide)
```

To test **C++ / Java** (and central IDE policy sync) against a local Arena instead of production `arena.psutacm.com`:

```bash
# Terminal 1 (apps/arena)
IDE_LOCAL_RUNNER=1 npm run dev -- -p 3100

# Terminal 2 (apps/ide)
NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run npm run dev
```

### Testing Cross-App Policy Sync Locally (Arena → Reviews & IDE)

By default, Reviews works completely standalone without Arena (`PXL_SSO_SECRET` unset or `POLICY_SYNC_MODE=local`), and IDE falls back to open defaults if Arena is unreachable. To test live policy sync end to end across local servers:

1. Generate one shared secret (`openssl rand -base64 32`) and set **`PXL_SSO_SECRET=<shared-secret>`** in `apps/arena/.env.local`, `apps/reviews/.env.local`, and (optionally) `apps/ide`'s shell env.
2. Start **Arena** on `:3100` with `REVIEWS_POLICY_SYNC_URL=http://localhost:3101/api/policy/sync` so policy saves in `/admin?section=policy` push immediately to Reviews.
3. Start **Reviews** on `:3101` with `ARENA_POLICY_SNAPSHOT_URL=http://localhost:3100/api/policy/snapshot?app=reviews` (and `NEXT_PUBLIC_ARENA_URL=http://localhost:3100`). Check `/admin/policy` in Reviews to inspect sync health and trigger a manual **Sync now**.
4. Start **IDE** on `:3000` with `NEXT_PUBLIC_RUN_URL=http://localhost:3100/api/ide/public-run` (its server automatically resolves `http://localhost:3100/api/policy/snapshot?app=ide`, or override with `IDE_POLICY_SNAPSHOT_URL`). Toggle any `ide.*` feature in Arena `/admin?section=policy` → **IDE** tab to see live gating in ~30 seconds.

---

## 4. Chapter Landing Page (`apps/site`)

Static site — no database, no login, no `APP_SECRET`:

```bash
cd apps/site
npm install
npm run dev                  # http://localhost:3000
```

---

## 5. PXL Native Worker (`apps/worker`) & Slim LAN Mode

The native ICPC judging & IDE runner binary (`pxl-worker`) is written in Go 1.24 (zero Docker required). Full architecture, design decisions, and contest-day commands live in [`infra/NATIVE_JUDGING_GUIDE.md`](infra/NATIVE_JUDGING_GUIDE.md).

### Build, calibrate, and join a local Arena
1. Start local Arena (`apps/arena` on `:3000`), sign in as `admin@seed.local`, create a contest at `/icpc`, and mint a worker token in **Admin Studio → Judge Workers & Queue** (use **Global (unscoped)** if you also want it to serve `apps/ide` runs).
2. Build and run the worker:
```bash
cd apps/worker
go build -o bin/pxl-worker ./cmd/pxl-worker
./bin/pxl-worker calibrate

# Use --isolation process on dev laptops without ioi/isolate; use auto/isolate on Linux/WSL2
PXL_WORKER_TOKEN="pxl_wrk_<token>" ./bin/pxl-worker join \
  --arenas "http://localhost:3000" \
  --name "local-dev-worker" \
  --pool "reference" \
  --slots 2 \
  --cas-dir "/tmp/pxl-worker-cas" \
  --isolation "process"
```

### Worker checks
```bash
cd apps/worker
go vet ./...
go test -race ./...
go build ./cmd/pxl-worker
```

### Test Slim LAN Mode (`ARENA_PROFILE=lan-contest`) locally
```bash
cd apps/arena
ARENA_PROFILE=lan-contest LAN_CONTEST_SLUG=<contest-slug> npm run dev -- -p 3002
```
Non-contest routes (`/duels`, `/shop`, `/wrapped`, `/forms`, etc.) immediately return `404`, and `/` redirects to `/icpc/<contest-slug>`.

---

## Resetting a local database completely

If you want a 100% clean slate (not just re-seeding `@seed.local` rows):

1. Stop `npm run db:local` (Ctrl+C).
2. Delete the local PGlite folder inside that app: `rm -rf .pglite`.
3. Restart `npm run db:local`, then run `npm run db:migrate && npm run db:seed`.

## Common gotchas

| Error / symptom | Fix |
| --- | --- |
| `Error: APP_SECRET must be set (32+ chars)` | Add a 32+ character `APP_SECRET` to `.env.local` (see top of this guide) and restart `npm run dev`. |
| Can't sign in on Arena `/login` | Make sure `DEV_LOGIN=1` is in `apps/arena/.env.local` and restart `npm run dev`. |
| Signed in on Arena, but `/admin` says forbidden | Add your login email to `ADMIN_EMAILS` in `apps/arena/.env.local` (or sign in as `admin@seed.local` after `npm run db:seed`). |
| `npm run db:seed` refuses to run | `DATABASE_URL` must point to `localhost` / `127.0.0.1` / `::1` and `NODE_ENV` must not be `production`. |
| Port `5434` / `5433` already in use | Another `npm run db:local` process is already running — reuse it or stop the old terminal. |
| `http://localhost:3000` shows an old version of the app | Either another worktree's dev server is already listening on `:3000` (so `next dev` bumped to `:3001` — open the port `next dev` printed, or pass `-p <port>`), or your worktree's `HEAD` was branched from a stale local `main` (check `git log -1 --oneline HEAD` vs `origin/main` and rebase/fast-forward if needed). |
