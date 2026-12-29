# PXL Native Judging Platform — Architecture, Decisions & Operations Guide

A permanent engineering & operations reference for the **PXL Native Judging Platform** (`apps/arena`, `apps/worker`, `apps/ide`, `infra/worker/`, `infra/lan/`). It explains **why** each architectural decision was made, **how** the system behaves under failures, and **every command** needed to develop locally and run live hybrid contests.

> **200–300 Team Onsite Contest Playbook:** For the step-by-step contest-day checklist, 4-vCPU / 16 GB RAM VPS tuning, zero-Ubuntu WSL2 & hourly cloud VM worker guides, token minting instructions, Cloudflare WAF allowlist, and `pxl-worker loadtest` staging drills, see [`infra/LARGE_CONTEST_PLAYBOOK.md`](LARGE_CONTEST_PLAYBOOK.md).

---

## 1. Why We Built This

During a live contest, DOMjudge hit a classic single-node bottleneck cascade:
1. One judgehost dropped while holding in-flight judging rows.
2. Adding burst judgehosts amplified concurrent MariaDB writes and testcase BLOB reads against a 1-CPU `domjudge-db` and 40 PHP-FPM workers (`infra/domjudge/docker-compose.yml`).
3. InnoDB row locks and PHP-FPM saturation caused the judging queue to stall.

Meanwhile, `apps/arena` already owned ~80% of the contest platform (contests, problems, model solutions, team credentials & QR logins, balloons, print queues, manual reviews, standings, resolver, and `apps/ide`).

**The shift:** Make **PXL Arena + `pxl-worker`** the primary, horizontally scalable, network-independent judging platform, and demote **DOMjudge** (`/icpc?tab=domjudge`) and **PC²** (`/icpc?tab=pc2`) to isolated, non-blocking emergency backups.

---

## 2. System Topology

```text
                       ┌──────────────────────────────────────────┐
                       │ Contestants · Judges · Admins · PXL IDE  │
                       └─────────────┬──────────────┬─────────────┘
                                     │              │
                      Internet HTTPS │              │ Campus Labs (LAN HTTPS)
                                     ▼              ▼
                    ┌──────────────────────┐   ┌──────────────────────────┐
                    │ Cloudflare / Proxy   │   │ LAN VIP (keepalived) +   │
                    └──────────┬───────────┘   │ Caddy (TLS)              │
                               │               └────────────┬─────────────┘
                               ▼                            ▼
                    ┌───────────────────┐        ┌──────────────────────────┐
                    │ Cloud Arena       │◄──────►│ Campus LAN Arena         │
                    │ full profile      │Outbound│ ARENA_PROFILE=lan-contest│
                    │ + Postgres + CAS  │ HTTPS  │ + Local Postgres + CAS   │
                    └─────────┬─────────┘ Delta  └──────────┬───────────────┘
                              │           Sync              │
                              └──────────────┬──────────────┘
                                             │ Outbound HTTPS (:443, No Tailscale)
                       ┌─────────────────────┼─────────────────────┐
                       ▼                     ▼                     ▼
             ┌───────────────────┐ ┌───────────────────┐ ┌───────────────────┐
             │ pxl-worker (ref)  │ │ pxl-worker (std)  │ │ pxl-worker (ide)  │
             │ pool: reference   │ │ pool: official    │ │ pool: ide         │
             │ x86_64 + isolate  │ │ Lab PCs / WSL2    │ │ Public & Lab IDE  │
             └───────────────────┘ └───────────────────┘ └───────────────────┘
                                             │
                               (Optional Async Shadow / Export)
                                             ▼
                         ┌───────────────────────────────────────┐
                         │ DOMjudge & PC² (Non-Blocking Backups) │
                         └───────────────────────────────────────┘
```

---

## 3. Architecture & Key Decisions ("The Why")

### 3.1 Content-Addressable Storage (CAS) + 4-Level Merkle DAG
- **Implementation:** [`apps/arena/src/lib/cas.ts`](../apps/arena/src/lib/cas.ts), [`apps/arena/src/lib/icpc-merkle.ts`](../apps/arena/src/lib/icpc-merkle.ts), `/api/cas/*`, [`apps/worker/internal/cas/`](../apps/worker/internal/cas/).
- **Storage layout:** Git-style immutable local blob store (`objects/sha256/<aa>/<bb>/<hash>`, `chmod 0444`, atomic write → SHA-256 verify → rename).
- **4-level canonical-JSON Merkle DAG:**
  - **Level 0 — Contest Snapshot Root (`R_contest`):** hashes all problem revisions + toolchain root.
  - **Level 1 — Problem Revision Manifest (`H_prob`):** splits **presentation** (`statement_pdf_hash`) from **execution** (`judge_spec_hash`: limits, checker, testcase groups).
  - **Level 2 — Testcase Group Node (`H_grp`):** ordered list of `(in_hash, ans_hash, bytes)`.
  - **Level 3 — Leaf Blobs:** raw `.in`, `.ans`, `checker.cpp`, `statement.pdf`, and submission source files.
- **Why plain filesystem CAS instead of DB BLOBs, NFS, FUSE, or IPFS?**
  - **Zero DB lock amplification:** Postgres never stores or serves multi-megabyte testcases.
  - **Never hangs on packet loss:** Normal local OS filesystems (`ext4`/`xfs`/`tmpfs`) cannot stall worker processes like NFS/FUSE.
  - **O(1) sync verification & minimal diffs:** Comparing one 32-byte hash proves two nodes have byte-identical testcases. Adding 1 testcase to a 200 MB contest changes only 4 tiny hashes, pulled in **1 batched HTTP request** (`POST /api/cas/missing` → `POST /api/cas/fetch-batch`).
  - **PDF-invariant verdict memoization:** Fixing a typo in a statement PDF changes the presentation manifest while keeping `judge_spec_hash` unchanged — zero unnecessary rejudges.
  - **Local compile cache:** Workers cache compiled binaries and custom `testlib.h` checkers by `sha256(toolchain || lang || flags || source_sha256)`, making repeated Shadow Testcase Previews hit in ~0 ms.

