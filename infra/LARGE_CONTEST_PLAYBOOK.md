# Large Onsite ICPC Contest Playbook (200–300 Teams · 5 Hours · 13+ Problems)

This playbook is the step-by-step operations manual for running a **200–300 onsite team** ICPC contest (**5 hours**, **13–20 problems**, camera-less Windows lab PCs behind campus NAT) on your **4 vCPU / 16 GB RAM / 200 GB NVMe / 16 TB VPS** running **PXL Arena + Native PXL Judge**.

Related guides:
- Production Coolify deployment: [`infra/DEPLOY.md`](DEPLOY.md)
- Native Judge architecture & worker commands: [`infra/NATIVE_JUDGING_GUIDE.md`](NATIVE_JUDGING_GUIDE.md)
- Offline/Hybrid Slim LAN mode: [`infra/lan/README.md`](lan/README.md)

---

## 1. Golden Architecture Rule: Protect the 4-vCPU / 16 GB RAM VPS

On a 4-vCPU / 16 GB RAM VPS, **100% of active judging and IDE execution must run off the VPS** (on campus lab PCs / committee laptops and/or 1 temporary hourly cloud VM).

| Component | Where it runs during contest | CPU / RAM Footprint |
| --- | --- | --- |
| `arena-prod` (Next.js) | Primary VPS | ~1.0–1.5 vCPU · `NODE_OPTIONS=--max-old-space-size=2048` · `DATABASE_POOL_MAX=40` · `PXL_SINGLE_NODE=1` |
| PostgreSQL 16 | Primary VPS | ~0.5–1.0 vCPU · `shared_buffers=2GB`, `effective_cache_size=6GB`, `work_mem=16MB`, `max_connections=200` |
| Traefik / Coolify OS | Primary VPS | ~0.5 vCPU |
| `pxl-worker` (`--pool emergency`) | Primary VPS (**Optional 0%-CPU Standby**) | **0% CPU** while external workers are online — wakes up automatically only if 100% of external workers disconnect! |
| `pxl-piston` | Primary VPS (**Optional Idle Backup**, capped at `1.0` CPU in Coolify) | **0% CPU** while `IDE_NATIVE_WORKER_POOL=1` and online `ide` workers serve IDE runs — automatic fallback if all `ide` workers drop. |
| `pxl-domjudge` | **Stopped/Paused** in Coolify | **0% CPU / 0 MB RAM** (Native PXL Judge never talks to DOMjudge). |
| `reference` / `official` / `ide` `pxl-worker` fleet | External (Campus Lab PCs / Laptops and/or 1 Temporary Cloud VM) | ~24–32 judging slots (`official`+`reference`) + 8–12 `ide` slots. |

> **Why `--pool emergency` stays at 0% CPU:** Arena's scheduler (`eligibleJobPoolsForWorker`) returns `[]` (and skips querying `judge_jobs`) for `emergency` workers whenever any external `reference` or `official` worker is online. That lets you keep a standby VPS worker connected with zero resource cost until an emergency outage happens.

---

## 2. How to Mint Every Worker & Node Token (Step-by-Step)

All tokens are minted directly in **PXL Arena Admin Studio** — never share tokens in public chats, and always pass them via environment variables (`PXL_WORKER_TOKEN`, `PXL_NODE_TOKEN`).

1. **Judging Workers (`official`, `reference`, `emergency`) — Contest-Scoped or Global:**
   - Open `https://arena.psutacm.com/icpc/<your-slug>/admin` → **Operations** tab → **Judge Workers & Queue** → click **Mint Worker Token**.
   - **Pool choices:**
     - `reference` — Mint **1 token** for your cleanest dedicated-CPU machine (used for exact CPU-calibrated TLE tie-breaking).
     - `official` — Mint **1 token per lab PC / cloud worker box** (handles `P0` live team judging).
     - `emergency` — Optional **1 standby token** for the primary VPS (stays at 0% CPU while external workers are online).
   - Copy the `pxl_wrk_...` token immediately (it is shown once!).

2. **Dedicated IDE Workers (`ide`) — MUST be Global (Unscoped):**
   - Open Admin Studio → **Judge Workers & Queue** → **Mint Worker Token** → choose Pool = **`ide`** and Scope = **Global (all contests + public IDE)** *(requires global `icpc.manage` permission)*.
   - Why global? `ide.psutacm.com` custom runs (`POST /api/ide/public-run`) route to online **global** `ide`-pool workers so sample-test bursts never compete with `P0` contest judging.

3. **Slim LAN Node Token (`lan_node`) — Only if running optional Campus LAN Backup:**
   - Open Admin Studio → **Operations** tab → **Cluster Topology & LAN Sync** → click **Mint LAN Node Token**.
   - Copy the `pxl_node_...` token for `./infra/lan/start-lan.sh`.

---

## 3. Worker Fleet Setup Options (Zero-Ubuntu Lab PCs &/or Temporary Cloud VM)

For **200–300 teams**, target **24–32 total judging slots** (`official` + `reference`) plus **8–12 `ide` slots**.

