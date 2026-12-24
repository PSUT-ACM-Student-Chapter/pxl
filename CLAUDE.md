# Working in the PXL repo (all PSUT ACM sites)

Rules every committee member (and every Claude session) follows, for every app. Each app's own `CLAUDE.md`
(`apps/*/CLAUDE.md`) adds what's specific to it; read it before changing that app.

## Where things are
- `apps/arena` (arena.psutacm.com), `apps/reviews` (reviews.psutacm.com), `apps/site` (psutacm.com),
  `apps/ide` (ide.psutacm.com), plus `packages/pxl-ui` (`@pxl/ui`, shared Calm Retro UI primitives & design tokens),
  `packages/pxl-policy` (`@pxl/policy`, shared policy engine, cross-app catalog & HMAC SSO/snapshot tokens),
  `packages/pxl-ide-protocol` (`@pxl/ide-protocol`, shared Arena ↔ IDE wire contracts, languages, limits & comparison helpers),
  and `apps/worker` (zero-Docker Go `pxl-worker` judging & IDE runner binary).
  Each web app is its own Next.js project: run `npm` commands **inside its folder**; run `go test ./...` inside `apps/worker`.
- CI and deploys: `.github/workflows/<app>.yml` (plus `arena-prod`, `arena-sync`, `worker.yml`).

## Architecture
Four separate Next.js 16 / React 19 apps self-hosted on Coolify, sharing `packages/pxl-ui` (`@pxl/ui`), `packages/pxl-policy` (`@pxl/policy`), and (between Arena and IDE) `packages/pxl-ide-protocol` (`@pxl/ide-protocol`), plus a horizontally scalable Go `pxl-worker` fleet.
The web apps share no database or host cookies; every cross-app link is HTTP:
- **Central Policy Control Plane (`@pxl/policy`):** Arena authors roles, capabilities, and `arena.*` / `reviews.*` / `ide.*` feature switches, serves signed ETag snapshots at `GET /api/policy/snapshot?app=reviews|ide`, and pushes best-effort invalidation hints to Reviews (`POST /api/policy/sync`). Reviews caches snapshots in memory + Postgres (`policy_sync_cache`) with offline fallback (while student `/r/[code]` stays 100% anonymous); IDE caches zero-PII public snapshots on both `server.mjs` and the browser.
- **Arena ↔ IDE (`@pxl/ide-protocol`):** IDE runs code on Arena's `/api/ide/public-run`, syncs signed-in cloud workspaces (`/api/ide/workspace`), and integrates Contest Mode (`/api/ide/contest/*`) and the ICPC Contest Cockpit (`/api/icpc/[slug]/*`).
- **Site ↔ Arena:** `psutacm.com` reads Arena's contest calendar (`/api/contests.ics`).

- **Arena** (~35k+ lines, the big one): Postgres via Drizzle (`src/db/schema.ts`, migrations in `drizzle/`).
  - `src/lib/` holds the logic, one module per job (its README lists them):
    - `sync.ts`: Codeforces data in.
    - `kv.ts`: the `kv` table for settings, caches, "posted once" markers and locks.
    - `scoring.ts`: pure rules and Amman time.
    - `filters.ts`: who is public, which problems count.
    - `discord*.ts`: the PXL bot.
    - `policy.ts`, `policy-sync*.ts`, `ide-policy.ts`: central `@pxl/policy` control plane, versioned snapshot publishing (`?app=reviews|ide`), Reviews push sync, and IDE feature/capability evaluation.
    - `ide.ts` (re-exporting `@pxl/ide-protocol/ide`), `ide-runner.ts`, `ide-workspace.ts`, `ide-contest*.ts`: code execution behind `ide.psutacm.com`'s `/api/ide/public-run` (routes to native `pxl-worker` fleet by default; optional Piston fallback via `IDE_RUNNER_URL` or `IDE_NATIVE_WORKER_POOL=0`), cloud workspaces, and Contest Mode.
    - `icpc-native-*.ts`, `icpc-worker-scheduler.ts`, `icpc-cluster-sync*.ts`, `cas*.ts`, `lan-profile.ts`: PXL Native Judging Platform (default engine for new ICPC contests), content-addressable storage (CAS) + 4-level Merkle DAG, live Manual↔Auto switching, Shadow Testcase Impact Preview, Slim LAN profile (`ARENA_PROFILE=lan-contest`), and multi-node HLC/Merkle cluster sync. DOMjudge and PC² remain isolated optional backups.
    - `boards.ts`, `badges.ts`, `duels.ts`, `minidiv.ts`, `training.ts`, `shop.ts`: the rest.
  - Pages live in `src/app/`; shared UI in `src/components/`. That includes `Tabs`, `Window` and `Flash`/`FormResult`,
    plus `format.ts` for the Amman date formatters.
  - Background work: Coolify Scheduled Tasks on `arena-prod` call `/api/cron/sync` (every 30 min, plus daily at 01:00 UTC
    with `?daily=1`) and `/api/cron/reminders` (every 5 min for 1-hour round reminders and tournament slots).