### 3.2 CAP-Aware Event Sourcing (Why No Raft, No Galera, No Tailscale)
- **Implementation:** [`apps/arena/src/lib/icpc-cluster-sync.ts`](../apps/arena/src/lib/icpc-cluster-sync.ts), [`apps/arena/src/lib/icpc-cluster-sync-policy.ts`](../apps/arena/src/lib/icpc-cluster-sync-policy.ts), `/api/cluster/{snapshot,watermarks,merkle,events}`.
- **Why not Raft / CockroachDB / MariaDB Galera?**
  - Quorum consensus freezes writes on the minority side whenever campus internet drops — violating Availability during Partitions.
  - Instead, we split consistency by domain:
    - **Submissions, Clarifications, Balloons, Prints:** Append-only event log (`cluster_events` with ULIDs + Hybrid Logical Clocks + per-origin monotonic sequences). Both Cloud and LAN stay 100% writable during an internet outage.
    - **Judgements:** Immutable rows merged via a deterministic conflict-free precedence lattice:
      `manual_locked > higher problem_revision > reference_verified > newer HLC > event_id`.
    - **Scoreboard:** Pure convergent projection (`icpc-rules.ts`) — identical standings converge automatically across all nodes seconds after reconnect.
    - **Anti-entropy:** Watermark delta sync backed by a **Bucketed Event Merkle Tree** (`/api/cluster/merkle`) for fast divergence detection and out-of-order verdict replay.
- **Why no Tailscale?**
  - Every `pxl-worker` and Slim LAN Arena initiates **outbound HTTPS on port 443** using revocable Bearer tokens (`pxl_wrk_*`, `pxl_node_*`). Zero VPN clients, zero inbound firewall holes, works cleanly behind university NAT and Cloudflare.

### 3.3 Homogeneous Verdicts on Heterogeneous Hardware (Zero-Docker Workers)
- **Implementation:** [`apps/worker/`](../apps/worker/README.md), [`apps/arena/src/lib/icpc-worker-scheduler.ts`](../apps/arena/src/lib/icpc-worker-scheduler.ts).
- **Why a single Go binary instead of Docker-only?**
  - Random lab PCs and laptops often lack Docker Desktop or cannot run nested containers. A single Go binary runs natively on bare-metal Linux (`ioi/isolate` + cgroups v2), on Windows via WSL2 (`infra/worker/join-wsl2.ps1`), or optionally inside Docker.
- **How verdicts stay fair across fast and slow machines:**
  1. **Startup CPU Calibration:** Every worker runs a deterministic multi-workload benchmark on boot to compute its speed factor `k_w` relative to reference (`1.0`).
  2. **Two-Tier Gray-Zone Rule:**
     - Normalized CPU time `t_norm = t_cpu / k_w`.
     - `t_norm <= 0.70 * TL` → accept immediately.
     - `t_norm >= 1.35 * TL` → accept `TLE` immediately.
     - `0.70 * TL < t_norm < 1.35 * TL` → automatically escalated to `P0` on the **`reference` pool** (standardized canonical hardware) before publishing the official verdict.

### 3.4 Anti-Zombie Worker Leases & Lock-Free Job Claiming
- **Lock-free 1-row optimistic claim (`#588`):** Workers read a lock-free candidate snapshot (spread via FNV-1a worker hashing to avoid contention) and atomically claim 1 job via a fenced conditional `UPDATE` checking `(id, status = 'queued', attempt_epoch, required_pool, contest_scope)` — releasing Postgres immediately with zero multi-row `FOR UPDATE` lock pileups.
- **Targeted wakeups & adaptive micro-batching (`#587`, `#589`):** Enqueuing a job wakes only **1–2 matching idle workers** filtered by `(pool, contestId)` instead of a thundering-herd broadcast. Under deep queues, multi-slot workers claim adaptive micro-batches of up to `4` jobs in 1 HTTP round-trip (staying at `1` when queues are light for smooth fairness).
- **Progress-Coupled Heartbeats + Non-Extendable Stage Caps:** Heartbeats are coalesced in RAM (`icpc-worker-heartbeat-buffer.ts`) and report `(job_id, attempt_epoch, stage, progress_index)`. A Hashed Timing Wheel enforces strict per-stage ceilings (compile cap, per-testcase cap, total job cap) that **cannot be extended by empty pings**.
- **Fencing (`attempt_epoch`) & Local Disk Spooling (`#590`):** Late result uploads from a previously stuck worker return `409 Conflict` and are discarded. If Arena briefly restarts while a worker finishes judging, completed verdicts are spooled atomically to `<cas-dir>/pending-results/` (`0600`) and retried with jittered backoff until confirmed (`200`) or fenced (`409`).
- **Auto-Quarantine & Poison-Pill Guard:** 2 consecutive internal errors/revocations quarantine a misbehaving worker (and immediately revoke its LAN P2P CAS tokens); 3 distinct healthy workers failing internally on the same submission flag it `JUDGE_ERROR` for human judges so one bad submission never loops forever.

