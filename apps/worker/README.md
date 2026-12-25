# `pxl-worker` — PXL Native Judging Worker & LAN CAS Pull-Proxy

Single-binary, zero-dependency static Go binary for the PXL Native Judging Platform. Connects outbound over HTTPS (port 443, no Tailscale/VPN or Docker required) to one or more Arena nodes (`--arenas http://lan-proxy:8090,https://judge.psutacm.com`) and executes contest submissions, IDE sample runs, and shadow testcase previews inside `ioi/isolate` with a 64 KiB zero-copy streaming output checker.

## Quick Start

1. In Arena Contest Admin Studio → **Judge Workers & Queue**, click **+ Add Worker** and generate a join token.
2. Check host readiness (cgroups v2, `isolate`, compilers, PCH fast-lane, CAS permissions):
   ```bash
   pxl-worker doctor
   ```
3. Run on any machine:

### Bare-Metal Linux (Recommended — Zero Docker)
```bash
sudo ./infra/worker/install-linux.sh \
  --arenas "https://judge.psutacm.com" \
  --token "pxl_wrk_..." \
  --name "Lab-301-PC01" \
  --pool "official" \
  --slots 4
```

### Portable USB Flash Drive (Locked-Down Lab PCs — Zero Docker, Zero WSL2, Zero Sudo)
Download `pxl-worker-usb-kit.zip` from **GitHub Releases** (tagged `worker-v*`) or build it locally with `./infra/worker/build-usb-kit.sh`, unzip onto any flash drive, and run:
```bash
# Linux (auto-copies off noexec USB mounts and falls back to --isolation process if non-root)
PXL_WORKER_TOKEN="pxl_wrk_..." bash ./run-usb.sh join \
  --arenas "https://judge.psutacm.com" --name "Lab-301-PC01" --pool "official" --slots 2
```
```powershell
# Windows (native pxl-worker-windows-amd64.exe — zero WSL2, zero Docker, zero admin)
$env:PXL_WORKER_TOKEN="pxl_wrk_..."
.\run-usb.ps1 -Arenas "https://judge.psutacm.com" -Name "Lab-301-Win01" -Pool "official" -Slots 2
# Or CMD (works even when PowerShell ExecutionPolicy is Restricted):
# set PXL_WORKER_TOKEN=pxl_wrk_... && run-usb.bat join --arenas https://judge.psutacm.com --pool official --slots 2
```
*Tip:* Save your token into `pxl-worker.env` next to `run-usb.sh`/`run-usb.bat` to launch with zero arguments. For strict `ioi/isolate` sandboxing on heavily locked-down lab PCs, see [`infra/live-usb/README.md`](../../infra/live-usb/README.md).

### Windows (Zero Docker via WSL2)
```powershell
./infra/worker/join-wsl2.ps1 `
  -Arenas "https://judge.psutacm.com" `
  -Token "pxl_wrk_..." `
  -Name "Lab-301-Win01" `
  -Pool "official" `
  -Slots 4
```

### Docker (Optional)
```bash
docker run -d --restart unless-stopped --privileged --cgroupns=private \
  -v pxl-worker-cas:/var/lib/pxl-cas \
  ghcr.io/psut-acm-student-chapter/pxl-worker:latest \
  join --arenas "https://judge.psutacm.com" --token "pxl_wrk_..." --pool "official" --slots 4
```

## Campus LAN CAS Pull-Proxy (`cas-proxy`)

Run a single `pxl-worker cas-proxy` on one campus lab machine (with NVMe SSD) so 20+ lab workers never saturate your cloud VPS upload link or campus NAT:

```bash
pxl-worker cas-proxy \
  --upstream "https://judge.psutacm.com" \
  --listen "0.0.0.0:8090" \
  --cas-dir "/var/lib/pxl-cas-proxy" \
  --cas-max-gb 16
```

Then point every lab worker at the LAN proxy first, with automatic failover directly to the cloud portal:

```bash
PXL_WORKER_TOKEN="pxl_wrk_..." pxl-worker join \
  --arenas "http://10.0.0.10:8090,https://judge.psutacm.com" \
  --pool "official" \
  --slots 4
