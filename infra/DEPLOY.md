# Self-Hosting PXL on Coolify (VPS)

This repo deploys as 5 Coolify applications (`arena-prod`, `arena-dev`, `reviews`, `site`, `ide`) plus 2 internal services (**PostgreSQL 16** and **1 lightweight `pxl-worker` IDE container** — retiring the legacy `pxl-piston` container and manual compiler bootstrap).

## Why this deployment architecture?

1. **Prebuilt Docker images via GitHub Actions + GHCR:** GitHub Actions builds `linux/amd64` Next.js standalone images (`output: "standalone"`) with BuildKit cache and pushes them to `ghcr.io`. Coolify simply pulls the prebuilt image and swaps containers — keeping VPS CPU usage near zero during deploys.
2. **Container-startup migrations (`scripts/migrate.mjs` with Postgres advisory lock):** Postgres stays 100% private on the internal Docker network (never exposed to the public internet). If a migration fails, the new container exits before `/api/health` passes and Traefik keeps serving the previous healthy container with zero downtime.
3. **GitHub Actions as the deploy gatekeeper:** Turn **Auto Deploy OFF** on every Coolify app. GitHub Actions runs `lint`, `typecheck`, and tests first, builds & pushes the image to GHCR, then triggers Coolify’s deploy webhook.
4. **Arena `dev` → daily `prod` promotion:** Every merge to `main` touching `apps/arena` builds `ghcr.io/<owner>/pxl-arena:dev` and deploys immediately to `dev-arena.psutacm.com`. Once daily at 12:00 UTC / 15:00 Amman (`.github/workflows/arena-prod.yml`), GitHub Actions reads the exact healthy commit live on `dev-arena` (`/api/health`), builds `ghcr.io/<owner>/pxl-arena:prod` on that commit, advances `arena-prod` to it, triggers Coolify to pull & deploy `arena-prod`, and waits for the rollout to go live.

---

## 0. Fast Path: Declarative Full-Stack Docker Compose (~5 Minutes)

Need to spin up a full staging replica or migrate VPS providers without clicking through 7 separate Coolify apps? Use [`infra/docker-compose.stack.yml`](docker-compose.stack.yml) and [`infra/.env.stack.example`](.env.stack.example), which wire `postgres`, `arena`, `reviews`, `ide`, `site`, and an opt-in native `pxl-worker` (`--profile worker`) on a single private Docker network (`pxl-net`) with internal DNS policy sync (`ARENA_POLICY_SNAPSHOT_URL`, `REVIEWS_POLICY_SYNC_URL`, `IDE_POLICY_SNAPSHOT_URL`):

```bash
cp infra/.env.stack.example infra/.env.stack
# Generate URL-safe secrets (`openssl rand -hex 24`) for POSTGRES_PASSWORD, ARENA_APP_SECRET,
# REVIEWS_APP_SECRET, REVIEWS_ADMIN_PASSWORD, PXL_SSO_SECRET, plus GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET
docker compose --env-file infra/.env.stack -f infra/docker-compose.stack.yml up -d
# NOTE: Prebuilt GHCR images bake `*.psutacm.com` `NEXT_PUBLIC_*` URLs at build time.
# Pass `--build` whenever overriding ARENA_URL / REVIEWS_URL / IDE_RUN_URL to custom staging or localhost domains.
```

On first boot, `infra/stack-init-dbs.sh` automatically initializes isolated `arena`, `reviews`, and `ide` databases inside `postgres`, and all app containers run their own Drizzle startup migrations. All host ports default to `127.0.0.1` (`:3000` Arena, `:3001` Reviews, `:3002` IDE, `:3003` Site) ready for Caddy/Traefik/Nginx TLS termination. After signing into Arena `/icpc`, mint a global (unscoped) `ide` worker token, paste it into `PXL_WORKER_TOKEN` in `infra/.env.stack`, and start the worker profile:

```bash
docker compose --env-file infra/.env.stack -f infra/docker-compose.stack.yml --profile worker up -d --build pxl-worker
```

---

## 1. Coolify Apps Setup

Create one Coolify project (`pxl`) and add these resources on the **same Docker network** (replace `<owner>` with your lowercase GitHub org/username):

| Coolify Resource | Type | Image / Source | Consistent Container Name | Domain | Auto Deploy | Healthcheck Path |
| --- | --- | --- | --- | --- | --- | --- |
| `pxl-postgres` | PostgreSQL 16 | — | `pxl-postgres` | *(internal only)* | — | — |
| `pxl-worker-ide` | Docker Compose | `infra/worker/docker-compose.ide.yml` | `pxl-worker-ide` | *(internal only)* | — | — |
| `pxl-domjudge` *(optional backup)* | Docker Compose | `infra/domjudge/docker-compose.yml` | `pxl-domserver` *(alias)* | `https://judge.psutacm.com` *(Traefik labels)* | — | `/api/v4/version` |
| `arena-dev` | Docker Image | `ghcr.io/<owner>/pxl-arena:dev` | `pxl-arena-dev` | `https://dev-arena.psutacm.com` | **OFF** | `/api/health` |
| `arena-prod` | Docker Image | `ghcr.io/<owner>/pxl-arena:prod` | `pxl-arena-prod` | `https://arena.psutacm.com` | **OFF** | `/api/health` |
| `reviews` | Docker Image | `ghcr.io/<owner>/pxl-reviews:latest` | `pxl-reviews` | `https://reviews.psutacm.com` | **OFF** | `/api/health` |
| `site` | Docker Image | `ghcr.io/<owner>/pxl-site:latest` | `pxl-site` | `https://psutacm.com` | **OFF** | `/api/health` |
| `ide` | Docker Image | `ghcr.io/<owner>/pxl-ide:latest` | `pxl-ide` | `https://ide.psutacm.com` | **OFF** | `/api/health` |