### 3.5 Contest-Day Superpowers
- **Live Manual ↔ Auto Switching:** `icpc_submissions` tracks `autoVerdict`, `manualVerdict`, `verdictSource` (`auto` | `manual_locked`), and `effectiveVerdict`. Flipping a contest or single problem between `auto`, `auto_manual`, and `manual` resolves pending verdicts in-place in <100 ms with zero restarts and without clobbering `manual_locked` judge overrides.
- **Shadow Testcase Impact Preview ([`icpc-testcase-preview.ts`](../apps/arena/src/lib/icpc-testcase-preview.ts)):** Stage 1 new/edited testcase into CAS without touching the live problem revision → run only that 1 testcase (`P3`) against model solutions + existing `AC` submissions (hitting the local compile cache) → inspect exact verdict flips (`AC → WA`, `AC → TLE`, checker diff) → choose **Commit & Fast Apply**, **Commit & Full Rejudge**, or **Discard**.
- **Slim & Secure LAN Profile (`ARENA_PROFILE=lan-contest`):** [`lan-profile.ts`](../apps/arena/src/lib/lan-profile.ts) + [`proxy.ts`](../apps/arena/src/proxy.ts) enforce a strict route allowlist returning `404` on all non-contest routes (`/duels`, `/shop`, `/wrapped`, `/training`, `/forms`, `/api/discord/*`, `/api/cron/*`) before touching Postgres. Holds zero global secrets, supports optional `LAN_CONTEST_SLUG` locking, and works 100% offline with lab credentials & QR logins.
- **Contest Protection Mode & Client Offline Resilience:** One global switch sheds anonymous `ide.psutacm.com` traffic pre-body (`503` + `Retry-After`) and applies a 15s server + client cache TTL to non-staff scoreboard reads. Contestant browsers queue submissions in a cross-tab locked localStorage outbox (`clientDedupKey`) with Restore/Cancel UI and share 1 SSE leader connection across tabs via `BroadcastChannel` ([`icpc-offline-client.ts`](../apps/arena/src/lib/icpc-offline-client.ts)).

### 3.6 Smart Data Structures Summary

| Structure | Module | Role |
| --- | --- | --- |
| **CAS + 4-Level Merkle DAG** | `cas.ts`, `icpc-merkle.ts`, `apps/worker/internal/cas` | O(1) sync proof, minimal diffs, zero-copy mounts, compile cache |
| **Bucketed Event Merkle Tree** | `icpc-cluster-sync-policy.ts` | Fast divergence localization after LAN/Cloud partitions |
| **Weighted Fair Queue (DRR)** | `icpc-worker-scheduler.ts` | Per-team fairness + strict `P0 > P1 > P2 > P3` priority |
| **Hashed Timing Wheel** | `icpc-worker-scheduler.ts` | O(1) lease & stage-cap expiration watchdog |
| **Kill-Rate Ordering** | `apps/worker/internal/sandbox` | Runs highest-failure testcases first in fail-fast ICPC mode |
| **Incremental Scoreboard Index** | `icpc-cluster-sync-policy.ts` | Fast single-team standings updates |
| **Hybrid Logical Clock (HLC)** | `icpc-cluster-crypto.ts` | Clock-skew-safe causal ordering across Cloud + LAN |
| **Hierarchical Token Bucket** | `icpc-worker-scheduler.ts` | Smooth per-team bursts + automatic public IDE throttling under `P0` load |

---

## 4. Failure & Recovery Matrix

| Failure Scenario | Automatic System Behavior | User Impact |
| --- | --- | --- |
| Worker unplugged / crashes | 15s lease expires → reclaimed by healthy worker | None |
| Worker hangs while pinging | Non-extendable stage cap revokes lease, bumps `attempt_epoch`, quarantines after 2 strikes | None |
| Fast vs slow PC borderline `TLE` | Gray zone `[0.70 * TL, 1.35 * TL]` auto-verifies on `reference` pool before release | ~1–2s extra wait on <5% runs |
| Campus internet cuts completely | Slim LAN Arena + local workers keep judging onsite; Cloud keeps judging online; delta sync + CAS auto-merge on reconnect | Both onsite & online keep competing |
| Brief Wi-Fi blip on contestant/runner device | Submission outbox & Balloon/Print runner queues save locally and auto-flush idempotently on reconnect | None (saved in browser) |
| DOMjudge or Piston goes down | Detached from Native critical path; DOMjudge & PC² remain non-blocking backups | Zero impact on Native contests |

---

## 5. Local Development & Operations Commands

> **Safety rule:** Never point a local `.env.local` at a production database. Arena runs locally on PGlite (`:5434`). Full monorepo local setup lives in [`LOCAL_DEV.md`](../LOCAL_DEV.md).

### 5.1 Run Arena Locally (Full Stack)
```bash
# Terminal 1 — local Postgres (PGlite) on :5434
cd apps/arena
npm run db:local

# Terminal 2 — migrate, seed, and start Arena (http://localhost:3000)
cd apps/arena
npm run db:migrate
npm run db:seed
npm run dev
```
Sign in at `http://localhost:3000/login` with `admin@seed.local` (requires `DEV_LOGIN=1` and 32+ char `APP_SECRET` in `apps/arena/.env.local`), then open `http://localhost:3000/icpc` and click **+ NEW ICPC CONTEST** (defaults to **Native PXL Judge**).

### 5.2 Build & Attach a Local `pxl-worker` (Zero Docker)
1. In Arena Contest **Admin Studio → Judge Workers & Queue**, mint a worker token:
   - Choose **Global (unscoped)** if you also want this worker to serve `ide.psutacm.com` / Arena IDE runs.
   - Choose **Contest-scoped** if it should only judge one contest.
2. Build, calibrate, and join locally:
```bash
cd apps/worker
go build -o bin/pxl-worker ./cmd/pxl-worker

# Optional: run standalone CPU calibration check
./bin/pxl-worker calibrate

# Join local Arena (--isolation process for dev laptops without ioi/isolate;
# use --isolation auto or isolate on Linux/WSL2 hosts with isolate installed)
PXL_WORKER_TOKEN="pxl_wrk_<token>" ./bin/pxl-worker join \
  --arenas "http://localhost:3000" \
  --name "local-dev-worker" \
  --pool "reference" \
  --slots 2 \
  --cas-dir "/tmp/pxl-worker-cas" \
  --isolation "process"
```

**All `pxl-worker join` flags & environment variables:**

