# Self-Hosting PXL on Coolify (VPS)

This repo deploys as 5 Coolify applications (`arena-prod`, `arena-dev`, `reviews`, `site`, `ide`) plus 2 internal services (**PostgreSQL 16** and **Piston**).

## Why this deployment architecture?

1. **Prebuilt Docker images via GitHub Actions + GHCR:** GitHub Actions builds `linux/amd64` Next.js standalone images (`output: "standalone"`) with BuildKit cache and pushes them to `ghcr.io`. Coolify simply pulls the prebuilt image and swaps containers — keeping VPS CPU usage near zero during deploys.
2. **Container-startup migrations (`scripts/migrate.mjs` with Postgres advisory lock):** Postgres stays 100% private on the internal Docker network (never exposed to the public internet). If a migration fails, the new container exits before `/api/health` passes and Traefik keeps serving the previous healthy container with zero downtime.
3. **GitHub Actions as the deploy gatekeeper:** Turn **Auto Deploy OFF** on every Coolify app. GitHub Actions runs `lint`, `typecheck`, and tests first, builds & pushes the image to GHCR, then triggers Coolify’s deploy webhook.
4. **Arena `dev` → daily `prod` promotion:** Every merge to `main` touching `apps/arena` builds `ghcr.io/<owner>/pxl-arena:dev` and deploys immediately to `dev.arena.psutacm.com`. Once daily at 01:00 UTC / 04:00 Amman (`.github/workflows/arena-prod.yml`), GitHub Actions checks `dev.arena`'s `/api/health`, builds `ghcr.io/<owner>/pxl-arena:prod`, advances the `arena-prod` branch to the tested commit, and triggers Coolify to pull & deploy `arena-prod`.

---

## 1. Coolify Apps Setup

Create one Coolify project (`pxl`) and add these resources on the **same Docker network** (replace `<owner>` with your lowercase GitHub org/username):

| Coolify Resource | Type | Image / Source | Domain | Auto Deploy | Healthcheck Path |
| --- | --- | --- | --- | --- | --- |
| `pxl-postgres` | PostgreSQL 16 | — | *(internal only)* | — | — |
| `pxl-piston` | Docker Compose | `infra/piston/docker-compose.yml` | *(internal only)* | — | — |
| `arena-dev` | Docker Image | `ghcr.io/<owner>/pxl-arena:dev` | `https://dev.arena.psutacm.com` | **OFF** | `/api/health` |
| `arena-prod` | Docker Image | `ghcr.io/<owner>/pxl-arena:prod` | `https://arena.psutacm.com` | **OFF** | `/api/health` |
| `reviews` | Docker Image | `ghcr.io/<owner>/pxl-reviews:latest` | `https://reviews.psutacm.com` | **OFF** | `/api/health` |
| `site` | Docker Image | `ghcr.io/<owner>/pxl-site:latest` | `https://psutacm.com` | **OFF** | `/api/health` |
| `ide` | Docker Image | `ghcr.io/<owner>/pxl-ide:latest` | `https://ide.psutacm.com` | **OFF** | `/api/health` |

> **Important:**
> - In Coolify, enable **Connect to Predefined Network** on all apps so `arena-dev`, `arena-prod`, and `reviews` can reach `pxl-postgres` and `pxl-piston` by container/service hostname without exposing ports publicly.
> - **GHCR pull access:** Make the 5 packages public in GitHub (**Packages → Package settings → Change visibility → Public** — images contain no secrets, only public `NEXT_PUBLIC_*` URLs), **or** log in once on the VPS with a classic PAT (`read:packages`): `echo "<PAT>" | docker login ghcr.io -u <username> --password-stdin`.

---

## 2. Key Environment Variables

All `NEXT_PUBLIC_*` build-time variables are passed by GitHub Actions during image build; Coolify only needs **runtime** environment variables:

### `arena-prod` & `arena-dev`
* `DATABASE_URL` — `postgres://arena_prod:<pass>@<postgres-host>:5432/arena_prod` (use `arena_dev` on `arena-dev`)
* `DATABASE_POOL_MAX` — `15`
* `IDE_RUNNER_URL` — `http://pxl-piston:2000`
* `APP_SECRET` — **keep identical to Vercel on `arena-prod`**; generate a **new** one for `arena-dev`
* `NEXT_PUBLIC_APP_URL` — `https://arena.psutacm.com` (or `https://dev.arena.psutacm.com` on `arena-dev`)
* `NEXT_PUBLIC_REVIEWS_URL` — `https://reviews.psutacm.com`
* `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `CRON_SECRET`
* `ALLOWLIST_ONLY` — set to `1` on **`arena-dev` only** so only admins and `/admin → ALLOWLIST` emails can sign in (leave unset on `arena-prod`)
* `DISCORD_BOT_TOKEN` — live PXL bot on `arena-prod`; separate **PXL Dev** test bot on `arena-dev`

### `reviews`
* `DATABASE_URL` — `postgres://reviews_prod:<pass>@<postgres-host>:5432/reviews_prod`
* `DATABASE_POOL_MAX` — `10`
* `NEXT_PUBLIC_APP_URL` — `https://reviews.psutacm.com`
* Plus existing Reviews secrets (`APP_SECRET`, `ADMIN_PASSWORD`, etc.)

### `ide`
* *(No runtime secrets needed; `NEXT_PUBLIC_RUN_URL` is baked into the image by GitHub Actions.)*

---

## 3. Coolify Scheduled Tasks (on `arena-prod` only)

Add 3 Scheduled Tasks inside Coolify on **`arena-prod`** (replaces Vercel Cron, Vercel Workflow, and `.github/workflows/arena-sync.yml` — do **not** run these on `arena-dev` so you don't double-hit Codeforces):

| Task | Schedule (UTC) | Command |
| --- | --- | --- |
| Codeforces sync | `*/30 * * * *` | `node -e "fetch('http://127.0.0.1:3000/api/cron/sync',{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}}).then(r=>{if(!r.ok)process.exit(1)})"` |
| Daily full sync | `0 1 * * *` | `node -e "fetch('http://127.0.0.1:3000/api/cron/sync?daily=1',{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}}).then(r=>{if(!r.ok)process.exit(1)})"` |
| 1-hour round reminders | `*/5 * * * *` | `node -e "fetch('http://127.0.0.1:3000/api/cron/reminders',{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}}).then(r=>{if(!r.ok)process.exit(1)})"` |

> **Cutover note:** Once Coolify's `*/30` Codeforces sync task is active, disable `.github/workflows/arena-sync.yml` in GitHub Actions (or remove it in a follow-up PR) so both schedulers don't sync Codeforces twice.

---

## 4. GitHub Repository Secrets & Variables

Set these in **GitHub → Settings → Secrets and variables → Actions**:

* **Secrets:**
  * `COOLIFY_TOKEN` — API token from Coolify (**Keys & Tokens → API tokens**, `deploy` permission)
  * `COOLIFY_ARENA_DEV_WEBHOOK` — Deploy webhook URL from `arena-dev`
  * `COOLIFY_ARENA_PROD_WEBHOOK` — Deploy webhook URL from `arena-prod`
  * `COOLIFY_REVIEWS_WEBHOOK` — Deploy webhook URL from `reviews`
  * `COOLIFY_SITE_WEBHOOK` — Deploy webhook URL from `site`
  * `COOLIFY_IDE_WEBHOOK` — Deploy webhook URL from `ide`
  * `ARENA_DEV_URL` — `https://dev.arena.psutacm.com` *(optional: lets the daily release verify dev health before promoting to prod)*
* **Variables (optional):**
  * `ARENA_PROD_PAUSED` — set to `true` to temporarily freeze the daily Arena prod auto-releases.

---

## 5. First-Time IDE Setup

After deploying `pxl-piston` and `arena-dev` / `arena-prod`, open **`/admin → IDE`** in Arena and press **Prepare Runner** once. It installs `gcc` (C++), `java`, and `python` into the persistent `piston-packages` volume (shared by both `arena-dev` and `arena-prod`).