> **Important:**
> - In Coolify, enable **Connect to Predefined Network** on all apps so containers can reach each other on the internal `coolify` network without exposing ports publicly.
> - On each Docker Image app, enable **Configuration → Advanced → Consistent Container Name** and set the custom name from the table above (`pxl-arena-prod`, `pxl-arena-dev`, `pxl-reviews`, `pxl-site`, `pxl-ide`). That gives every container a clean, stable DNS hostname on the `coolify` network (required for `pxl-worker-ide` → `http://pxl-arena-prod:3000`, Reviews/IDE policy sync, and optional `pxl-domjudge` ForwardAuth).
> - **GHCR pull access:** Make the **4** packages public in GitHub (`pxl-arena`, `pxl-reviews`, `pxl-site`, `pxl-ide` — `arena-dev` and `arena-prod` share `pxl-arena`; go to **Packages → Package settings → Change visibility → Public** — images contain no secrets, only public `NEXT_PUBLIC_*` URLs; public packages also get free unlimited GHCR storage for immutable SHA tags). Alternatively, log in once on the VPS with a classic PAT (`read:packages`): `echo "<PAT>" | docker login ghcr.io -u <username> --password-stdin`.

---

## 2. Key Environment Variables

All `NEXT_PUBLIC_*` client-side variables are baked in by GitHub Actions during image build; Coolify only needs **runtime** environment variables. Runtime operational knobs (`IDE_NATIVE_WORKER_POOL`, `ALLOWLIST_ONLY`, `REVIEWS_POLICY_SYNC_ENABLED`, `IDE_CONTEST_*_RUNS_PER_HOUR`) and optional integration credentials (`POLYGON_API_KEY` / `POLYGON_API_SECRET`, Discord Alert Webhook) can now also be edited live in **`/admin → System → Setup & Health`** without restarting containers (env vars stay supported as automatic defaults/fallbacks).

### `arena-prod` & `arena-dev`
* `DATABASE_URL` — `postgres://arena_prod:<pass>@<postgres-host>:5432/arena_prod` (use `arena_dev` on `arena-dev`)
* `DATABASE_POOL_MAX` — `25` on `arena-prod` (code default is `20`; keep `5` on `arena-dev`)
* `NODE_OPTIONS` — `--max-old-space-size=2048` on `arena-prod` (recommended for 100+ concurrent ICPC users)
* `IDE_NATIVE_WORKER_POOL` — enabled by default (`!= 0`, also live-toggleable in `/admin → System → Setup & Health`): routes `ide.psutacm.com` and Contest IDE runs to online native `pxl-worker` nodes.
* `IDE_RUNNER_URL` — *(deprecated legacy fallback — omit when running `pxl-worker-ide`)* `http://pxl-piston:2000`. Legacy Piston UI controls stay hidden in `/admin → IDE` unless this env var is explicitly set.
* `ARENA_PROFILE` — omit on Cloud Primary (`full`); set `lan-contest` on campus LAN nodes (`infra/lan/`) to enforce the strict contest-only route allowlist (404 on non-contest pages/APIs). Optional `LAN_CONTEST_SLUG=<slug>` locks a LAN node to one contest.
* `IDE_CONTEST_TEAM_RUNS_PER_HOUR` — *(optional boot default, live-editable in `/admin → System → Setup & Health`)* per-team hourly IDE sample-run quota during live ICPC contests (default `90`)
* `IDE_CONTEST_GLOBAL_RUNS_PER_HOUR` — *(optional boot default, live-editable in `/admin → System → Setup & Health`)* global hourly IDE sample-run cap during live ICPC contests (default `3600`)
* `APP_SECRET` — keep separate secrets for `arena-prod` and `arena-dev` (32+ random characters; signs sessions and encrypts admin-stored Polygon/webhook keys with AES-256-GCM)
* `NEXT_PUBLIC_APP_URL` — `https://arena.psutacm.com` (or `https://dev-arena.psutacm.com` on `arena-dev`)
* `NEXT_PUBLIC_REVIEWS_URL` — `https://reviews.psutacm.com`
* `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `CRON_SECRET`
* `ALLOWLIST_ONLY` — *(also live-toggleable in `/admin → System → Setup & Health`)* set to `1` on **`arena-dev` only** so only admins and `/admin → ALLOWLIST` emails can sign in (leave unset on `arena-prod`)
* `DISCORD_BOT_TOKEN` — live PXL bot on `arena-prod`; separate **PXL Dev** test bot on `arena-dev`
* `DISCORD_PUBLIC_KEY` — Discord app Public Key from **Developer Portal → General Information** (required on `arena-dev` for PXL Dev slash commands)
* `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` — optional Discord OAuth2 credentials for 1-click **Connect Discord** on the website (add `https://<domain>/auth/discord/callback` under **Developer Portal → OAuth2 → Redirects**)
* `RESEND_API_KEY` — Resend API key for outbound notification emails (required for email delivery; verify your sending domain in Resend)
* `EMAIL_FROM` — optional sender address matching a verified domain in Resend (defaults to `PXL Arena <arena@psutacm.com>`)
* `PXL_SSO_SECRET` — **shared 32+ char HMAC secret** across `arena-prod`, `reviews`, and `ide` (set a separate secret or leave unset on `arena-dev`). Signs Reviews/Judge SSO handoff tokens, `/api/policy/snapshot` tokens, and Arena → Reviews push notifications.
* `REVIEWS_POLICY_SYNC_URL` — *(optional)* direct push target for policy changes (recommended internal Docker URL: `http://pxl-reviews:3000/api/policy/sync`; defaults to `${NEXT_PUBLIC_REVIEWS_URL}/api/policy/sync`)
* `REVIEWS_POLICY_SYNC_ENABLED` — *(optional boot default, live-toggleable in `/admin → System → Setup & Health`)* set to `0` to pause best-effort Arena → Reviews push calls (Reviews still pulls on TTL / manual sync)
* `POSTHOG_KEY` — optional PostHog project API key (`phc_...`) for click heatmaps, CTR, funnels, and masked session replays via `/ingest` (set on **`arena-prod` only** so `arena-dev` stays untracked)
* `POSTHOG_HOST` — optional PostHog ingestion host (defaults to `https://us.i.posthog.com`; set `https://eu.i.posthog.com` for EU Cloud)

