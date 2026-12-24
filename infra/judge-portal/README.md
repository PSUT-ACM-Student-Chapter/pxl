# Dedicated PXL Judge Portal (`judge.psutacm.com`)

Deploy a clean, contestant-first judging portal on `judge.psutacm.com` connected to `arena.psutacm.com` (via 60-second one-time HMAC SSO) and `ide.psutacm.com/?arena=judge` — with **zero code duplication** and two deployment modes depending on your VPS RAM budget.

---

## Mode 1 — Zero Extra RAM (Colocated on Existing Arena Container)
Best for quiet weeks or tight VPS RAM (`<= 4 GB`):

1. Add `judge.psutacm.com` as an additional domain on the existing `arena-prod` app in Coolify.
2. Set these env vars on `arena-prod`:
   - `JUDGE_PORTAL_HOSTS=judge.psutacm.com`
   - `NEXT_PUBLIC_JUDGE_URL=https://judge.psutacm.com`
   - `PXL_JUDGE_SSO_SECRET=<32+ random chars>` (dedicated secret, separate from Reviews' `PXL_SSO_SECRET`)
3. Mount a persistent Coolify volume on `/app/data` (`PXL_CAS_DIR=/app/data/cas`) and `/app/.icpc-data` (`ICPC_STORAGE_DIR=/app/.icpc-data`).

Requests arriving for `Host: judge.psutacm.com` render the lean Judge-only chrome, rewrite `/` to the contestant-first `/portal` landing page, and return `404` for all community routes — at **0 MB extra RAM**.

---

## Mode 2 — Full Contest-Day Isolation (Dedicated Container + Postgres + CAS Volume)
Best for big contests or a dedicated contest VPS / campus server (`>= 6 GB` RAM):

Use [docker-compose.judge.yml](./docker-compose.judge.yml) or create a second Coolify app with Base Directory `/` and Dockerfile path `apps/arena/Dockerfile` (repo-root context is required for `packages/pxl-ui`) with:
- `ARENA_PROFILE=judge-portal`
- `NEXT_PUBLIC_APP_URL=https://arena.psutacm.com`
- `NEXT_PUBLIC_JUDGE_URL=https://judge.psutacm.com`
- `NEXT_PUBLIC_IDE_URL=https://ide.psutacm.com`
- `PXL_JUDGE_SSO_SECRET=<same secret as arena.psutacm.com>`
- `APP_SECRET=<unique 32+ random chars for judge.psutacm.com>`
- `PXL_CAS_DIR=/app/data/cas`
- `ICPC_STORAGE_DIR=/app/.icpc-data`
- `DATABASE_POOL_MAX=20`

### 3 Persistent Volumes (Required)
| Volume | Mount Path | Purpose |
| --- | --- | --- |
| `judge_cas` | `/app/data` | Immutable SHA-256 CAS test cases & submission blobs |
| `judge_icpc` | `/app/.icpc-data` | Problem statement PDFs & raw uploaded ZIP packages |
| `judge_pgdata` | `/var/lib/postgresql/data` | Dedicated Postgres 16 (isolated from community DB) |

- **UID 1001 ownership:** `apps/arena/Dockerfile` runs as `nextjs` (`1001:1001`). Named Docker volumes inherit ownership automatically; if using a host bind mount on NVMe SSD, run `chown -R 1001:1001 /srv/judge-cas /srv/judge-icpc` once and mount with `noatime`.

---

## Reverse Proxy (Traefik / Caddy / Cloudflare) Settings
1. **SSE zero-buffering:** Disable response buffering for `/api/icpc/*/stream` and `/api/icpc/*/judge/stream` (`X-Accel-Buffering: no`, `Cache-Control: no-transform`).
2. **Campus NAT rate-limit split:** Rate-limit public `/login` and `/api/icpc/*/submit`, **but exempt** authenticated `/api/judge-workers/*`, `/api/cas/*`, and `/api/cluster/*` (and whitelist PSUT's campus IP or run a local LAN node via `infra/lan/start-lan.sh` on contest day).
3. **Host-only sessions:** Never set a wildcard cookie `Domain=.psutacm.com`. `arena_session` remains strictly host-only on each origin; staff authenticate across origins via `/api/sso/judge` → `/api/sso/judge/callback` (atomic one-time nonce in Postgres `kv`).

---

## Postgres 16 Contest-Day Tuning Presets
Migration `0094_icpc_autovacuum_tuning.sql` automatically sets `autovacuum_vacuum_scale_factor = 0.05` (with page-headroom `fillfactor` `85` / `80`) on `judge_jobs`, `icpc_submissions`, and `judge_workers` to prevent MVCC dead-tuple bloat during 200–300 team bursts and large rejudges.

Match your `docker-compose.judge.yml` Postgres & app env vars to host RAM:

| Host RAM | `shared_buffers` | `effective_cache_size` | `work_mem` | `max_connections` | `DATABASE_POOL_MAX` |
| --- | --- | --- | --- | --- | --- |
| 2 GB VPS | `256MB` | `768MB` | `4MB` | `60` | `12` |
| 4 GB VPS *(default)* | `384MB` | `1GB` | `8MB` | `100` | `20` |
| 8+ GB Campus Server | `1GB` | `3GB` | `16MB` | `150` | `30` |

