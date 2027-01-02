# PXL — the PSUT ACM Student Chapter's sites

**Repo:** `PSUT-ACM-Student-Chapter/pxl` (private). Every PSUT ACM site lives here, one folder each:

| Folder | Site | What it is | Docs |
| --- | --- | --- | --- |
| [`apps/arena`](apps/arena) | https://arena.psutacm.com (staging: https://dev-arena.psutacm.com) | PXL Arena: Codeforces scoreboards, gitguds, duels, Mini Divs, tournaments, coaching, training management, event forms, notifications, the shop | [README](apps/arena/README.md) · [HANDOVER](apps/arena/HANDOVER.md) |
| [`apps/reviews`](apps/reviews) | https://reviews.psutacm.com | PXL Reviews: anonymous lecture reviews for trainers & committee | [README](apps/reviews/README.md) |
| [`apps/site`](apps/site) | https://psutacm.com | The chapter's landing page: story, committees, contests | [README](apps/site/README.md) |
| [`apps/ide`](apps/ide) | https://ide.psutacm.com | PXL IDE: an open online compiler (Python in-browser via Pyodide; C++/Java on Arena's `pxl-worker` fleet with optional Piston fallback) | [README](apps/ide/README.md) |
| [`apps/extension`](apps/extension) | — | Chrome extension: opens a Codeforces problem in PXL IDE with all its sample tests | [README](apps/extension/README.md) |
| [`apps/worker`](apps/worker) | — | Zero-Docker Go `pxl-worker` sandbox binary for PXL Native ICPC Judging & IDE execution | [README](apps/worker/README.md) |
| [`packages/pxl-ui`](packages/pxl-ui) | — | `@pxl/ui` — shared Calm Retro UI primitives & design tokens across all web apps | [README](packages/pxl-ui/README.md) |
| [`packages/pxl-policy`](packages/pxl-policy) | — | `@pxl/policy` — zero-dependency cross-app policy engine, feature/role catalog, and HMAC-signed SSO & snapshot tokens (Arena, Reviews, IDE) | [README](packages/pxl-policy/README.md) |
| [`packages/pxl-ide-protocol`](packages/pxl-ide-protocol) | — | `@pxl/ide-protocol` — shared zero-dependency Arena ↔ IDE wire contracts, languages, limits, and judge diff helpers | [README](packages/pxl-ide-protocol/README.md) |
| [`infra/`](infra) | — | Coolify VPS deployment guide, Slim LAN Arena kit, `pxl-worker` installers, and optional DOMjudge/PC²/Piston backup stacks | [DEPLOY](infra/DEPLOY.md) · [NATIVE JUDGING GUIDE](infra/NATIVE_JUDGING_GUIDE.md) |

Each app is a separate Next.js (`output: "standalone"`) project with its own `package.json`, lockfile, `Dockerfile`, `/api/health` probe, and Coolify application. Arena (`arena_prod`, `arena_dev`), Reviews (`reviews_prod`), and IDE (`ide_prod`) each have their own PostgreSQL 16 database on the VPS's internal Docker network — they never share a database or browser session cookies. Cross-app permissions and feature flags are authored once in Arena's Policy Control Plane and distributed to Reviews and IDE over signed, cached HTTP snapshots (`@pxl/policy`), while Arena ↔ IDE HTTP contracts are enforced at compile time via `@pxl/ide-protocol`. Until 2026-11 the web apps were four separate repos (`pxl-arena`, `pxl-reviews`, `psutacm-site`, `pxl-ide`); their full history is here under each folder, and they now run self-hosted on our VPS via **Coolify**.

## Architecture & VPS Hosting

All four web apps and their backing services run on a single VPS managed by **Coolify** (Traefik reverse proxy + automatic HTTPS + Docker):

- **5 Coolify apps:** `arena-prod`, `arena-dev`, `reviews`, `site`, `ide` (each built from its `Dockerfile` with **Auto Deploy OFF**).
- **2 internal services (never exposed publicly):** `pxl-postgres` (PostgreSQL 16) and `pxl-piston` (optional self-hosted Piston fallback sandbox for C++, Java, and Python execution alongside the primary `pxl-worker` fleet).
- **Central Policy Control Plane (`@pxl/policy`):** Arena is the single source of truth for chapter roles, capabilities, and feature switches across `arena.*`, `reviews.*`, and `ide.*`. Reviews stays resilient across Arena restarts via a 3-tier cache (in-memory → Postgres `policy_sync_cache` → local fallback) fed by best-effort push + ETag pull, while student `/r/[code]` reviews remain 100% anonymous. PXL IDE consumes zero-PII ETag/HMAC public snapshots (`?app=ide`) on both `server.mjs` and the browser with offline fallback.
- **Zero-downtime startup migrations:** Arena and Reviews run `scripts/migrate.mjs` (Drizzle migrations guarded by a Postgres advisory lock) when the container boots, before `server.js` starts listening. If a migration fails, the container exits before `/api/health` passes and Traefik keeps serving the previous healthy container.
- **Scheduled jobs:** Coolify Scheduled Tasks on `arena-prod` run the 30-minute Codeforces sync, daily 01:00 UTC full sync, and 5-minute 1-hour round reminders.

See [`infra/DEPLOY.md`](infra/DEPLOY.md) for the complete Coolify setup, environment variables (including `PXL_SSO_SECRET` and policy sync overrides), scheduled tasks, and worker/Piston setup.

## Which folder do I need?

- **Full local setup & seeding guide:** see [`LOCAL_DEV.md`](LOCAL_DEV.md) (includes `APP_SECRET`, PGlite, `npm run db:seed`, and in-app test accounts).
- Work inside the app's folder: `cd apps/arena && npm install && npm run dev` (each README has the full setup).
- Arena and Reviews run locally against **PGlite** (no Docker needed: port 5434 for Arena, 5433 for Reviews), require a 32+ char `APP_SECRET` in `.env.local`, and include `npm run db:seed` for local demo data. They never connect to production.
- The standalone IDE runs Python in-browser via Pyodide and sends C++/Java to the Arena's `/api/ide/public-run`: to try C++/Java locally, run `apps/arena` too (see `apps/ide/README.md`).
- Small text or data edits (a committee photo, a typo): press `.` on github.com to edit in the browser and open a PR.

## Making a change (CI/CD)

Branch → PR → CI passes → merge (only when the person you're working for says so). GitHub Actions acts as the deploy gatekeeper in [`.github/workflows/`](.github/workflows/README.md):

- **Reviews, Site, IDE:** merging to `main` runs `lint`, `typecheck`, and `test`, then triggers that app's Coolify deploy webhook (only for apps whose folder changed).
- **Arena (`dev` → daily `prod`):** merging to `main` touching `apps/arena` deploys immediately to **`dev-arena.psutacm.com`**. Once daily at **12:00 UTC (15:00 Amman)** — or on demand via `workflow_dispatch` — [`arena-prod.yml`](.github/workflows/arena-prod.yml) promotes the exact healthy commit live on `dev-arena` (`/api/health`), runs a full build, fast-forwards `arena-prod` to that commit, triggers Coolify to deploy **`arena.psutacm.com`**, and waits for the rollout to go live.

The rules everyone follows are in [`CLAUDE.md`](CLAUDE.md); each app's `CLAUDE.md` adds its own.

## To-do

Issues, labels (`feature`, `bug`, `polish`, `good first task`, `idea`) and the PXL Roadmap board under the org's
**Projects** tab.