| Flag | Env Var | Default | Notes |
| --- | --- | --- | --- |
| `--arenas` | `PXL_ARENAS` | *(required)* | Comma-separated Arena URLs (lowest-latency healthy node preferred, automatic failover) |
| `--token` | `PXL_WORKER_TOKEN` | *(required)* | Prefer env var so the token stays out of `ps` process listings |
| `--name` | `PXL_WORKER_NAME` | hostname | Display name in Admin Studio |
| `--pool` | `PXL_WORKER_POOL` | `official` | `reference`, `official`, or `ide` |
| `--slots` | `PXL_WORKER_SLOTS` | `max(1, numCPU/2)` | Concurrent judging slots (1–32) |
| `--cas-dir` | `PXL_CAS_DIR` | `/var/lib/pxl-cas` | Local immutable CAS + compile cache dir (safe to share across multiple workers on the same host) |
| `--cas-max-gb` | `PXL_CAS_MAX_GB` | `4` | Local LRU disk cap (GiB) |
| `--isolation` | `PXL_ISOLATION` | `auto` | `auto`, `isolate` (production Linux/WSL2), or `process` (local dev only) |
| `--peer-site` | `PXL_PEER_SITE` | *(disabled)* | Optional LAN site tag (e.g. `psut-lab-a`). Omit on Cloud VPS / remote workers so they never dial unreachable campus LAN IPs; defaults to `"default"` if `--peer-listen` is set |
| `--peer-listen` | `PXL_PEER_LISTEN` | *(disabled)* | Optional LAN listen address (`0.0.0.0:8092`) for leaderless P2P CAS blob sharing (must be paired with `--peer-advertise`) |
| `--peer-advertise` | `PXL_PEER_ADVERTISE` | *(disabled)* | Private LAN URL advertised to same-scope, same-site peers (`http://<lan-ip>:8092`; RFC1918/ULA IPs only) |

### 5.3 Run PXL IDE (`apps/ide`) Against Local Arena + Worker
```bash
# Terminal 3 — IDE on :3001 pointing at local Arena (:3000)
cd apps/ide
NEXT_PUBLIC_RUN_URL="http://localhost:3000/api/ide/public-run" npm run dev -- -p 3001
```
- When a global `pxl-worker` is online, `/api/ide/public-run` runs on `pxl-worker` automatically.
- To test Piston fallback or pin Piston during rollback, set `IDE_NATIVE_WORKER_POOL=0` on Arena.

### 5.4 Test Slim & Secure LAN Mode Locally
```bash
cd apps/arena
ARENA_PROFILE=lan-contest LAN_CONTEST_SLUG=<your-contest-slug> npm run dev -- -p 3002
```
- `http://localhost:3002/` redirects straight to `/icpc/<your-contest-slug>` (or `/icpc` if `LAN_CONTEST_SLUG` is unset).
- Non-contest routes (`/duels`, `/shop`, `/wrapped`, `/forms`, `/api/discord/*`) return `404 Not Found`.

### 5.5 Contest-Day Production & Campus Commands

**Linux bare-metal worker (zero Docker):**
```bash
sudo PXL_WORKER_TOKEN="pxl_wrk_<token>" ./infra/worker/install-linux.sh \
  --arenas "https://arena-lan.local,https://arena.psutacm.com" \
  --name "Lab-301-PC01" \
  --pool "official" \
  --slots 4
```

**Windows lab PC worker (zero Docker, via WSL2):**
```powershell
./infra/worker/join-wsl2.ps1 `
  -Arenas "https://arena-lan.local,https://arena.psutacm.com" `
  -Token "pxl_wrk_<token>" `
  -Name "Lab-301-Win01" `
  -Pool "official" `
  -Slots 4
```

**Docker worker (optional):**
```bash
docker run -d --restart unless-stopped --privileged --cgroupns=private \
  -e PXL_WORKER_TOKEN="pxl_wrk_<token>" \
  -v pxl-worker-cas:/var/lib/pxl-cas \
  ghcr.io/psut-acm-student-chapter/pxl-worker:latest \
  join --arenas "https://arena.psutacm.com" --pool "official" --slots 4
```

**Dedicated `ide`-pool workers (200–300 teams):**
Keep custom sample-test runs (`ide.psutacm.com` / `POST /api/ide/public-run`) completely isolated from `P0` contest judging by running dedicated **`--pool "ide"`** workers (recommended **8–12 total slots** across 2–3 lab machines or a dedicated worker box, separate from `official` and `reference` pools). On a single-node Arena VPS, set `PXL_SINGLE_NODE=1` so IDE waiters resolve purely from the in-process callback with **0 fallback Postgres polls** (multi-node deployments delay fallback polls to 4.5s automatically). Apply the **Large Contest Preset (200–300 Teams)** in Admin Studio → **Runtime Scaling & Limits** to raise contest IDE limits (`20,000` global runs/hr, `90` runs/team/hr, `512` concurrent waiters) with zero restart.

**4-vCPU / 16 GB RAM VPS Rule & Worker CAS Retention (13+ Problems × 5 Hours):**
- **Zero judging on the primary VPS:** Pause/stop `pxl-domjudge` and `pxl-piston` in Coolify and run **0** `pxl-worker` containers on the 4-vCPU VPS so Next.js (`NODE_OPTIONS=--max-old-space-size=2048`, `DATABASE_POOL_MAX=40`, `PXL_SINGLE_NODE=1`) + PostgreSQL 16 (`shared_buffers=2GB`, `effective_cache_size=6GB`, `work_mem=16MB`, `max_connections=200`) + Traefik own all 4 cores. Offload 100% of `official`/`reference`/`ide` workers onto campus lab PCs (behind 1 campus `cas-proxy` host) and/or a temporary cloud worker VM.
- **Active-contest CAS pinning & 5-min student binary pruning:** Workers automatically pin every active contest's manifest and testcase blob digests on each prewarm pass so `PruneLRU` never evicts live problem testcases mid-contest, pin compiled custom checkers (`.pxl-pinned`) for the entire 5-hour contest, and prune unpinned student submission binaries after **5 minutes** (~90% compile-cache disk savings). Size worker `--cas-max-gb` to at least **4 GB** (default) — or **8 GB** for 15+ heavy-testcase problems.

**Campus Slim LAN Arena (`infra/lan/`):**
```bash
./infra/lan/start-lan.sh \
  --primary https://arena.psutacm.com \
  --contest <your-contest-slug> \
  --token pxl_node_<token> \
  --domain arena-lan.local
