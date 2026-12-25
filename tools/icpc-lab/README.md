# PXL ICPC Lab

Real-load, network-chaos, rogue-worker, and multi-host testing harness for **PXL Native ICPC Judging** — with a simple Light/Dark Live Web UI (`http://127.0.0.1:7070`).

> **Safety Built In:** `icpc-lab` hard-blocks all `*.psutacm.com` production domains and refuses non-local databases unless explicitly targeting a dedicated staging database with `--allow-staging-db`.

## Quick Start (Local Docker + VPS Cap)

```bash
# 4 GB VPS simulation + local heterogeneous workers + LAN CAS cache + Live UI
./tools/icpc-lab/start-lab.sh --preset 4gb --with-workers --with-cas-proxy
```

Then open **http://127.0.0.1:7070** in your browser.

### Available Flags
- `--preset 2gb | 4gb | 8gb` — enforces realistic VPS CPU & RAM limits on Arena and Postgres.
- `--with-cas-proxy` — adds the LAN CAS edge cache (`:8090`) and wires local workers through it.
- `--with-lan` — adds a full local LAN Arena (`:3001`), LAN Postgres (`:55433`), and `pxl-worker cluster-sync` (`:8095`) routed through Toxiproxy so you can cut the Cloud↔LAN link live and verify 100% scoreboard parity after reconnect.
- `--with-workers` — adds a heterogeneous worker fleet (Reference, Fast Official, CPU-throttled Slow Official, and IDE pools).

## Connecting Extra Laptops / PCs from CMD or Terminal

1. Open the **3. Connect Extra Laptops** tab in the Live UI.
2. Pick the pool (`official`, `reference`, or `ide`).
3. Optional: check **Route laptops through Chaos Proxy** to inject live Wi-Fi latency and packet drops onto physical laptops.
4. Click **Copy** for **Linux / macOS**, **Windows (PowerShell or CMD)**, or **Docker** and paste on the laptop!

## Testing Against a Staging VPS

```bash
# 1. Seed a synthetic contest into your STAGING database (never production!)
NODE_PATH="$(pwd)/apps/arena/node_modules" \
DATABASE_URL="postgresql://..." \
APP_SECRET="<32+ char staging APP_SECRET>" \
SESSION_SECRET="<32+ char staging SESSION_SECRET>" \
PXL_CAS_DIR="/path/to/staging/cas" \
  ./apps/arena/node_modules/.bin/tsx --tsconfig apps/arena/tsconfig.json \
    tools/icpc-lab/scripts/seed-lab-contest.ts \
      --allow-staging-db \
      --target https://staging-arena.example.com \
      --teams 120 \
      --out tools/icpc-lab/.lab-manifest.json

# 2. Launch the Live UI pointed at the staging manifest
./tools/icpc-lab/start-lab.sh --target https://staging-arena.example.com
```

## Headless CLI Benchmark Mode

```bash
cd tools/icpc-lab
go build -o icpc-lab ./cmd/icpc-lab
./icpc-lab run --manifest .lab-manifest.json --scenario push_to_break --duration 120s --report-md report.md
```

Available presets: `steady_regional`, `minute_zero_rush`, `isp_blackout`, `rogue_worker_drill`, `push_to_break`.

## Cleanup

```bash
docker compose -f tools/icpc-lab/docker-compose.yml --profile cas-proxy --profile lan --profile workers down -v
rm -rf tools/icpc-lab/.lab-data tools/icpc-lab/.lab-manifest.json
```
