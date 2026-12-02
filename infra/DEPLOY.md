# Self-Hosting PXL on Coolify (VPS)

This repo deploys as 5 Coolify applications (`arena-prod`, `arena-dev`, `reviews`, `site`, `ide`) plus 2 internal services (**PostgreSQL 16** and **Piston**).

## Why this deployment architecture?

1. **Docker `output: "standalone"` per app:** Zero provider lock-in — moving servers later is just deploying the same Dockerfiles.
2. **Container-startup migrations (`scripts/migrate.mjs` with Postgres advisory lock):** Postgres stays 100% private on the internal Docker network (never exposed to the public internet). If a migration fails, the new container exits before `/api/health` passes and Traefik keeps serving the previous healthy container with zero downtime.
3. **GitHub Actions as the deploy gatekeeper:** Turn **Auto Deploy OFF** on every Coolify app. GitHub Actions runs `lint`, `typecheck`, and tests first, then triggers Coolify’s deploy webhook.
4. **Arena `dev` → `prod` promotion (4x daily):** Every merge to `main` touching `apps/arena` deploys immediately to `dev-arena.psutacm.com`. Four times daily at 01:17, 07:17, 13:17, 19:17 UTC / 04:17, 10:17, 16:17, 22:17 Amman (`.github/workflows/arena-prod.yml`), GitHub Actions reads the exact healthy commit live on `dev-arena` (`/api/health`), runs a full build on that commit, advances `arena-prod` to it, triggers Coolify to deploy `arena-prod`, and waits for the rollout to go live.

---

## 1. Coolify Apps Setup

Create one Coolify project (`pxl`) and add these resources on the **same Docker network**:

| Coolify Resource | Type | Git Branch | Base Directory | Domain | Auto Deploy | Healthcheck Path |
| --- | --- | --- | --- | --- | --- | --- |
| `pxl-postgres` | PostgreSQL 16 | — | — | *(internal only)* | — | — |
| `pxl-piston` | Docker Compose (`infra/piston/docker-compose.yml`) | — | — | *(internal only)* | — | — |
| `arena-dev` | Dockerfile | `main` | `apps/arena` | `https://dev-arena.psutacm.com` | **OFF** | `/api/health` |
| `arena-prod` | Dockerfile | **`arena-prod`** | `apps/arena` | `https://arena.psutacm.com` | **OFF** | `/api/health` |
| `reviews` | Dockerfile | `main` | `apps/reviews` | `https://reviews.psutacm.com` | **OFF** | `/api/health` |
| `site` | Dockerfile | `main` | `apps/site` | `https://psutacm.com` | **OFF** | `/api/health` |
| `ide` | Dockerfile | `main` | `apps/ide` | `https://ide.psutacm.com` | **OFF** | `/api/health` |

> **Important:** In Coolify, enable **Connect to Predefined Network** on all apps so `arena-dev`, `arena-prod`, `reviews`, and `ide` can reach `pxl-postgres` and `pxl-piston` by container/service hostname without exposing ports publicly.

---

## 2. Key Environment Variables

### `arena-prod` & `arena-dev`
* `DATABASE_URL` — `postgres://arena_prod:<pass>@<postgres-host>:5432/arena_prod` (use `arena_dev` on `arena-dev`)
* `DATABASE_POOL_MAX` — `15`
* `IDE_RUNNER_URL` — `http://pxl-piston:2000`
* `APP_SECRET` — keep separate secrets for `arena-prod` and `arena-dev` (32+ random characters)
* `NEXT_PUBLIC_APP_URL` — `https://arena.psutacm.com` (or `https://dev-arena.psutacm.com` on `arena-dev`) — **mark as Build Variable in Coolify**
* `NEXT_PUBLIC_REVIEWS_URL` — `https://reviews.psutacm.com` — **mark as Build Variable in Coolify**
* `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `CRON_SECRET`
* `ALLOWLIST_ONLY` — set to `1` on **`arena-dev` only** so only admins and `/admin → ALLOWLIST` emails can sign in (leave unset on `arena-prod`)
* `DISCORD_BOT_TOKEN` — live PXL bot on `arena-prod`; separate **PXL Dev** test bot on `arena-dev`
* `DISCORD_PUBLIC_KEY` — Discord app Public Key from **Developer Portal → General Information** (required on `arena-dev` for PXL Dev slash commands)
* `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` — optional Discord OAuth2 credentials for 1-click **Connect Discord** on the website (add `https://<domain>/auth/discord/callback` under **Developer Portal → OAuth2 → Redirects**)
* `RESEND_API_KEY` — Resend API key for outbound notification emails (required for email delivery; verify your sending domain in Resend)
* `EMAIL_FROM` — optional sender address matching a verified domain in Resend (defaults to `PXL Arena <arena@psutacm.com>`)

### `reviews`
* `DATABASE_URL` — `postgres://reviews_prod:<pass>@<postgres-host>:5432/reviews_prod`
* `DATABASE_POOL_MAX` — `10`
* `NEXT_PUBLIC_APP_URL` — `https://reviews.psutacm.com` — **mark as Build Variable in Coolify**
* Plus existing Reviews secrets (`APP_SECRET`, `ADMIN_PASSWORD`, etc.)

### `ide`
* `NEXT_PUBLIC_RUN_URL` — `https://arena.psutacm.com/api/ide/public-run` — **mark as Build Variable in Coolify**
* `DATABASE_URL` — `postgres://ide_prod:<pass>@<postgres-host>:5432/ide_prod` *(for persistent live collaborative rooms; auto-creates `ide_rooms` on startup)*

---

## 3. Coolify Scheduled Tasks (on `arena-prod` only)

Add 3 Scheduled Tasks inside Coolify on **`arena-prod`** (replaces `.github/workflows/arena-sync.yml` — do **not** run these on `arena-dev` so you don't double-hit Codeforces):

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
  * `COOLIFY_TOKEN` — API token from Coolify (**Keys & Tokens → API tokens**, `deploy` + `read` permissions so Actions can both trigger deploys and poll `/api/v1/deployments/{uuid}` until live)
  * `COOLIFY_ARENA_DEV_WEBHOOK` — Deploy webhook URL from `arena-dev`
  * `COOLIFY_ARENA_PROD_WEBHOOK` — Deploy webhook URL from `arena-prod`
  * `COOLIFY_REVIEWS_WEBHOOK` — Deploy webhook URL from `reviews`
  * `COOLIFY_SITE_WEBHOOK` — Deploy webhook URL from `site`
  * `COOLIFY_IDE_WEBHOOK` — Deploy webhook URL from `ide`
  * `ARENA_DEV_URL` — `https://dev-arena.psutacm.com` *(optional: lets the scheduled release verify dev health before promoting to prod)*
* **Variables (optional):**
  * `ARENA_PROD_PAUSED` — set to `true` to temporarily freeze the scheduled Arena prod auto-releases.

---

## 5. First-Time IDE Setup

After deploying `pxl-piston` and `arena-dev` / `arena-prod`, open **`/admin → IDE`** in Arena and press **Prepare Runner** once. It installs `gcc` (C++), `java`, and `python` into the persistent `piston-packages` volume (shared by both `arena-dev` and `arena-prod`).