### Option A: Zero-Ubuntu Campus Lab PCs / Committee Laptops (Windows WSL2 — Free)
No Linux reinstall, no Docker Desktop, and **no `cas-proxy` needed** if you run **4–8 pre-warmed machines** (8 machines × 4 slots = 32 slots; click **Pre-Warm Contest Now** 30 min before kickoff so every machine caches all 13+ problems once!).

On each Windows 10/11 PC (Administrator PowerShell):
```powershell
# 1. Install WSL2 Ubuntu (skip if already installed)
wsl --install -d Ubuntu-24.04

# 2. Join the contest worker fleet (zero Docker; installs isolate + g++/python/java + C++ PCH)
./infra/worker/join-wsl2.ps1 `
  -Arenas "https://arena.psutacm.com" `
  -Token "pxl_wrk_<token>" `
  -Name "Lab-301-PC01" `
  -Pool "official" `
  -Slots 4
```
*Tip:* If you ever connect **20+ lab PCs** on the same campus LAN, run 1 wired Linux box with `pxl-worker cas-proxy --upstream https://arena.psutacm.com --listen 0.0.0.0:8090` so Arena sends each testcase bundle once instead of 20×.

### Option B: Temporary Hourly Cloud Worker VM (~$1–3 for 8 Hours, or $0 with GitHub Student Pack)
Rent 1 dedicated-CPU Ubuntu 24.04 VM (16 vCPU / 32 GB RAM) for **8 hours only**, run your `reference` + `official` + `ide` pools on it, and **destroy it right after the contest**:
- **Cost:**
  - **Hetzner Cloud** (`CCX33` 8 dedicated vCPU or `CCX43` 16 dedicated vCPU): ~€0.12–€0.24/hr → **~$1–2 total** for 8 hours.
  - **DigitalOcean / Vultr:** ~$0.25–$0.40/hr → **~$2–3 total** (or **$0 free** using the **GitHub Student Developer Pack** $200 DigitalOcean credit!).
- **Setup (3 minutes on Ubuntu 24.04):**
  ```bash
  git clone --depth 1 https://github.com/PSUT-ACM-Student-Chapter/pxl.git
  cd pxl

  # 1. Reference + Official judging pool (e.g. 12 slots on 16-vCPU VM)
  sudo PXL_WORKER_TOKEN="pxl_wrk_<ref_token>" ./infra/worker/install-linux.sh \
    --arenas "https://arena.psutacm.com" \
    --name "Cloud-16C-Judge" \
    --pool "reference" \
    --slots 12 \
    --cas-max-gb 8

  # 2. Separate IDE pool service (4 slots) or run IDE on 2 campus laptops
  sudo PXL_WORKER_TOKEN="pxl_wrk_<global_ide_token>" ./infra/worker/install-linux.sh \
    --arenas "https://arena.psutacm.com" \
    --name "Cloud-16C-IDE" \
    --pool "ide" \
    --slots 4
  ```
- **Verify:** Run `pxl-worker doctor` (confirms `isolate`, `g++`, `python3`, `javac`, and C++ precompiled headers `bits/stdc++.h.gch`) and check Admin Studio → **Judge Workers & Queue**.
- **After the contest:** Power off & **Destroy** the temporary cloud VM so billing stops at ~$1–3.

---

## 4. Primary 4-vCPU / 16 GB RAM VPS Tuning Checklist

### A. PostgreSQL 16 Tuning (Coolify Postgres Service)
Configure these Postgres 16 parameters before contest day (restart Postgres once during maintenance window):
```ini
max_connections = 200
shared_buffers = 2GB
effective_cache_size = 6GB
work_mem = 16MB
maintenance_work_mem = 512MB
```

### B. `arena-prod` Container Environment Variables (Coolify)
Set on `arena-prod` before contest day:
```env
NODE_OPTIONS=--max-old-space-size=2048
DATABASE_POOL_MAX=40
PXL_SINGLE_NODE=1
IDE_NATIVE_WORKER_POOL=1
```

### C. OS Socket Limits (VPS Host)
```bash
sudo sysctl -w net.core.somaxconn=4096
# Verify inside container via Admin Studio -> Run Pre-Flight Check (target ulimit -n >= 16384)
```

### D. Cloudflare WAF Campus NAT Allowlist
All 300 teams share 1–3 campus public IPv4 addresses. Click **Run Pre-Flight Check** in Admin Studio while on the campus network to detect your exact public IP, then:
1. Cloudflare Dashboard → **Security → WAF → Custom rules → Create rule**.
2. Expression: `(ip.src eq <CAMPUS_PUBLIC_IP>) and (http.host in {"arena.psutacm.com" "ide.psutacm.com"})`
3. Action: **Skip** → check *Rate limiting*, *Bot Fight Mode*, and *Managed Rules* → Deploy (remove after contest).

