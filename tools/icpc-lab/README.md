# PXL ICPC Lab

Real-load, network-chaos, rogue-worker, and multi-host testing harness for **PXL Native ICPC Judging** — with a Light/Dark Live Web UI and Interactive Topology Canvas (`http://127.0.0.1:7070`).

> **Safety Built In:** `icpc-lab` hard-blocks all `*.psutacm.com` production domains and refuses non-local databases unless explicitly targeting a dedicated staging database with `--allow-staging-db`.

## Option A: Run Without Cloning the Repo (Standalone Binary)

No Git clone, no Node, and no Docker required when testing against a staging or LAN Arena:

1. Download the standalone `icpc-lab` binary for your OS (`linux-amd64`, `linux-arm64`, `darwin-arm64`, `darwin-amd64`, or `windows-amd64.exe`) from **GitHub Releases** (`icpc-lab-v*`).
2. In your staging or LAN Arena, open **`/icpc/<slug>/admin/load-test`** → provision load-test teams → click **Download `.lab-manifest.json`**.
3. Start the Live UI:
   ```bash
   # Either pass the manifest directly:
   ./icpc-lab serve --manifest ./lab-manifest.json --listen 127.0.0.1:7070

   # Or launch with no flags and drag-and-drop .lab-manifest.json in the browser:
   ./icpc-lab serve
   ```
4. Open **http://127.0.0.1:7070**, pick a **Quick Preset** (e.g. **300-Team Kickoff**, **Freeze Surge (300)**, **Quick Smoke (30)**, or **Find Breaking Point**), and watch both `icpc-lab` and Arena's live topology canvas react in real time.

## Option B: Quick Start (Local Docker + VPS Cap)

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

## Headless CLI Benchmark Mode

```bash
# Works with either a downloaded release binary or local `go build -o icpc-lab ./cmd/icpc-lab`
./icpc-lab run \
  --manifest .lab-manifest.json \
  --scenario kickoff_300 \
  --duration 120s \
  --report-md report.md
```

Available presets: `quick_smoke`, `steady_regional`, `kickoff_300`, `freeze_surge_300`, `ide_storm`, `minute_zero_rush`, `isp_blackout`, `rogue_worker_drill`, `push_to_break`.

Pass `--report-url <arena-telemetry-url>` with `PXL_LOADTEST_RUN_TOKEN` in the environment (preferred over `--run-token` so the token stays out of shell history, or include `reportUrl` + `runToken` in `.lab-manifest.json`) to stream live 2-second metrics straight into Arena's Staging Load-Test Studio canvas.

## Cleanup (Local Docker Mode)

```bash
docker compose -f tools/icpc-lab/docker-compose.yml --profile cas-proxy --profile lan --profile workers down -v
rm -rf tools/icpc-lab/.lab-data tools/icpc-lab/.lab-manifest.json
```