- **Worker (`apps/worker`)**: single-binary Go 1.24 judging & IDE runner using `ioi/isolate`, local CAS cache, PCH/compile caching, and outbound HTTPS claim/heartbeat/result loops (zero Docker, zero Tailscale required).
- **Reviews**: Postgres via Drizzle. Anonymous lecture reviews, a trainer portal, an admin dashboard, resilient Arena policy sync (`policy_sync_cache`), and comment moderation (`src/lib/moderation*.ts`).
- **Site**: static. Content is data in `src/data/`.
- **IDE**: custom Node + Next.js server (`server.mjs`) with Yjs collaborative rooms (`/r/[id]` backed by Postgres `ide_rooms`), browser-local files (with optional signed-in Arena cloud sync), `#hash` share links, Contest Mode & ICPC Cockpit, and resilient central `@pxl/policy` gating (`server/policy.mjs`, `src/lib/policy.ts`).

## Build, run, test
- Full local setup & seeding guide: [`LOCAL_DEV.md`](LOCAL_DEV.md).
- In each app: `npm ci`, then `npm run dev` / `npm run build` / `npm run lint` / `npm run typecheck` / `npm test`.
  - The site has no `npm test`.
  - Unit tests are `src/lib/*.test.ts` plus each app's consumed shared package tests (`packages/pxl-policy/src/*.test.ts`, `packages/pxl-ide-protocol/src/*.test.ts`) via `tsx --preserve-symlinks --test`.
- Arena and Reviews run locally on PGlite, never production.
  - **Don't forget `APP_SECRET`** (32+ random chars, e.g. `openssl rand -base64 32`) in `.env.local` for both Arena and Reviews — otherwise auth/cookies/crypto throw `APP_SECRET must be set (32+ chars)`.
  - Arena: `npm run db:local` (port 5434), `npm run db:migrate`, then `npm run db:seed` (`-- --reset` to wipe & re-seed). Set `DEV_LOGIN=1` and `ADMIN_EMAILS=admin@seed.local`; `IDE_LOCAL_RUNNER=1` runs IDE code on your machine.
  - Reviews: `npm run db:local` (port 5433), `npm run db:migrate`, then `npm run db:seed` (`-- --reset` to wipe & re-seed). Set `DATABASE_POOL_MAX=1` and `ADMIN_PASSWORD` if bootstrapping manually.
  - Both apps also have in-app ephemeral test accounts (`/admin?section=test-accounts` in Arena, `/admin/test-accounts` in Reviews) for role/sandbox testing.
- To try the IDE end to end, run the Arena too and start the IDE with
  `NEXT_PUBLIC_RUN_URL=http://localhost:<arena port>/api/ide/public-run`.
- Arena characterization tests: `src/lib/characterization/` pins down behavior of kv/locks, `visibleMember` and the
  Discord helpers. They need a migrated local PGlite and the react-server condition, so `npm test` skips them:
  `DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/*.test.ts`

