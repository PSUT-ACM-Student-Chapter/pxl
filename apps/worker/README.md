# `pxl-worker` — PXL Native Judging Worker

Single-binary, zero-dependency Go worker for the PXL Native Judging Platform. Connects outbound over HTTPS (port 443, no Tailscale/VPN required) to one or more Arena nodes (`--arenas https://lan.arena.psutacm.com,https://arena.psutacm.com`) and executes contest submissions, IDE sample runs, and shadow testcase previews inside `ioi/isolate`.

## Quick Start

1. In Arena Contest Admin Studio → **Judge Workers & Queue**, click **+ Add Worker** and generate a join token.
2. Run on any machine:

### Bare-Metal Linux (Recommended — Zero Docker)
```bash
sudo ./infra/worker/install-linux.sh \
  --arenas "https://arena.psutacm.com" \
  --token "pxl_wrk_..." \
  --name "Lab-301-PC01" \
  --pool "official" \
  --slots 4
```

### Windows (Zero Docker via WSL2)
```powershell
./infra/worker/join-wsl2.ps1 `
  -Arenas "https://arena.psutacm.com" `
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
  join --arenas "https://arena.psutacm.com" --token "pxl_wrk_..." --pool "official" --slots 4
```

## Development & Tests
```bash
cd apps/worker
go vet ./...
go test -race ./...
go build -o bin/pxl-worker ./cmd/pxl-worker
./bin/pxl-worker calibrate
```