```
See [`infra/lan/README.md`](lan/README.md) for optional `keepalived` Virtual IP HA failover and [`infra/DEPLOY.md`](DEPLOY.md) for Coolify production setup & emergency DOMjudge/PC² backup drills.

### 5.6 Verification & Test Commands
```bash
# Arena
npm --prefix apps/arena run typecheck
npm --prefix apps/arena run lint
npm --prefix apps/arena test
npm --prefix apps/arena run build

# IDE
npm --prefix apps/ide run typecheck
npm --prefix apps/ide run lint
npm --prefix apps/ide run build

# Go Worker
(cd apps/worker && go vet ./... && go test -race ./... && go build ./cmd/pxl-worker)

# Standalone Offline Resolver
node --test tools/resolver/resolver.test.mjs
```

### 5.7 Standalone Offline Stage Resolver (`tools/resolver`)
Export the contest's CLICS 2023-06 Event Feed from Arena (**Resolver → ⬇ CLICS Feed (.ndjson)** or `/icpc?tab=domjudge`), then run the zero-dependency offline resolver script on the auditorium laptop:
```bash
# Rehearse immediately with built-in demo contest
./tools/resolver/pxl-resolver.sh --demo

# Run on exported CLICS .ndjson (or PXL .json / Ghost .dat)
./tools/resolver/pxl-resolver.sh --feed ./contest-event-feed.ndjson --gold 1 --silver 2 --bronze 3

# Or generate official awards.json / a single portable offline .html bundle
./tools/resolver/pxl-resolver.sh --feed ./contest-event-feed.ndjson --awards-out ./awards.json --bundle ./stage-resolver.html
```
See [`tools/resolver/README.md`](../tools/resolver/README.md) for stage keyboard shortcuts and `--media` team photo setup.

---

## 6. Native Go Acceleration & High-Scale Extensions

For large campus labs (20+ bare-metal workers) or regional contests (500–2,000+ simultaneous spectators), `pxl-worker` includes two high-leverage native data-plane features and one optional regional pattern:

### 6.1 Campus LAN CAS Pull-Proxy (`pxl-worker cas-proxy`)
When 20 lab PCs boot together at minute `0:00`, fetching test cases directly from a cloud VPS can saturate campus uplink/NAT. Run a single `pxl-worker cas-proxy` on one campus machine with an NVMe SSD:
```bash
pxl-worker cas-proxy \
  --upstream "https://judge.psutacm.com" \
  --listen "0.0.0.0:8090" \
  --cas-dir "/var/lib/pxl-cas-proxy" \
  --cas-max-gb 16