### `reviews`
* `DATABASE_URL` — `postgres://reviews_prod:<pass>@<postgres-host>:5432/reviews_prod`
* `DATABASE_POOL_MAX` — `10`
* `NEXT_PUBLIC_APP_URL` — `https://reviews.psutacm.com`
* `PXL_SSO_SECRET` — matching 32+ char secret from `arena-prod` (enables Arena SSO for staff and central policy sync)
* `NEXT_PUBLIC_ARENA_URL` — `https://arena.psutacm.com` *(optional; defaults to `https://arena.psutacm.com`)*
* `ARENA_POLICY_SNAPSHOT_URL` — *(optional)* direct pull URL for policy snapshots (recommended internal Docker URL: `http://pxl-arena-prod:3000/api/policy/snapshot?app=reviews`)
* `POLICY_SYNC_MODE` — *(optional emergency override)* set to `local` to disable central Arena sync and run purely from Reviews' local DB
* Plus existing Reviews secrets (`APP_SECRET`, `ADMIN_PASSWORD`, etc.)

### `ide`
* `DATABASE_URL` — `postgres://ide_prod:<pass>@<postgres-host>:5432/ide_prod` *(for persistent live collaborative rooms; auto-creates `ide_rooms` on startup; `NEXT_PUBLIC_RUN_URL` is baked into the image by GitHub Actions)*
* `PXL_SSO_SECRET` — *(optional, recommended)* matching 32+ char secret from `arena-prod` so `server.mjs` cryptographically verifies HMAC signatures on `/api/policy/snapshot?app=ide`
* `IDE_POLICY_SNAPSHOT_URL` — *(optional)* internal snapshot pull URL (recommended: `http://pxl-arena-prod:3000/api/policy/snapshot?app=ide`; defaults to `NEXT_PUBLIC_RUN_URL`'s origin)
* `POSTHOG_KEY`, `POSTHOG_HOST` — optional PostHog project key & host for UI heatmaps/CTR/replays via `/ingest` (code editor, stdin/expected, output, and `#hash` share links are always masked/stripped)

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
  * `DISCORD_ALERTS_WEBHOOK` — Discord webhook URL for failure alerts, uptime outages, and rollout notifications
  * `DISCORD_DEPLOYS_WEBHOOK` — *(optional)* separate Discord webhook URL for rollout notifications; falls back to `DISCORD_ALERTS_WEBHOOK` if unset
* **Variables (optional):**
  * `ARENA_PROD_PAUSED` — set to `true` to temporarily freeze the scheduled Arena prod auto-releases.
  * `NEXT_PUBLIC_CF_BEACON_TOKEN` — Cloudflare Web Analytics site token (**Cloudflare → Analytics & Logs → Web Analytics → Manage site**), baked into production builds of `site`, `arena-prod`, `ide`, and `reviews` (omitted on `arena-dev`).

---

## 5. First-Time IDE Setup (Native `pxl-worker` IDE Pool)

`ide.psutacm.com` and Arena's built-in IDE run directly on **native `pxl-worker`** — pre-baked with `g++` PCH, Java CDS, Python 3, and `ioi/isolate`, so **no manual `/admin → IDE → Prepare Runner` step is needed**:

1. Sign in to `arena-prod` as a global admin, open **`/icpc`**, and mint a **global (unscoped)** worker token for pool **`ide`**.
2. Deploy [`infra/worker/docker-compose.ide.yml`](worker/docker-compose.ide.yml) in Coolify (enable **Connect to Predefined Network**), set `PXL_WORKER_TOKEN=<your-token>`, and start it (`PXL_ARENAS` defaults to `http://pxl-arena-prod:3000`).
3. Verify the green **ACTIVE: PXL NATIVE WORKERS** badge in **`/admin → System → Setup & Health`** and **`/admin → System → PXL IDE`**.
4. *(Legacy Piston note:)* `infra/piston/docker-compose.yml` and `IDE_RUNNER_URL` remain optional legacy fallback only — omit `IDE_RUNNER_URL` to keep legacy Piston controls hidden and free VPS RAM/CPU.

---

## 6. Database Backups (Coolify Scheduled Backups → Private S3 / R2)

> **Never upload database dumps as GitHub Actions artifacts.** On a public repository, anyone logged into GitHub can download workflow artifacts. Because `pxl-postgres` is private on the VPS's internal Docker network, backups run inside Coolify instead.

1. **Create a private S3-compatible bucket** (e.g. **Cloudflare R2** — 10 GB free, no egress fees — or **Backblaze B2**). Create an API key scoped **only** to that bucket.
2. **Add the bucket in Coolify:** **S3 Storages → Add** and test the connection.
3. **Enable Scheduled Backups on `pxl-postgres`:**
   * Open `pxl-postgres` → **Backups** → **Add Scheduled Backup**.
   * Back up **`arena_prod`**, **`reviews_prod`**, and **`ide_prod`** (daily, e.g. `0 2 * * *` UTC).
   * Enable **Save to S3** and pick the private bucket above.
   * Set retention (e.g. keep 7–14 days locally on the VPS, 30–90 days in S3/R2).
4. **Before any risky migration or destructive change:** open `pxl-postgres` → **Backups** → click **Backup Now** and wait for it to finish before merging.
5. **Test a restore at least once per semester** into a throwaway database:
   ```bash
   pg_restore --clean --no-owner -d "postgres://postgres:postgres@localhost:5434/postgres" <backup-file>.dump
   ```

---

## 7. Protecting Production from Human Mistakes

GitHub branch protection protects git history, **not** the VPS, Coolify, or Postgres. Apply these server-side guardrails:

* **Least-privilege Postgres roles:** Create separate users (`arena_prod`, `arena_dev`, `reviews_prod`, `ide_prod`) that each own **only** their own database and have **no** superuser privileges. A bad script or migration on `arena-dev` must never be able to read or drop `arena_prod`, `reviews_prod`, or `ide_prod`.
* **Keep `pxl-postgres` private:** Never expose port `5432` publicly. Connect only over the internal Coolify Docker network (or an ad-hoc SSH tunnel when debugging).
* **Limit Coolify & VPS SSH access:** Give Coolify admin and VPS SSH access only to 1–2 trusted leads. Disable SSH password authentication (`PasswordAuthentication no`), use SSH keys only, and revoke old leads' keys/accounts at each committee handover.
* **Keep Coolify Auto Deploy OFF** on all 5 apps so nothing deploys without passing GitHub Actions checks.
* **Enable automatic VPS snapshots** (weekly) at your VPS provider as a last-resort disaster recovery net for the whole server.
* **Release freeze switch:** Set repository variable `ARENA_PROD_PAUSED=true` during contests or exams to pause scheduled `arena-prod.yml` promotions.

---

## 8. GitHub Branch Protection & Public-Repo Settings

Configure these in **GitHub → Settings** before (or immediately after) making the repository public:

### Branch Rulesets (**Settings → Rules → Rulesets**)
1. **`Protect main`** (Target branch: `main`, Enforcement: Active):
   * **Restrict deletions** — blocks accidental deletion of `main`.
   * **Block force pushes** — prevents history rewrites on `main`.
   * **Require a pull request before merging** — blocks direct `git push origin main` (set required approvals to `1`, or `0` if maintaining solo — PRs still gate direct pushes).
   * **Require conversation resolution before merging** (optional).
   * *Note on required status checks:* Because `arena.yml`, `reviews.yml`, `site.yml`, and `ide.yml` use `paths:` filters, do **not** mark individual app `check` jobs as globally required unless you add an always-run gate job (otherwise PRs touching a different app wait forever for skipped checks).
2. **`Protect arena-prod`** (Target branch: `arena-prod`, Enforcement: Active):
   * **Restrict deletions** — blocks accidental deletion of `arena-prod`.
   * **Block force pushes** — `.github/workflows/arena-prod.yml` uses a fast-forward `git push` (not `-f`), so scheduled promotions continue working while destructive rewrites are blocked.

### Actions & Security (**Settings → Code security** & **Settings → Actions → General**)
* Enable **Secret scanning** and **Push protection** (free on public repos).
* Enable **Dependabot alerts**.
* Under **Actions → General → Fork pull request workflows**: select **Require approval for first-time contributors**.
* Under **Actions → General → Workflow permissions**: select **Read repository contents and packages permissions** (each workflow already declares explicit minimal `permissions:`).
* **Optional extra lock on prod deploys:** You can move prod webhook secrets into a GitHub **Environment** named `production` restricted to `main`, **only if you also add `environment: production`** to the deploy jobs in `arena-prod.yml`, `reviews.yml`, `site.yml`, and `ide.yml` (otherwise GitHub Actions will not inject environment secrets and deploys will skip).
* **Before flipping to Public:**
  * Verify no old `.dump` artifacts remain downloadable:
    ```bash
    gh api repos/PSUT-ACM-Student-Chapter/pxl/actions/artifacts --jq '.artifacts[] | {id, name, expired}'
    ```
    Delete any remaining backup artifacts with `gh api -X DELETE repos/PSUT-ACM-Student-Chapter/pxl/actions/artifacts/<id>`.
  * Remove any unused `ARENA_DATABASE_URL` / `REVIEWS_DATABASE_URL` repository secrets.
  * Review open PRs and Issues for anything that shouldn't be public.

---

## 9. Monitoring & Discord Alerts

* **Coolify → Notifications → Discord:** Enable Discord notifications with your webhook URL to receive container build/deploy failures, container restarts, scheduled task failures, DB backup failures, and server disk warnings directly from the VPS.
* **GitHub Actions:** All app deploy workflows, `arena-prod.yml`, `arena-sync.yml`, and `uptime.yml` (external `/api/health` checks every 15 minutes) post to `DISCORD_ALERTS_WEBHOOK` / `DISCORD_DEPLOYS_WEBHOOK`. To test the webhook right away, run **Actions → uptime monitor → Run workflow** with `notify_ok` checked.

---

## 10. DOMjudge (Optional Emergency Backup Judge) Setup on Coolify & VPS

> **Backup role:** New Arena contests default to the **PXL Native Judging Platform** (Section 11 below). Keep DOMjudge as an optional isolated backup alongside PC² — live Native contests never depend on DOMjudge being online.

1. **Verify cgroup v2 & memory accounting on the VPS (one-time check):**
   ```bash
   stat -fc %T /sys/fs/cgroup/
   # Must output: cgroup2fs
   grep -E "unified_cgroup_hierarchy|cgroup_enable=memory|swapaccount=1" /etc/default/grub || true
   ```
   **Keep the VPS on pure cgroup v2** (`cgroup2fs`). Do **not** add `systemd.unified_cgroup_hierarchy=0` — Piston's `isolate` sandbox strictly requires cgroup v2 and will crash-loop with `Cgroup v2 not found` if cgroup v1 is forced. DOMjudge **9.0.1+** natively supports cgroup v2, so both Piston (`cgroup: private`, required so its entrypoint's `mkdir isolate/` gets a fresh per-container cgroup root) and DOMjudge (`cgroup: host` + `/sys/fs/cgroup:rw`) coexist cleanly on Ubuntu 22.04/24.04. If `judgehost-1` logs a swap/memory accounting warning on first boot, add only `cgroup_enable=memory swapaccount=1` (never `unified_cgroup_hierarchy=0`) to `GRUB_CMDLINE_LINUX_DEFAULT`, run `sudo update-grub`, and reboot once during off-peak hours.