## Branch → PR → merge (merging is deploying)
- Never commit or push to `main`. One branch per change, named after it. A change that spans apps (e.g. the IDE and
  the Arena's run endpoint) goes in **one** PR.
- After the checks and the ponytail review below (started by the person you're working for), open a PR with what changed and how you tested it. Wait for every triggered check to pass.
- **Merge only when the person you're working for says "merge".** Use a merge commit (`gh pr merge --merge`).
- A merge to `main` deploys each app whose folder changed (migrations first for Arena and Reviews). Never deploy by
  hand, and never push to `main` to "just fix" something. After merging, watch those runs until `deploy` succeeds.

## Before every PR (in each app you touched)
- `npm run lint`, `npm run typecheck`, `npm test` (the site has no tests). Try it locally; say what you checked.
- Then **stop and wait for the person you're working for to start the ponytail review** of the branch
  (`/ponytail:ponytail-review` in Claude Code). Claude never starts it on its own, and never opens a PR or merges
  before that person says the review is done. Then fix its "must fix" findings (or say in the PR why not), rerun
  the checks, and put the verdict and what you fixed in the PR.

## Safety
- Never point a local copy at a production database (see each app's README for the local PGlite setup).
- Anything that deletes data: take a manual backup in Coolify (`pxl-postgres` → Backups → **Backup Now**) first and
  say so in the PR. Migrations are additive while old code is live; never edit merged ones.
- Secrets never go in code, commits, PRs or chat. Set them with `gh secret set NAME` (it prompts) or in Coolify.
- Commit as your GitHub account (`<id>+<login>@users.noreply.github.com`).
- Every site is an archive (semesters, committees, results): never delete past data to "clean up".

## Conventions
- Match the surrounding code: comment density, naming, plain-English UI text.
- Shared pieces are still copied between apps: the PXL mascot (Arena, Reviews, site, IDE), the styles, and the holiday
  effects in `look-fx` (`ide.ts` and Arena ↔ IDE wire types now live in `packages/pxl-ide-protocol`).
  Change every copy, or move it into a shared package first.
- Pick work from the issues / PXL Roadmap board and write `Closes #N` in the PR.

## Working notes (specs, plans, scratch): never committed
- Specs, plans, notes, checklists and anything else written *for* a feature go in `.scratch/` at the repo root
  (e.g. `.scratch/gitgud-versions.md`). Git ignores it, so it stays on your machine. Never put them in an app folder.
- `.gitignore` also blocks `SPEC.md`, `SPEC-*.md`, `PLAN.md` and `PLAN-*.md` anywhere, as a backstop. Throwaway *scripts* still go in
  `.tmp-test/` inside the app (so `@/` resolves), and are deleted afterwards.
- What lasts goes where people already look: the PR description (what, why, thought process, how to check), the
  READMEs, the `CLAUDE.md` files, or `infra/DEPLOY.md`. Don't add new top-level .md files for one feature.

## Don't "simplify" these: they handle real bugs or edge cases
Arena, Discord (`src/lib/discord.ts`):
- **Mini Div posts are claimed once per Mini Div** in `kv`. An insert that conflicts claims nothing.
  - Why: a millisecond time cursor kept re-announcing the newest Mini Div, because Postgres stores microseconds.
    The legacy cursor (+1 ms) and the old key name `discord:minidiv-reminded:` are kept on purpose.
  - Source: PR #81 (`c36e3fb`).
- **Only Mini Divs still in the lobby, with a future start, are announced.** The tick can run up to 30 minutes late.
  Source: PR #73 (`9040dc3`, `873fcc6`).
- **Mini Div post times are written out as `<t:…:D> at <t:…:T>`**, with seconds. Source: PR #76 (`459be14`).
- **`once()` sets its key before posting**, so a failed post is skipped, never repeated.
  - First runs prime silently (`discord:contests-primed`, `discord:results:init`), so switching Discord on doesn't
    flood the channels.
- **The bot answers interactions directly, and only falls back to a deferred edit when slow.** Before this, replies
  got stuck on "thinking". Source: PR #13 (`95d0741`).
- **Discord and some client components build Codeforces links as `/problemset/problem/…`**, while `cf.problemUrl`
  also handles gyms (contest ids ≥ 100000). Unifying them changes links, so decide that on purpose (refactor audit,
  2026-11).

Arena, time and data:
- **The morning digest's "today" is today's Amman date, not the next 24 hours** (`todaysRounds`). Source: PR #61
  (`3efaa59`).
- **Daily Gud rounds before `DAILY_MIDNIGHT_FROM` keep their 08:00 start**, so old results don't change. Source:
  PR #14 (`86f9eb3`).
- **Raw `sql` takes ISO strings with `::timestamptz`, never `Date`.** Times are Amman time (`scoring.ts`).
- **`recordTries` runs before solves are stored**, and skips submissions it already counted. Source: PR #74
  (`fd46664`).
- **Gitgud BY LETTER skips combined Div. 1 + Div. 2 rounds**: their D is far harder. Source: PR #69 (`f2c144f`).
- **The Upsolve retry list is cached in `kv` and streamed in `<Suspense>`.** Every Codeforces call waits in one
  2-second queue. Source: PR #46 (`7254c2f`).

Arena, UI:
- **`.chip` is unlayered CSS and beats Tailwind backgrounds**: use badge classes for colored labels. Source: PR #60
  (`8b8659c`).
- **The dark-mode colors appear twice in `globals.css` on purpose**: once for the dark button, once inside
  `@media (prefers-color-scheme)` for "follow device". CSS can't share one block between the two.
- **A field that stretches in a wrapping row gets `min-w-48 flex-1`, not `min-w-0 flex-1`**: `min-w-0` let the goal
  box shrink to ~33 px on phones, and Gboard then saved the text reversed ("Tessst" → "tssseT").
- **React lint rules**: no `Date.now()` in render (use `serverNow()`), and set state in effects inside a `setTimeout`
  (see PR #44, `0ea1887`).

Reviews:
- **Anonymity**: no names, emails, IPs or exact times with a review; comments in random order (`stats.ts`).
- **The comment filter (`moderation.ts`) is tuned against evasion and covered by stress tests**: change it only
  with new tests. Sources: `d367ea1`, `2862c38`.
- **Never more reviews than attendees** (`3ec92d2`), and the review window is a fixed 30 minutes (`8bb11e8`).
- **React 19 clears forms after an action**: forms that must keep their values use `useKeptForm`.

IDE:
- **`lightningcss` is pinned to 1.32 in `overrides`**: 1.33's native module doesn't load.
- **The strict CSP allows only the Arena's run endpoint**, and nothing about visitors is stored on a server.