```

- **Per-SHA-256 Singleflight Deduplication:** Even if 20 workers request the exact same problem package at minute 0:00, the proxy fetches each unique SHA-256 blob from cloud **once** and fans it out over 1 Gbps LAN at 100+ MB/s.
- **Strict Upstream Auth & Scope Isolation:** Every `/api/cas/*` request requires a valid `Authorization: Bearer ...` token verified against upstream Arena (`GET /api/judge-workers/prewarm` with 15s scope cache); unauthenticated or cross-contest tokens are rejected or forwarded directly to upstream and never served cached secret blobs.
- **Health & Metrics:** `GET http://10.0.0.10:8090/healthz` reports `casHits`, `casMisses`, `upstreamBlobFetches`, and `singleflightCoalesced`.

### Remote Site / Second VPS Over HTTPS (`cas-proxy` + Caddy/Nginx)

LAN P2P blocks public IPs so secret testcases never travel in plaintext over the internet. To share cached testcases across a second VPS or a remote site safely, bind `cas-proxy` to `127.0.0.1:8090` behind TLS (e.g. Caddy `cas-vps2.example.com { reverse_proxy 127.0.0.1:8090 }`) and point workers there first:

```bash
# On the second VPS (behind Caddy/Nginx HTTPS on cas-vps2.example.com):
pxl-worker cas-proxy --upstream "https://judge.psutacm.com" --listen "127.0.0.1:8090" --cas-dir "/var/lib/pxl-cas-proxy"

# On workers using that remote cache (automatic <1s failover to primary VPS):
PXL_WORKER_TOKEN="pxl_wrk_..." pxl-worker join \
  --arenas "https://cas-vps2.example.com,https://judge.psutacm.com" \
  --pool "official" \
  --slots 4
```
Every request stays encrypted via HTTPS, `cas-proxy` still checks each worker's bearer token and contest scope against the primary VPS, and full Caddy + Nginx snippets live in [`infra/NATIVE_JUDGING_GUIDE.md`](../../infra/NATIVE_JUDGING_GUIDE.md#sharing-cas-across-a-remote-site-or-second-vps-over-https-cas-proxy--tls).

## Cloud <-> LAN Background Sync (`cluster-sync`)

Run alongside a Slim LAN Arena (`infra/lan/docker-compose.lan.yml` `--profile sync`) for fast, low-footprint bidirectional HLC/Merkle event & CAS synchronization:

```bash
PXL_NODE_TOKEN="pxl_node_..." pxl-worker cluster-sync \
  --primary "https://judge.psutacm.com" \
  --local "http://127.0.0.1:3000" \
  --contest-id "<contest-uuid>" \
  --health-listen "127.0.0.1:8095"
```

- **Adaptive cadence:** `500ms` during active contest traffic, stepping down to `3s` when idle (zero event pulls when watermarks match).
- **Zero-recompression CAS delta sync:** Syncs missing 4-level Merkle DAG blobs via gzip pass-through only when `contestSnapshotHash` changes.
- **Post-partition Merkle anti-entropy:** Automatically repairs out-of-order/diverged buckets after network cuts with ±30% jittered backoff.

## Leaderless LAN P2P CAS Blob Sharing (`--peer-site` / `--peer-listen` / `--peer-advertise`)

Eliminate any single point of failure in campus labs by letting trusted contest workers on the **same LAN** share verified CAS testcases directly with each other at 1 Gbps:

```bash
PXL_WORKER_TOKEN="pxl_wrk_..." pxl-worker join \
  --arenas "https://judge.psutacm.com" \
  --pool "official" \
  --slots 4 \
  --peer-site "psut-lab-a" \
  --peer-listen "0.0.0.0:8092" \
  --peer-advertise "http://192.168.1.24:8092"
```

- **Zero wasted dials when mixing VPS + Campus LAN workers (`--peer-site` / `PXL_PEER_SITE`):**
  - **Cloud VPS / home laptops (omit `--peer-site` and `--peer-listen`):** Arena returns `peers: []` and the worker skips P2P completely — **0 ms** wasted trying to dial unreachable campus `192.168.x.x` IPs.
  - **Multiple labs / campuses:** Tag each LAN separately (`--peer-site psut-lab-a`, `--peer-site psut-lab-b`). Peers and rotating HMAC tokens are strictly isolated per contest scope **and** `peerSite`. (If you pass `--peer-listen`/`--peer-advertise` without `--peer-site`, it defaults to `"default"`.)
  - **Read-only LAN laptop (firewall blocks inbound ports):** Pass `--peer-site psut-lab-a` without `--peer-listen` to pull from Lab A peers without serving.
  - **Remote workers / second VPS:** LAN P2P intentionally blocks public IPs (no plaintext secret testcases over the public internet, no NAT traversal, no SSRF). To share CAS across a second VPS or remote site, run `pxl-worker cas-proxy` behind TLS (Caddy/Nginx HTTPS) and pass `--arenas "https://cas-vps2.example.com,https://judge.psutacm.com"`.
- **Zero static secrets:** Arena issues rotating 1-hour HMAC bearer tokens (`peerAuthTokens`) strictly to online, trusted non-IDE contest workers (scoped to both contest and `peerSite`) and restricts advertised peer URLs to private RFC1918/IPv6-ULA IPs.
- **Always 100% fresh testcases (never stale):** Blobs are fetched by **exact cryptographic SHA-256 hash**, never mutable filenames. Editing a testcase mid-contest creates brand-new leaf/tree/manifest SHA-256 hashes; peers without the new hash return `204` (never old bytes), triggering an immediate fallback to `cas-proxy` or Arena, SHA-256 verification on write, and instant 1 Gbps LAN sharing once the first peer pulls the delta. Old unreferenced blobs are pruned automatically by the 10-minute LRU quota (`--cas-max-gb`).
- **Self-verifying & fault-tolerant:** Every peer blob is verified against its SHA-256 hash before touching disk; each peer caps concurrent transfers at `4` (returning `503` when busy), and slow/unreachable peers trip a `30s` circuit breaker with automatic fallback to `cas-proxy` or Arena.
- **What if campus Wi-Fi blocks laptop-to-laptop traffic?** Many university Wi-Fi SSIDs (e.g. `eduroam` / guest Wi-Fi) enable **AP/client isolation**, host firewalls block port `8092`, or VLAN ACLs separate rooms. **Nothing breaks:** each blocked peer fails fast (`500ms` dial timeout), is skipped for `30s`, and the worker automatically falls back to `cas-proxy` or your main VPS over HTTPS and caches the testcases locally on SSD. Verify P2P reachability before contest day with `curl http://<peer-lan-ip>:8092/healthz` from another laptop — if blocked, use wired lab Ethernet, a dedicated local switch/router, a wired `cas-proxy` box, or omit `--peer-site` so workers pull straight from the VPS with zero dial overhead.

## Adding a Random PC or Laptop to Your VPS Contest

No VPN, no Tailscale, no port-forwarding, and no Docker required — every worker makes normal outbound HTTPS calls to your VPS (`:443`):

1. **Create a unique token on your VPS:** Open Arena → **Admin Studio → Judge Workers & Queue → + Add Worker**, give the machine a name (e.g. `My-Laptop`), pick pool `official`, and copy its `pxl_wrk_...` token. *(Mint one separate token per machine — never reuse the same token on two running workers.)*
2. **Download `pxl-worker`** (or `pxl-worker-usb-kit.zip`) from **GitHub Releases** (`worker-v*`) onto the PC/laptop.
3. **Run one command** (leave `--peer-site` off for a standalone home/remote PC; only add `--peer-site` when 5+ machines share an unisolated campus LAN):
   ```bash
   # Linux / macOS
   PXL_WORKER_TOKEN="pxl_wrk_<token>" ./pxl-worker join \
     --arenas "https://<your-vps-domain>" --name "My-Laptop" --pool "official" --slots 2
   ```
   ```powershell
   # Windows PowerShell (zero WSL2, zero Docker, zero admin)
   $env:PXL_WORKER_TOKEN="pxl_wrk_<token>"
   .\pxl-worker-windows-amd64.exe join --arenas "https://<your-vps-domain>" --name "My-Laptop" --pool "official" --slots 2
   ```
   ```bash
   # Optional: Docker on Linux
   docker run -d --restart unless-stopped --privileged --cgroupns=private \
     -e PXL_WORKER_TOKEN="pxl_wrk_<token>" -v pxl-worker-cas:/var/lib/pxl-cas \
     ghcr.io/psut-acm-student-chapter/pxl-worker:latest \
     join --arenas "https://<your-vps-domain>" --name "My-Laptop" --pool "official" --slots 2
   ```
4. **Confirm & stop safely:** Within ~5 seconds the PC shows **Online** in Admin Studio, pre-warms contest testcases into its local cache, and starts judging. Press `Ctrl+C` (drains any in-flight job cleanly) or click **Drain / Revoke** in Admin Studio when finished.

### Why Scaling Up Won't Crash Arena or Postgres

- **Sharing one machine:** Prefer raising `--slots` on a single `pxl-worker` process (`default = max(1, numCPU/2)`). If you run multiple workers on the same host (e.g. `official` + `ide`), they can safely share the exact same `--cas-dir` without pulling testcases twice because CAS writes are atomic (`tmp` → `chmod 0444` → `rename`).
- **Control-plane protection:** Workers use a single long-poll claimer loop per host, targeted wakeups (`1–2` workers woken per job), lock-free 1-row conditional DB claims, adaptive `1..4` micro-batching under deep queues, coalesced RAM heartbeats, local disk verdict spooling (`<cas-dir>/pending-results/`) during brief outages, and CAS/P2P testcase offloading. See [`infra/NATIVE_JUDGING_GUIDE.md`](../../infra/NATIVE_JUDGING_GUIDE.md#7-scaling-up-how-to-add-more-workers-safely-and-why-it-wont-crash-anything) for the full breakdown.

## Public Spectator SSE Fan-Out Relay (`sse-relay`)

Serve 10,000+ live public scoreboard spectators from **1** upstream Arena SSE connection and a singleflight RAM scoreboard cache:

```bash
PXL_PROJECTOR_KEY="..." pxl-worker sse-relay \
  --upstream "https://arena.psutacm.com" \
  --slug "psut-regional-2026" \
  --listen "0.0.0.0:8096" \
  --max-clients 10000
```

- **Strict privacy boundary:** Both Arena (`x-projector-key` stream mode) and `sse-relay` allowlist only public events (`scoreboard_delta`, `contest_update`, broadcast `clarification`) and strip any team/user-scoped events.
- **Endpoints:** `GET /api/icpc/<slug>/stream`, `GET /api/icpc/<slug>/scoreboard` (RAM-cached with `ETag`/`304`), and `GET /healthz`.

## Development, Benchmarks & Static Releases
```bash
cd apps/worker
go vet ./...
go test -race ./...
go test -run=^$ -bench=BenchmarkCheckStandardReader50MB -benchtime=1x -benchmem ./internal/checker
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/pxl-worker ./cmd/pxl-worker
./bin/pxl-worker doctor
./bin/pxl-worker calibrate
```

