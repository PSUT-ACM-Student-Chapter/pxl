# PXL Native Judging Platform — Architecture, Decisions & Operations Guide

A permanent engineering & operations reference for the **PXL Native Judging Platform** (`apps/arena`, `apps/worker`, `apps/ide`, `infra/worker/`, `infra/lan/`). It explains **why** each architectural decision was made, **how** the system behaves under failures, and **every command** needed to develop locally and run live hybrid contests.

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

### 3.4 Anti-Zombie Worker Leases ("Worker Stuck While Still Pinging")
- **Claim:** Postgres `SELECT ... FOR UPDATE SKIP LOCKED` updates `status = 'running'`, increments fencing token `attempt_epoch`, and releases the DB lock in <5 ms.
- **Progress-Coupled Heartbeats + Non-Extendable Stage Caps:** Heartbeats report `(job_id, attempt_epoch, stage, progress_index)`. A Hashed Timing Wheel enforces strict per-stage ceilings (compile cap, per-testcase cap, total job cap) that **cannot be extended by empty pings**.
- **Fencing (`attempt_epoch`):** Late result uploads from a previously stuck worker return `409 Conflict` and are discarded.
- **Auto-Quarantine & Poison-Pill Guard:** 2 consecutive internal errors/revocations quarantine a misbehaving worker; 3 distinct healthy workers failing internally on the same submission flag it `JUDGE_ERROR` for human judges so one bad submission never loops forever.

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
| `--cas-dir` | `PXL_CAS_DIR` | `/var/lib/pxl-cas` | Local immutable CAS + compile cache dir |
| `--cas-max-gb` | `PXL_CAS_MAX_GB` | `4` | Local LRU disk cap (GiB) |
| `--isolation` | `PXL_ISOLATION` | `auto` | `auto`, `isolate` (production Linux/WSL2), or `process` (local dev only) |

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

### 6.4 Optional Regional SSE Fan-Out Hub (2,000+ Simultaneous Spectators)
For normal chapter & university contests (`<= 500` concurrent browsers), Arena's built-in incremental scoreboard delta engine (`scoreboard_delta` SSE, ~200 bytes per verdict) comfortably runs inside a single Node.js process on a 4 GB VPS.

If hosting a **regional championship (2,000–10,000+ public spectators)**, put a thin Go SSE fan-out relay in front of `/api/icpc/[slug]/stream`:
1. The Go relay opens **one** upstream SSE connection per active contest to `https://judge.psutacm.com/api/icpc/<slug>/stream` (plus caches the latest `GET /api/icpc/<slug>/scoreboard` JSON in memory).
2. Each spectator browser connects to the Go relay (`~8 KB` per goroutine — 10,000 connections use `< 100 MB` RAM!).
3. Every `scoreboard_delta` event pushed by Arena is fanned out lock-free across all 10,000 sockets in `< 1 ms`, keeping Node.js connection count pinned to `1` regardless of public spectator traffic.


