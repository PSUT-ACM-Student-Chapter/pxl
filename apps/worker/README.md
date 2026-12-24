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

## Leaderless LAN P2P CAS Blob Sharing (`--peer-listen` / `--peer-advertise`)

Eliminate any single point of failure in campus labs by letting trusted contest workers share verified CAS testcases directly with each other over 1 Gbps LAN:

```bash
PXL_WORKER_TOKEN="pxl_wrk_..." pxl-worker join \
  --arenas "https://judge.psutacm.com" \
  --pool "official" \
  --slots 4 \
  --peer-listen "0.0.0.0:8092" \
  --peer-advertise "http://192.168.1.24:8092"
```

- **Zero static secrets:** Arena issues rotating 1-hour HMAC bearer tokens (`peerAuthTokens`) strictly to online, trusted non-IDE contest workers and restricts advertised peer URLs to private RFC1918/loopback IPs.
- **Self-verifying & fault-tolerant:** Every peer blob is verified against its SHA-256 hash before touching disk; slow or unreachable peers trip a 30s circuit breaker and fall back automatically to `cas-proxy` or Arena.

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