2. **Create the `pxl-domjudge` Docker Compose resource in Coolify:**
   * **Recommended (Git-backed, auto-synced from GitHub):** Add Resource → **Public Repository** (or GitHub App) → Build Pack: **Docker Compose** → Branch: `main` → Docker Compose Location: `/infra/domjudge/docker-compose.yml` (same pattern for `pxl-piston` with `/infra/piston/docker-compose.yml`). That way Coolify pulls compose updates directly from GitHub on redeploy instead of manual YAML edits.
   * Pulls official prebuilt `domjudge/domserver:9.0.2` and `domjudge/judgehost:9.0.2` directly — zero VPS builds.
   * Enable **Connect to Predefined Network** and leave domains empty (internal only) unless exposing the Jury UI with Defense in Depth in Step 7 below.
   * Set initial Coolify environment variables on `pxl-domjudge` (`openssl rand -base64 24` for each DB password):
     * `DOMJUDGE_DB_PASSWORD`
     * `DOMJUDGE_DB_ROOT_PASSWORD`
     * `DOMJUDGE_JUDGEDAEMON_PASS=placeholder` *(updated in Step 3 after first boot)*
3. **Read the generated DOMjudge passwords once after first boot:**
   In Coolify → `pxl-domjudge` → `domserver` Terminal, run:
   ```bash
   cat /opt/domjudge/domserver/etc/initial_admin_password.secret
   cat /opt/domjudge/domserver/etc/restapi.secret
   ```
   * Copy the `judgehost` password from `restapi.secret` into `DOMJUDGE_JUDGEDAEMON_PASS` on `pxl-domjudge` and redeploy so `judgehost-1` connects.