### E. Compress Statement PDFs Below 20–30 MB Total
Keep all 13+ problem PDFs combined under **20–30 MB** so they stay in RAM + Cloudflare Edge CDN:
```bash
gs -sDEVICE=pdfwrite -dCompatibilityLevel=1.4 -dPDFSETTINGS=/ebook \
   -dNOPAUSE -dQUIET -dBATCH -sOutputFile=problem_compressed.pdf problem_raw.pdf
```
*Note:* Post-kickoff PDF links and the 1-click **Full Problemset PDF** use quantized HMAC-signed URLs (`Cache-Control: public, max-age=21600, immutable`, strictly `403` before `startsAt`). After Team #1 opens a PDF, Teams #2–#300 are served directly from Cloudflare Edge with **0 hits to the VPS**.

---

## 5. Staging 300-Team Stress Test (Load-Test Studio, `icpc-lab`, or `pxl-worker loadtest`)

Always run a 300-team dry run against **staging** (`dev-arena.psutacm.com`, local Docker, or Slim LAN — **never production**) 3–7 days before the contest:

- **Easiest (No Repo Clone Required):** Open **`/icpc/<staging-contest-slug>/admin/load-test`** in Staging Contest Studio to:
  1. Provision synthetic `loadtest-team001..300` teams in 1 click (and delete them cleanly afterward).
  2. Export a ready-to-drop `.lab-manifest.json` for a standalone prebuilt **`icpc-lab`** binary from GitHub Releases (local / Slim LAN / non-`psutacm.com` staging), **or** copy the pre-filled **`pxl-worker loadtest`** CLI command wired to `--report-url`.
  3. Watch real traffic flow on the unified **Live Topology & Load Canvas** with live **Playbook Scorecard** grading and 1-click Arena mode toggles.

```bash
PXL_LOADTEST_PASSWORD="<staging-team-password>" \
PXL_LOADTEST_RUN_TOKEN="<2h-bridge-token>" \
pxl-worker loadtest \
  --url "https://dev-arena.psutacm.com" \
  --slug "<staging-contest-slug>" \
  --teams 300 \
  --duration 120s \
  --poll-interval 10s \
  --submits-per-min 180 \
  --ide-runs-per-min 100 \
  --username-prefix "loadtest-team" \
  --report-url "https://dev-arena.psutacm.com/api/icpc/<staging-contest-slug>/loadtest/telemetry" \
  --fetch-pdf \
  --hidden-tab-fraction 0.25
```
**Target benchmarks:** `0` HTTP 5xx errors, ETag `304` hit ratio **≥ 90%**, p95 `/state` & `/scoreboard` **< 150ms**, `0` SSE drops, VPS CPU **< 65%**.

---

## 6. Contest-Day Timeline Runbook (`T-3 Weeks` → `T+5 Hours`)

- **T-3 Weeks to T-1 Week:**
  - Upload all 13+ problem packages (Polygon/Kattis ZIPs), compress PDFs `< 20–30 MB` combined.
  - Open Admin Studio → **Problems** → **Balloon Colors & Names** → click **Assign Distinct Colors** & **Save All Colors** (20 distinct colors, 0 duplicates).
  - Run **Verify All Model Solutions** across all 13+ problems to validate testcases and compile custom `testlib.h` checkers.
  - Run `pxl-worker loadtest --teams 300` against staging (`arena-dev`).
- **T-2 Days:**
  - Print credentials & problem packets from `/icpc/<slug>/print` — enable **"Hide contestant login QR (for camera-less lab PCs)"** and filter by lab so each PDF stays small and easy to distribute.
  - Apply Postgres 16 + `arena-prod` Coolify env vars and verify `ulimit -n` / `somaxconn`.
- **T-2 Hours (Contest Morning):**
  - Stop `pxl-domjudge` in Coolify (keep `pxl-piston` at `1.0` CPU cap as idle backup if desired).
  - Connect your external worker fleet (`reference` + `official` + global `ide` pools; optional VPS `--pool emergency` standby).
  - Add the Cloudflare WAF Skip Rule for the campus public IP.
- **T-45 Minutes:**
  - In Admin Studio → **Operations** → **Contest Day Mode (Pause Non-ICPC)**: click **Enable Contest Day Mode** (1 click pauses prod deploys, crons, PostHog `/ingest`, non-ICPC heavy routes, switches contestants to minimal focus chrome, enables Protection Mode, and applies the 300-team runtime scaling preset).
  - Click **Pre-Warm Contest Now** (warms all PDFs, merged Problemset booklet, scoreboard, worker CAS/checkers, and runs Postgres `ANALYZE`).
  - Click **Run Pre-Flight Check** and verify all green **OK** checks (including Live SSE Stream).
- **T-30 Minutes:**
  - Stagger team logins across labs (`MAX_IP_ATTEMPTS=400`, failed-only per-team limiter `5`).
- **T = 00:00:00 (Kickoff) → T+5 Hours:**
  - Monitor Admin Studio → **Workers & Queue** + **Analytics** (Native live analytics) + **Judge Console** (paginated/archivable clarifications).
  - Teams read lightweight structured text statements by default or click **Full Problemset PDF ↗** (Edge-cached).
- **T+5 Hours (Post-Contest):**
  - Click **End Contest Day Mode & Resume All** in Admin Studio (re-enables prod deploys, crons, PostHog, and community routes in 1 click).
  - Remove the temporary Cloudflare WAF Skip Rule and **destroy** any temporary hourly cloud worker VM.
