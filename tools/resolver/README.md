# PXL ICPC Resolver (`tools/resolver`)

A standalone, **100% offline, zero-dependency** closing-ceremony Resolver and `awards.json` generator modeled on the official **ICPC Tools Resolver** (`resolver.sh` / `awards.sh`).

Runs on any auditorium or stage laptop with **Node.js 20+** — no `npm install`, no internet, no database, and no external CDNs.

## Quick Start

### 1. Rehearse on the projector right now (no files needed)
```bash
./tools/resolver/pxl-resolver.sh --demo
```

### 2. Run on a real contest export
Download the **CLICS Event Feed (`.ndjson`)** from PXL Arena (**Resolver → ⬇ CLICS Feed (.ndjson)** or `/icpc?tab=domjudge` → **DOWNLOAD CLICS EVENT FEED**), or export from DOMjudge / PC², then run:
```bash
./tools/resolver/pxl-resolver.sh \
  --feed ./psut-2026-event-feed.ndjson \
  --gold 1 --silver 2 --bronze 3
```
*(Also accepts PXL Contest `.json` exports and Ghost `.dat` files automatically!)*

### 3. Generate official ICPC `awards.json` (headless)
```bash
./tools/resolver/pxl-resolver.sh \
  --feed ./psut-2026-event-feed.ndjson \
  --gold 4 --silver 4 --bronze 4 \
  --awards-out ./awards.json
```

### 4. Build a single portable offline `.html` file (for a USB stick)
```bash
./tools/resolver/pxl-resolver.sh \
  --feed ./psut-2026-event-feed.ndjson \
  --bundle ./psut-2026-resolver-stage.html
```
Double-click `psut-2026-resolver-stage.html` in Chrome/Firefox/Edge on any locked-down auditorium PC — zero server or internet required.

---

## CLI Options

| Flag | Description |
| --- | --- |
| `--feed`, `-f <path>` | Input contest file: CLICS `.ndjson`, PXL Arena `.json`, or Ghost `.dat` |
| `--demo` | Launch with the built-in 14-team rehearsal contest (no file needed) |
| `--freeze <minutes>` | Override freeze window length in minutes (e.g. `60` for last-hour freeze) |
| `--gold <n>` / `--silver <n>` / `--bronze <n>` | Medal counts (defaults: `1` / `2` / `3`) |
| `--include-unofficial` | Include unofficial/guest teams on the board (shown with `—` rank; never steal official medals or First-to-Solve) |
| `--awards-config <path>` | JSON array of custom awards (`[{ id, citation, team_ids }]`) appended to `awards.json` and the Awards overlay |
| `--awards-out <path>` | Write ICPC Tools-compatible `awards.json` and exit (unless `--bundle` is also passed) |
| `--bundle <path>` | Write a self-contained single-file offline `.html` stage bundle and exit |
| `--media <dir>` | Serve optional team photos in live server mode (ignored in standalone `--bundle` files) |
| `--port`, `-p <num>` | Local HTTP server port (default `8088`, bound to `127.0.0.1` only) |
| `--no-open` | Start the local stage server without auto-opening a browser window |
| `--help`, `-h` | Show CLI usage |

While the local server is running, it exposes:
- `http://127.0.0.1:<port>/` — Interactive projector stage UI
- `http://127.0.0.1:<port>/awards.json` — Computed CLICS `awards.json`

---

## Stage Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` / `→` / `Enter` | Next step (Highlight pending cell → Reveal AC/WA & climb rank → Finalize team) |
| `←` / `Backspace` | Undo step |
| `A` | Toggle Auto-Play |
| `1` / `2` / `3` | Set Auto-Play pace (`Slow` / `Normal` / `Fast`) |
| `C` | Toggle Awards & Medal Podium overlay (Stage Slide mode + All Awards Grid) |
| `T` | Toggle theme (`Stage Dark` projector theme ↔ `Arena Light` retro-OS theme) |
| `M` | Toggle synthesized Web Audio sound effects |
| `F` | Toggle Fullscreen |
| `H` / `?` | Hide / show shortcut HUD on projector |
| `S` | Reveal all remaining frozen submissions (inline confirm) |
| `R` | Reset back to frozen standings (inline confirm) |
| `Esc` | Close Awards overlay or cancel inline confirmation |

---

## Optional Team Photos (`--media`)
In local server mode, pass `--media ./contest-media` with files named by team ID (`.png`, `.jpg`, `.jpeg`, `.webp`, or `.svg`):
```text
contest-media/
└── teams/
    ├── <team-id-1>.png
    └── <team-id-2>.jpg
```
Missing images are hidden gracefully. *(Note: `--media` is served over HTTP in server mode and is not embedded into `--bundle` HTML files.)*

## Official ICPC Tools Interop
Because PXL Arena's `/api/icpc/<slug>/export?format=event-feed` emits canonical **CLICS 2023-06 `.ndjson`**, the exact same file works with both `pxl-resolver.sh` and the official Java ICPC Tools (`awards.sh` / `resolver.sh`).

## Running Tests
```bash
node --test tools/resolver/resolver.test.mjs
```