4. **Connect Arena (`arena-dev` & `arena-prod`) to DOMjudge:**
   Add these runtime environment variables in Coolify on `arena-prod` (and optionally `arena-dev`):
   * `DOMJUDGE_API_URL=http://pxl-domserver/api/v4`
   * `DOMJUDGE_API_USER=admin`
   * `DOMJUDGE_API_PASS=<password from initial_admin_password.secret>`
5. **Scaling for large contests (100+ teams):**
   * **Recommended — Zero-SSH Tailscale Sidecar (built into `infra/domjudge/docker-compose.yml`):**
     1. In Tailscale Admin → **Settings → Keys**, generate a **Reusable** auth key (`tskey-auth-...`) for `pxl-domjudge`, set `TS_AUTHKEY` on `pxl-domjudge` in Coolify, and redeploy once. `domjudge-tailscale` attaches to `domserver`'s network namespace in userspace mode and joins your tailnet as **`pxl-domserver`** without affecting Traefik, ForwardAuth, or `coolify` DNS. *(Stays idle when `TS_AUTHKEY` is unset.)*
     2. Before the contest, generate one temporary **Reusable + Ephemeral** auth key for committee laptops (and revoke it after the contest, along with rotating `judgehost` password if shared).
     3. Committee members only need **Docker Desktop** (no Tailscale install, no Tailscale account, no VPS SSH, no repo clone):
        * **Windows (PowerShell or `cmd`):**
          ```bat
          powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/domjudge/burst-laptop.ps1' -OutFile $env:TEMP\burst-laptop.ps1; & $env:TEMP\burst-laptop.ps1 -TsAuthKey 'tskey-auth-...' -JudgedaemonPassword '...'"
          ```
          Stop & log out afterwards: `powershell -ExecutionPolicy Bypass -Command "& $env:TEMP\burst-laptop.ps1 -Action stop"`.
        * **Linux / macOS / WSL2:**
          ```bash
          curl -fsSL https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/domjudge/burst-laptop.sh -o /tmp/burst-laptop.sh && TS_AUTHKEY='tskey-auth-...' JUDGEDAEMON_PASSWORD='...' WORKERS=4 bash /tmp/burst-laptop.sh
          ```
          Stop & log out afterwards: `bash /tmp/burst-laptop.sh stop`.
   * **Lead Laptop over SSH (zero Coolify changes):** Run `burst-laptop.ps1 -Vps root@<vps-ip>` (auto-discovers DOMserver IP + `judgehost` password over SSH and manages the background tunnel).
   * **Temporary Cloud VPS:** Boot a 4–16 core Ubuntu VPS with `infra/domjudge/burst-vps-cloud-init.yaml` in User Data (auto-installs Docker and runs `$(nproc)` workers in ~60s). Delete the VPS **and rotate the `judgehost` password** in DOMjudge right after the contest.
   * *(Never point remote judgehosts at `https://judge.psutacm.com` while Cloudflare Access / ForwardAuth is active — browser auth redirects collide with `judgedaemon`'s Basic Auth.)*
6. **Health checks & tight-resource alerts (recommended before any live contest):**
   * `judgehost-1` includes a Docker `healthcheck` (`pgrep -f [j]udgedaemon`) so Coolify shows `Running (healthy)` and triggers Discord alerts if a judgehost crashes.
   * In **Coolify → Servers → localhost → Notifications**, enable **CPU**, **Memory**, and **Disk** usage threshold alerts to Discord (e.g., Disk > 80%, Memory > 85%) so you know immediately if VPS resources get tight during a judging burst.
   * Arena's Admin Studio (`/icpc/[slug]/admin`) also checks pending queue depth, oldest wait time, and active judgehost count on load/refresh while a contest is running, displaying a tight-resource warning banner whenever 0 judgehosts are active or the judging queue backs up.
7. **Exposing the DOMjudge Jury UI (`judge.psutacm.com`) with Defense in Depth (Cloudflare Access + Arena ForwardAuth):**
   * **Layer 1 (Edge — Cloudflare Zero Trust Access):**
     * Point `judge.psutacm.com` to `domserver` (Proxied `A` record or `CNAME` to `arena.psutacm.com` with SSL **Full (strict)**; keep Coolify's Domains box on `domserver` empty — Layer 2's Traefik labels own the route).
     * In **Cloudflare Zero Trust → Access controls → Policies**, create a **dedicated** Reusable Policy (e.g. `DOMjudgeJury`, Action: **Allow**, Include: **Emails**) — do **not** reuse a policy shared with Coolify (`panel.psutacm.com`). Attach it to a Self-Hosted Application for `judge.psutacm.com`.
     * Create a scoped Cloudflare API token (`Account → Access: Apps and Policies → Edit`) and set on `arena-prod`:
       * `DOMJUDGE_URL=https://judge.psutacm.com`
       * `CF_ACCOUNT_ID=<your Cloudflare Account ID>`
       * `CF_ACCESS_POLICY_ID=<Policy ID from Access controls → Policies>`
       * `CF_API_TOKEN=<scoped API token>`
     * Arena auto-syncs every non-banned, non-test user with `judge.access` (plus `ADMIN_EMAILS`) to that Reusable Policy whenever roles or bans change, and provides a manual **Sync to Cloudflare Now** button in `/icpc?tab=domjudge`.
   * **Layer 2 (Origin — Traefik `ForwardAuth` → Arena Policy Engine):**
     * `infra/domjudge/docker-compose.yml` already sets `TRUSTED_PROXIES` and self-contained Traefik `ForwardAuth` labels for `judge.psutacm.com` — **keep Coolify's Domains box on `domserver` empty** so Coolify doesn't create a second unprotected router, and **uncheck `Escape special characters in labels?`** on `pxl-domjudge` so `${JUDGE_FORWARDAUTH_SECRET}` interpolates.
     * On **`arena-prod` → Configuration → Advanced**, enable **Consistent Container Name** with custom name `pxl-arena-prod` (and redeploy `arena-prod`) so Traefik calls `http://pxl-arena-prod:3000/api/judge-auth/verify` directly over the internal `coolify` network instead of hairpinning through Cloudflare (which strips `X-Forwarded-Uri` and causes redirect loops). Override via `JUDGE_FORWARDAUTH_URL` on `pxl-domjudge` if needed.
     * Generate a random secret (`openssl rand -hex 24`) and set `JUDGE_FORWARDAUTH_SECRET` on **both** `arena-prod` and `pxl-domjudge` in Coolify (also ensure `NEXT_PUBLIC_APP_URL=https://arena.psutacm.com` is set at runtime on `arena-prod`), then redeploy `pxl-domjudge`.
     * Arena mints a 60-second single-use signed handoff token at `/api/judge-auth/login` (linked from `/icpc?tab=domjudge` and `/icpc/[slug]/admin`) and sets a host-only `judge_session` cookie on `judge.psutacm.com` via `/__judge_auth/callback` — keeping `arena_session` host-only so `reviews.psutacm.com` stays strictly anonymous. Removing a role, banning, or signing out everywhere revokes DOMjudge access immediately.


---

### Vanilla PC² Backup Stack (Optional, Isolated Project)

Deploy [`infra/pc2/docker-compose.yml`](pc2/docker-compose.yml) in its **own** Coolify project (`pc2-backup`) with **Connect to Predefined Network OFF** (so `pc2-judge` stays isolated from `pxl-postgres` and `pxl-piston`). Full setup, `TS_AUTHKEY` Tailscale MagicDNS access, live `pc2v9.ini` overrides via `pc2-files`, and zero-clone Windows/Linux/macOS scripts live in [`infra/pc2/README.md`](pc2/README.md).

To surface the live status launchpad, `pc2v9.ini` editor, and `accounts.tsv` / CDP `.zip` exports in Arena's **ICPC → PC²** tab (`/icpc?tab=pc2`), set on `arena-prod`:
* `PC2_WTI_URL=https://pc2.psutacm.com`
* `PC2_ADMIN_URL=https://pc2-admin.psutacm.com`
* `PC2_FILES_URL=https://pc2-files.psutacm.com`

---

## 11. PXL Native Judging Platform (Primary Engine, Zero-Docker Workers & Slim LAN)

> **Deep dive:** For full architecture diagrams, CAS/Merkle design decisions ("the why"), failure/recovery matrix, and local dev commands, see [`infra/NATIVE_JUDGING_GUIDE.md`](NATIVE_JUDGING_GUIDE.md). For the step-by-step **200–300 team onsite contest runbook** (4-vCPU VPS tuning, token minting, WSL2/hourly cloud workers, Cloudflare WAF, and `pxl-worker loadtest`), see [`infra/LARGE_CONTEST_PLAYBOOK.md`](LARGE_CONTEST_PLAYBOOK.md).

New ICPC contests default to **`judge_backend = 'native'`**. Judging, testcases (CAS + 4-level Merkle DAG), live Manual↔Auto switching, Shadow Testcase Impact Preview, and `ide.psutacm.com` execution all run directly on PXL Arena + the Go `pxl-worker` fleet — with **zero Tailscale**, **zero Raft**, and **zero DOMjudge dependency** on the live judging path.

### A. Adding Judging & IDE Capacity (`pxl-worker` — Zero Docker Required)
Any Linux host, lab PC (Ubuntu/WSL2), or temporary cloud VM can join the worker fleet over outbound HTTPS with no inbound firewall ports:
1. In Arena **Admin Studio → Judge Workers & Queue**, mint a worker token (choose pool: `official`, `reference` for CPU-calibrated tie-breaking, or `ide` for public IDE traffic). **Important:** workers serving public `ide.psutacm.com` traffic must be minted as **global (unscoped)** tokens by a global `icpc.manage` admin (contest-scoped workers only serve that contest).
2. On the worker machine (from a repo checkout, or with a prebuilt `pxl-worker` binary in `PATH`), run [`infra/worker/install-linux.sh`](worker/install-linux.sh):
   ```bash
   sudo PXL_WORKER_TOKEN="pxl_wrk_<token>" ./infra/worker/install-linux.sh \
     --arenas "https://arena.psutacm.com" \
     --name "Lab-301-PC01" \
     --pool "official" \
     --slots 4
   ```
   * Full Linux, systemd, Docker, and Windows WSL2 instructions live in [`apps/worker/README.md`](../apps/worker/README.md).
   * Workers calibrate CPU speed on boot, verify `ioi/isolate` sandboxing, and cache compiled binaries + CAS testcases locally. Stale/stuck workers are automatically reclaimed by the Hashed Timing Wheel lease manager without losing submissions.

### B. Slim & Secure LAN Arena (`ARENA_PROFILE=lan-contest`)
For hybrid or on-campus contests where campus internet might drop:
1. In Cloud Admin Studio → **Cluster Topology & LAN Sync**, mint a scoped `lan_contest` node token.
2. On a campus Linux machine, launch the Slim LAN Arena (`ARENA_PROFILE=lan-contest` blocks all non-contest routes with `404` before touching Postgres):
   ```bash
   ./infra/lan/start-lan.sh \
     --primary https://arena.psutacm.com \
     --contest <your-contest-slug> \
     --token pxl_node_<token> \
     --domain arena-lan.local
   ```
3. Full LAN deployment, optional `keepalived` Virtual IP HA failover, and outbound HTTPS cluster sync details live in [`infra/lan/README.md`](lan/README.md).

### C. Contest Day Protection, 4-vCPU / 16 GB RAM VPS Tuning & IDE Cutover
* **Zero-Judging-on-VPS Rule (200–300 Teams on 4 vCPU / 16 GB RAM):** Never run `pxl-worker`, DOMjudge judgehosts, or Piston execution on the primary 4-vCPU Coolify VPS during a large contest. Stop/pause `pxl-domjudge` and `pxl-piston` in Coolify before kickoff so 100% of VPS CPU/RAM serves `arena-prod` (Next.js), PostgreSQL 16, and Traefik. Run all `official`, `reference`, and `ide` `pxl-worker` pools on campus lab PCs (behind 1 campus `pxl-worker cas-proxy` machine so Arena sends each testcase bundle once instead of 40×) and/or a temporary cloud worker VM.
* **PostgreSQL 16 Tuning (16 GB RAM VPS):** Set `shared_buffers=2GB`, `effective_cache_size=6GB`, `work_mem=16MB`, and `max_connections=200` on the shared Postgres 16 instance so connection bursts from 300 teams + workers never stall on disk temp sorts or pool exhaustion.
* **`arena-prod` Large-Contest Settings:** Set container env vars `NODE_OPTIONS=--max-old-space-size=2048`, `DATABASE_POOL_MAX=40`, and `PXL_SINGLE_NODE=1` (eliminates multi-node IDE waiter DB polling) in Coolify, and set the GitHub repository variable `ARENA_PROD_PAUSED=true` (or pause prod deploys from `/admin`) during the contest window. Compress combined statement PDFs below **30 MB** total so all 13+ problem statements fit cleanly in Arena's 96 MB statement cache.
* **Contest Protection Mode & Scaling Preset:** In Admin Studio → **Cluster Topology & LAN Sync**, enable **Contest Protection Mode** to shed anonymous `ide.psutacm.com` traffic pre-body (`503` + `Retry-After`) and cache non-staff scoreboard reads. In Admin Studio → **Runtime Scaling & Limits**, apply the **Large Contest Preset (200–300 Teams)** with zero restart.
* **IDE Runner (`ide.psutacm.com`):** Routes to online global `pxl-worker` nodes by default, falling back automatically to `IDE_RUNNER_URL` (Piston) if 0 workers are online. To force Piston temporarily during a soak rollback, set `IDE_NATIVE_WORKER_POOL=0` on `arena-prod`. Monitor both pools in `/admin → IDE` and `/api/health/deps` (when retiring `IDE_RUNNER_URL` completely, alert on `nativeWorkers.ok === false` in `/api/health/deps`).

### D. Emergency Backup Drills (DOMjudge / PC²)
* **DOMjudge Backup (`/icpc?tab=domjudge`):** Keep DOMjudge optional/detached by default. To warm it for a high-stakes contest without putting it in the critical path, switch the contest to **Shadow Mode** in Admin Studio (async non-blocking mirror) or download portable JSON/XML/Ghost exports from `/icpc?tab=domjudge`.
* **PC² Backup (`/icpc?tab=pc2`):** Download `accounts.tsv` and a full CDP `.zip` bundle in one click from `/icpc?tab=pc2`.

---

## 12. Cross-App Policy Control Plane (`@pxl/policy`)

PXL Arena is the single source of truth for chapter roles, capabilities, and feature switches across **Arena**, **Reviews**, and **IDE** (`/admin?section=policy`). Every app keeps its own database and host-only session cookies; policy travels over signed, cached HTTP snapshots so neither Reviews nor IDE ever goes down when Arena restarts:

1. **Generate one shared `PXL_SSO_SECRET`** (`openssl rand -base64 32`) and set the **exact same value** on `arena-prod`, `reviews`, and `ide` in Coolify (leave unset or use a separate value on `arena-dev`).
2. **Use internal Coolify Docker URLs** (requires **Connect to Predefined Network** + **Consistent Container Name** from Section 1) so server-to-server sync stays inside the VPS and avoids Cloudflare hairpins:
   * On `arena-prod`: `REVIEWS_POLICY_SYNC_URL=http://pxl-reviews:3000/api/policy/sync`
   * On `reviews`: `ARENA_POLICY_SNAPSHOT_URL=http://pxl-arena-prod:3000/api/policy/snapshot?app=reviews`
   * On `ide`: `IDE_POLICY_SNAPSHOT_URL=http://pxl-arena-prod:3000/api/policy/snapshot?app=ide`
3. **How resilience works:**
   * **Reviews:** Maintains a 3-tier cache (in-memory → Postgres `policy_sync_cache` → local DB fallback). Arena pushes best-effort invalidation hints on save and Reviews refreshes via ETag `If-None-Match` on TTL or manual **Sync now** (`/admin/policy`). Central principals fail closed while local break-glass admins remain accessible, and anonymous student `/r/[code]` reviews never depend on Arena logins.
   * **IDE:** `server.mjs` polls the zero-PII public snapshot (`?app=ide`, HMAC-verified when `PXL_SSO_SECRET` is set) with ETag 304, stale-while-revalidate, and exponential backoff; the browser mirrors it via `localStorage` + authenticated `/api/ide/contest/active` overrides.
4. **Emergency local escape hatch:** Set `POLICY_SYNC_MODE=local` on `reviews` (and redeploy) to temporarily run Reviews 100% from its local Postgres tables without syncing from Arena.