```
Point campus workers at `--arenas "http://10.0.0.10:8090,https://judge.psutacm.com"`:
- **Singleflight deduplication:** Each unique SHA-256 testcase blob is pulled from cloud **once** across all concurrent lab workers, then served over 1 Gbps LAN at 100+ MB/s.
- **Zero-trust scope enforcement:** Every `/api/cas/*` request verifies its `Authorization: Bearer ...` token against upstream `/api/judge-workers/prewarm` (15s TTL), ensuring revoked or cross-contest workers never read cached secret blobs.
- **Automatic cloud failover:** If the LAN proxy machine restarts, `MultiArenaClient` transparently fails over to `https://judge.psutacm.com` in `< 1s`.

#### Sharing CAS Across a Remote Site or Second VPS Over HTTPS (`cas-proxy` + TLS)
Because LAN P2P (`--peer-listen`) intentionally blocks public IPs so secret testcases are never sent in plaintext over the public internet, use **`pxl-worker cas-proxy` behind TLS** whenever you want a second cloud VPS or a remote campus to cache testcases for its local or nearby workers:

1. **Run `cas-proxy` bound to localhost on the second VPS / remote site:**
   ```bash
   pxl-worker cas-proxy \
     --upstream "https://judge.psutacm.com" \
     --listen "127.0.0.1:8090" \
     --cas-dir "/var/lib/pxl-cas-proxy" \
     --cas-max-gb 16
   ```
2. **Terminate HTTPS in front of `127.0.0.1:8090`** with Caddy (automatic Let's Encrypt TLS) or Nginx:
   ```caddyfile
   # Caddyfile (automatic HTTPS)
   cas-vps2.example.com {
     reverse_proxy 127.0.0.1:8090
   }
   ```
   ```nginx
   # Nginx equivalent (inside your 443 ssl server block)
   location / {
     proxy_pass http://127.0.0.1:8090;
     proxy_http_version 1.1;
     proxy_set_header Host $host;
     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
     proxy_set_header X-Forwarded-Proto $scheme;
     client_max_body_size 64m;
     proxy_buffering off;
   }
   ```
3. **Point workers at the HTTPS proxy first, with automatic failover to your primary VPS:**
   ```bash
   PXL_WORKER_TOKEN="pxl_wrk_<token>" pxl-worker join \
     --arenas "https://cas-vps2.example.com,https://judge.psutacm.com" \
     --pool "official" \
     --slots 4
   ```
- **Why this is safe over the public internet:** All testcase traffic is encrypted over HTTPS; `cas-proxy` still verifies every worker's `Authorization: Bearer` token and contest scope against the primary VPS before serving any cached blob (so unauthenticated or other-contest requests are rejected); and if the second VPS goes down, every worker fails over to `https://judge.psutacm.com` in `< 1s`.

### 6.2 Zero-Copy 64 KiB Streaming Output Checker
Built-in standard ICPC checkers (`wcmp`, `ncmp`, `yesno`, `rcmp4/6/9`, `lcmp`) stream both the CAS `.ans` file and host-staged contestant stdout through 64 KiB `bufio.Reader` buffers (`checker.CheckStandardReader`), validating 50 MiB outputs in a few milliseconds with `< 2 MiB` heap allocations (zero full-file `os.ReadFile` or `strings.Fields` spikes).

### 6.3 Zero-Friction Lab Onboarding (`pxl-worker doctor`, Public Releases, USB Kits & Live Linux USB)
Before adding a random lab PC (zero Docker, zero WSL2, zero Node.js required), download `pxl-worker-usb-kit.zip` (or individual `pxl-worker-linux-amd64` / `arm64` / `windows-amd64.exe` static binaries) from **GitHub Releases** (`worker-v*` tags) or build locally via `./infra/worker/build-usb-kit.sh`:
```bash
# Check host readiness (cgroups v2, ioi/isolate, g++/python3/javac/java, PCH/CDS, CAS dir)
bash ./run-usb.sh doctor     # Linux (handles noexec USB mounts automatically)
run-usb.bat doctor           # Windows CMD (works even if PowerShell scripts are blocked)
```
- **Heavily locked-down lab PCs (AppLocker, no admin, no compilers):** Boot a Ventoy persistent **Ubuntu Live Linux USB** built with [`infra/live-usb/build-live-usb.sh`](live-usb/build-live-usb.sh) + [`infra/live-usb/provision-live-node.sh`](live-usb/provision-live-node.sh) — gives full `ioi/isolate` + cgroups v2 + PCH/CDS in ~60s without touching the lab hard drive (see [`infra/live-usb/README.md`](live-usb/README.md)).
- **Zero-Docker offline LAN Arena:** Package standalone Next.js + embedded PGlite onto a flash drive with [`infra/lan/build-portable-lan.sh`](lan/build-portable-lan.sh), or export an offline Docker `.tar` bundle with `./infra/lan/start-lan.sh --save-bundle`.

### 6.4 Leaderless LAN P2P CAS Blob Sharing (`--peer-site` / `--peer-listen` / `--peer-advertise`) & Testcase Freshness
When multiple lab PCs sit on the same campus LAN, you don't even need a dedicated `cas-proxy` box (and if you do run `cas-proxy`, P2P adds zero-single-point-of-failure redundancy):
```bash
PXL_WORKER_TOKEN="pxl_wrk_<token>" pxl-worker join \
  --arenas "https://judge.psutacm.com" \
  --pool "official" \
  --slots 4 \
  --peer-site "psut-lab-a" \
  --peer-listen "0.0.0.0:8092" \
  --peer-advertise "http://192.168.1.24:8092"
```
- **Clean mixing of Cloud VPS + multi-campus LAN workers (`--peer-site` / `PXL_PEER_SITE`):**
  - **Cloud VPS / remote home workers** simply omit `--peer-site` and `--peer-listen`: Arena returns `peers: []`, the worker leaves P2P disabled, and it spends **0 ms** dialing unreachable campus `192.168.x.x` IPs.
  - **Multiple labs or campuses** each use their own site tag (e.g. `--peer-site psut-lab-a` vs `--peer-site psut-lab-b`); peers and rotating HMAC tokens are isolated per contest scope **and** `peerSite`. (Omitting `--peer-site` while passing `--peer-listen`/`--peer-advertise` defaults to `"default"`.)
  - **Read-only LAN laptops** (firewall blocks inbound ports) can pass `--peer-site psut-lab-a` without `--peer-listen` to pull from Lab A peers without serving.
  - **Sharing CAS with remote workers or a second VPS:** LAN P2P deliberately restricts peers to private RFC1918/IPv6-ULA IPs (never plaintext secret testcases over the public internet or SSRF to public hosts). For a remote site or second cloud VPS, deploy `pxl-worker cas-proxy` behind TLS (Caddy/Nginx HTTPS) and configure `--arenas "https://cas-vps2.example.com,https://judge.psutacm.com"`.
- **Zero static secrets & strict isolation:** Arena's in-process peer registry ([`icpc-worker-peers.ts`](../apps/arena/src/lib/icpc-worker-peers.ts)) enforces strict contest-scope **and** `peerSite` equality (contest-scoped workers only see peers in the same contest and LAN site; untrusted `ide` workers never receive P2P tokens or peers), restricts advertised URLs to private RFC1918/IPv6-ULA IPs, and mints rotating 1-hour domain-separated HMAC bearer tokens (`peerAuthTokens`). Quarantined or revoked workers lose P2P access immediately.
- **Why P2P testcases are ALWAYS 100% fresh (never stale):**
  1. Testcases are **never** requested by mutable filenames like `01.in`. Every blob is addressed by the **cryptographic SHA-256 hash of its exact bytes** (`objects/sha256/<aa>/<bb>/<hash>`).
  2. When staff edits, adds, or deletes a testcase mid-contest, Arena creates brand-new leaf SHA-256s, a new `TestcaseGroupNode` (`treeHash`), and a new `ProblemRevisionManifest` (`manifestSha256`), and updates `icpc_problems.active_revision_id`.
  3. Every new submission job embeds that exact latest `manifestJson`, and `/api/judge-workers/prewarm` returns the latest `activeRevisionId` hash list.
  4. When Worker A asks LAN Peer B for the new SHA-256 hashes, Peer B either **already has the exact new bytes** or **doesn't have that hash** (returning `204 No Content` / omitting it). Peer B can **never** serve an older version because old bytes have a different SHA-256.
  5. For any hash not yet on a LAN peer, Worker A immediately falls back to `cas-proxy` or Arena, pulls **only the changed delta blob(s)**, and cryptographically verifies SHA-256 on every byte (`store.UnpackBatch`) before writing to disk. The moment **one** LAN worker downloads the new blob, every other peer pulls that fresh blob over 1 Gbps LAN.
  6. Old unreferenced testcase blobs stay harmlessly unused until each worker's 10-minute LRU pruner (`--cas-max-gb`) reclaims disk space automatically.
- **Built-in worker protection:** Each worker's P2P server caps concurrent peer transfers at `4` (returning `503` when busy so callers immediately try another peer or fall back to Arena), streams via pooled `gzip.Writer` (no RAM spikes), and trips a `30s` circuit breaker on slow or unreachable peers.
- **Campus Wi-Fi client isolation & host firewalls (what happens if P2P is blocked?):** Many university Wi-Fi networks (such as `eduroam` or guest Wi-Fi) enable **AP/client isolation** that blocks laptop-to-laptop packets, host firewalls (Windows Defender / `ufw`) may block TCP `8092`, or VLAN ACLs may isolate subnets. **Nothing breaks and zero submissions fail:** a blocked peer hits the `500ms` dial timeout (or immediate TCP reset), trips the `30s` circuit breaker so it isn't retried on every submission, and after trying at most `3` peers the worker seamlessly falls back to `cas-proxy` or your primary VPS over HTTPS and caches the blobs permanently on its local SSD.
  - **2-second pre-contest check:** From another laptop on the same network, run `curl http://<peer-lan-ip>:8092/healthz` (PowerShell: `irm http://<peer-lan-ip>:8092/healthz`). If it returns `{"ok":true,"mode":"peercas",...}`, P2P works!
  - **Workarounds if Wi-Fi is isolated:** Prefer **wired lab Ethernet** (almost never client-isolated), plug judging laptops into a cheap local switch/router, run `pxl-worker cas-proxy` on one reachable wired PC, or simply omit `--peer-site` so laptops fetch straight from your VPS with zero `500ms` dial delays.

### 6.5 Go Public Spectator SSE Fan-Out Relay (`pxl-worker sse-relay`)
For normal chapter & university contests (`<= 500` concurrent browsers), Arena's built-in incremental scoreboard delta engine (`scoreboard_delta` SSE, ~200 bytes per verdict) comfortably runs inside a single Node.js process on a 4 GB VPS.

For **regional championships (2,000–10,000+ public spectators)**, launch `pxl-worker sse-relay` in front of public scoreboard traffic:
```bash
PXL_PROJECTOR_KEY="<contest-projector-key>" pxl-worker sse-relay \
  --upstream "https://arena.psutacm.com" \
  --slug "psut-regional-2026" \
  --listen "0.0.0.0:8096" \
  --max-clients 10000
```
- **1 upstream connection → 10,000+ spectators:** Arena isolates relay streams in a dedicated quota (`MAX_RELAY_LISTENERS_PER_CONTEST = 16`) so contestant logins never evict the relay. The Go relay fans out pre-encoded frames non-blockingly across 64 subscriber shards (`< 100 MB` RAM for 10k sockets) and serves `GET /api/icpc/<slug>/scoreboard` from a singleflight RAM cache (`ETag`/`304`, debounced background warmer).
- **Double-enforced privacy boundary:** Both Arena (`x-projector-key` header-only mode) and `sse-relay` allowlist only public events (`scoreboard_delta`, `contest_update`, broadcast `clarification`) and strip any team/user-scoped events (`submission_progress`, `submission_verdict`). Rotating/revoking the projector key immediately purges the cached scoreboard.

### 6.6 Cloud ↔ LAN Background Sync Daemon (`pxl-worker cluster-sync`)
Run alongside a Slim LAN Arena (`infra/lan/docker-compose.lan.yml --profile sync`, ~15 MB Alpine container) for continuous, low-footprint bidirectional synchronization:
```bash
PXL_NODE_TOKEN="pxl_node_<token>" pxl-worker cluster-sync \
  --primary "https://judge.psutacm.com" \
  --local "http://127.0.0.1:3000" \
  --contest-id "<contest-uuid>" \
  --health-listen "127.0.0.1:8095"
```
- Adaptive cadence (`500ms` active → `3s` idle), event-first sync before CAS delta sync, zero-recompression gzip pass-through with automatic HTTP `413` batch bisection, and post-partition Bucketed Event Merkle anti-entropy.

---

## 7. Scaling Up: How to Add More Workers Safely (and Why It Won't Crash Anything)

### 7.1 Adding More Workers Step-by-Step
1. **Mint one unique token per worker instance** in Arena **Admin Studio → Judge Workers & Queue** (do **not** reuse the same token across two running workers — each token maps 1:1 to a `judge_workers.id` row).
2. **Choose the right pool:**
   - `reference`: 1–2 standardized fast machines (used as canonical hardware for gray-zone `[0.70*TL, 1.35*TL]` tie-breaking).
   - `official`: any number of extra lab PCs, laptops, or cloud VMs (Linux bare-metal, Windows WSL2, or Docker `--privileged`).
   - `ide`: optional dedicated pool for `ide.psutacm.com` / Arena IDE runs (never receives secret contest testcases).
3. **Set `--slots` conservatively:** Default is `max(1, numCPU/2)` (e.g. `2` slots on a 4-core laptop, `4` slots on an 8-core lab PC) so compilation + sandboxed runs stay crisp without CPU thrashing.
4. **Multiple workers on the same machine?** Usually you only need **1** `pxl-worker` process with `--slots N`. If you do run two worker processes on the same host (e.g., one `official` + one `ide`), you can safely point both at the **same `--cas-dir`** — CAS writes are atomic (`tmp` → `chmod 0444` → `rename`), so they never pull testcases twice or corrupt each other.
5. **Joining extra laptops on the same LAN:** Pass `--arenas "http://<cas-proxy-ip>:8090,https://judge.psutacm.com"` and/or enable `--peer-site <lab-name> --peer-listen 0.0.0.0:8092 --peer-advertise http://<this-laptop-lan-ip>:8092`.

#### Quick Recipe: Connect a Random PC or Laptop to Your VPS Contest
No VPN, no Tailscale, no port-forwarding, and no Docker required — the laptop makes outbound HTTPS requests to your VPS (port `443`) just like a normal browser:

1. **Create a token on your VPS:** Open your contest in Arena → **Admin Studio → Judge Workers & Queue → + Add Worker**, give it a name (e.g. `My-Laptop`), choose pool `official`, and copy the `pxl_wrk_...` token.
2. **Download the worker binary** (or `pxl-worker-usb-kit.zip`) from **GitHub Releases** (`worker-v*`) onto the PC/laptop.
3. **Run one command** (omit `--peer-site` / `--peer-listen` for a standalone home/remote laptop; only add `--peer-site` if multiple laptops share the same local Wi-Fi/LAN):
   ```bash
   # Linux / macOS / USB kit
   PXL_WORKER_TOKEN="pxl_wrk_<token>" ./pxl-worker join \
     --arenas "https://<your-vps-domain>" \
     --name "My-Laptop" \
     --pool "official" \
     --slots 2
   ```
   ```powershell
   # Windows PowerShell (zero WSL2, zero Docker, zero admin)
   $env:PXL_WORKER_TOKEN="pxl_wrk_<token>"
   .\pxl-worker-windows-amd64.exe join --arenas "https://<your-vps-domain>" --name "My-Laptop" --pool "official" --slots 2
   ```
   ```bash
   # Optional: Docker on Linux
   docker run -d --restart unless-stopped --privileged --cgroupns=private \
     -e PXL_WORKER_TOKEN="pxl_wrk_<token>" \
     -v pxl-worker-cas:/var/lib/pxl-cas \
     ghcr.io/psut-acm-student-chapter/pxl-worker:latest \
     join --arenas "https://<your-vps-domain>" --name "My-Laptop" --pool "official" --slots 2
   ```
4. **Verify:** Within ~5 seconds the laptop appears as **Online** in **Admin Studio → Judge Workers & Queue**, pre-warms contest testcases into its local cache, and immediately starts judging submissions. To stop it safely later, press `Ctrl+C` (it drains any in-flight submission first) or click **Drain / Revoke** in Admin Studio.

### 7.2 Why Adding 10, 30, or 50+ Workers Does Not Overload Arena or Postgres
Unlike legacy judge systems where adding judgehosts amplifies DB locks and testcase BLOB reads, PXL is engineered so adding workers increases throughput **linearly without crashing the control plane**:

| Historical Failure Mode | How PXL Prevents It |
| --- | --- |
| **DB row-lock pileup during claims** | Lock-free candidate snapshot + 1-row conditional `UPDATE` with worker-spread hashing (`#588`) — zero multi-row `FOR UPDATE` locks held in Postgres. |
| **Idle polling / thundering-herd storm** | Long-poll claimer (`1` claimer loop per worker, not `N` per slot) + targeted wakeups that wake only **1–2 matching workers** per enqueued job (`#587`), plus adaptive `1..4` micro-batching under burst load (`#589`). |
| **Heartbeat write flood** | Heartbeats are coalesced in Arena RAM (`icpc-worker-heartbeat-buffer.ts`) and flushed in bulk, rather than 1 DB update per worker every 3s. |
| **Testcase download storm at Minute 0:00** | Testcases never touch Postgres. Workers pre-warm before contest start via compact bitset packfiles (`cas-proxy` singleflight + Leaderless LAN P2P CAS `#591`), so 30 lab laptops download each testcase from the VPS **once**. |
| **Worker laptop unplugged / Wi-Fi drop** | Non-extendable lease expires in ~15s and another healthy worker reclaims the job automatically; late results from the old laptop are fenced with `409 Conflict` (`attempt_epoch`). |
| **Brief Arena deploy / restart** | Completed verdicts are spooled atomically to `<cas-dir>/pending-results/` (`#590`) and replayed with jittered backoff when Arena returns — zero lost verdicts and zero reconnect storms. |
| **Public spectator or IDE spike** | `pxl-worker sse-relay` (`#592`) pins Arena to 1 upstream stream for 10k spectators, and Contest Protection Mode sheds anonymous IDE traffic (`503`) before parsing request bodies. |

---

## 8. Stress-Testing & Chaos Drills Before Contest Day (`tools/icpc-lab`)

Never guess how your VPS or campus lab will hold up — test it with real C++/Python/Java submissions, live SSE spectators, real TCP network cuts (Shopify Toxiproxy), and extra physical laptops via [`tools/icpc-lab/`](../tools/icpc-lab/README.md):

```bash
# Local 4 GB VPS simulation + local workers + LAN CAS proxy + Light/Dark Live Web UI (http://127.0.0.1:7070)
./tools/icpc-lab/start-lab.sh --preset 4gb --with-workers --with-cas-proxy

# Add --with-lan to test Cloud <-> LAN sync cuts and verify 100% scoreboard parity on reconnect
./tools/icpc-lab/start-lab.sh --preset 4gb --with-workers --with-cas-proxy --with-lan
```

- **Safety built in:** Hard-blocks all `*.psutacm.com` production domains and refuses non-local databases unless `--allow-staging-db` is explicitly passed.
- **Built-in drills:** Steady Regional, Minute 0:00 Stampede, Auto-Ramp ("Push to Breaking Point"), Campus ISP Outage Drill, Frozen/Crashing Judge (`409` epoch fencing), and copy-paste **Connect Extra Laptops** commands (Linux/macOS, Windows PowerShell/CMD, Docker) with optional Chaos Proxy routing.
- **Automated proof:** Continuously checks 5 hard correctness invariants (Zero Stuck Submissions, Zero Lost Submissions, 100% Ground-Truth Verdict Accuracy, Cloud↔LAN Scoreboard Parity, and Rogue Worker Fencing) and exports shareable Markdown/JSON benchmark reports.



