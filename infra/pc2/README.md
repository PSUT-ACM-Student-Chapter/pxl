# Vanilla PC² Backup Stack (Lab-Friendly, HTTPS-Only)

Standalone **PC² v9.10.0** deployment with zero Arena integration, designed to work from restricted university lab networks where outbound high TCP ports (like Java RMI `50002`) are blocked.

## Architecture

- **`pc2-tailscale`** — Optional Tailscale sidecar (`tailscale/tailscale:stable`) that shares its network namespace with `pc2-server` (via `network_mode: "service:pc2-tailscale"`). When `TS_AUTHKEY` is set in Coolify, `pc2-server` joins your tailnet directly as **`pc2-server`** (MagicDNS) so local laptops can connect without IP addresses or exposing port `50002` publicly. Disabled automatically in offline local mode (`docker-compose.local.yml`).
- **`pc2-server`** — Headless PC² server (`--nogui`), internal RMI (`50002`), persistent `pc2-data` volume for contest profiles and logs, plus read-only `/pc2-files:ro` for `config/server.pc2v9.ini` overrides.
- **`pc2-wti`** — Official PC² Web Team Interface (`8080`). Students submit code, view runs/clarifications, and see the scoreboard in a normal browser over HTTPS (`443`). Mounts `/pc2-files:ro` for `config/wti.pc2v9.ini` overrides.
- **`pc2-admin`** — Headless Xvfb + Fluxbox + supervised `x11vnc` + `noVNC` (`6080`) running `pc2admin` (and `pc2judge` GUI via right-click menu), with `autocutsel` clipboard sync and `unzip`. Manage the contest from any browser over HTTPS (`443`).
- **`pc2-files`** — Lightweight browser drag-and-drop file manager (`filebrowser/filebrowser:v2` on `8080`, protected by `PC2_ADMIN_BASIC_AUTH`) sharing the persistent `pc2-files` volume mounted at `/home/pc2/files` inside `pc2-admin` (and `/pc2-files:ro` in `pc2-server` / `pc2-wti`).
- **`pc2-judge`** — Headless auto-judge (`pc2aj`) with `gcc`, `g++`, `python3`, and OpenJDK 17 (`javac`/`java`), running as a non-root read-only container with bounded `tmpfs` (`/work` 512 MB, `/tmp` 256 MB), `cap_drop: [ALL]`, and strict CPU/RAM/PID caps on its own `pc2-judge-net`.

> **Security scope:** `pc2-judge` executes student submissions inside the container without PC²'s `cgroups` `pc2sandbox.sh`. Use this backup stack for **proctored/trusted lab contests**, not untrusted public internet contests. On Coolify, also verify in the rendered compose that `pc2-judge` is not attached to a public/predefined network.

---

## 1. Deploy on Coolify (VPS)

1. **Create a separate Coolify project** (e.g. `pc2-backup`) and add a **Git-based** resource with Build Pack **`Docker Compose`**, Base Directory `/infra/pc2`, Compose Location `/docker-compose.yml` (turn **Auto Deploy OFF**).
2. **Keep "Connect to Predefined Network" OFF**, and **uncheck "Escape special characters in labels"** (under the Docker Compose box so `${PC2_ADMIN_BASIC_AUTH}` is substituted cleanly).
3. **Set Environment Variables** in Coolify (see [`.env.example`](.env.example)):
   - `PC2_CONTEST_PASSWORD` — strong password for the contest profile.
   - `WTI_PUBLIC_URL` — `https://pc2.psutacm.com` (no trailing slash).
   - `VNC_PASSWORD` — 8-character VNC password (standard VNC auth truncates passwords to 8 chars).
   - `PC2_ADMIN_BASIC_AUTH` — **required** Traefik Basic Auth hash for `pc2-admin` and `pc2-files`. Generate with `docker run --rm httpd:2.4-alpine htpasswd -nbs admin 'your-strong-password'` (`{SHA}` avoids `$` escaping issues).
   - `TS_AUTHKEY` — optional reusable Tailscale auth key (`tskey-auth-...`) so local laptops can connect to `pc2-server` by name (`pc2-server:50002`) with no IP lookup.
   - `TS_HOSTNAME` — optional Tailscale hostname (default `pc2-server`).
   - `WTI_SCOREBOARD_ACCOUNT` / `WTI_SCOREBOARD_PASSWORD` — optional (default `scoreboard2` / `scoreboard2`).
   - `PC2_JUDGE_LOGIN` / `PC2_JUDGE_PASSWORD` — optional (default `judge1` / `judge1`).
4. **Assign Domains in Coolify:**
   - `pc2-wti` → `https://pc2.psutacm.com:8080`
   - `pc2-admin` → `https://pc2-admin.psutacm.com:6080`
   - `pc2-files` → `https://pc2-files.psutacm.com:8080`
   - Leave `pc2-server`, `pc2-tailscale`, and `pc2-judge` with **no** public domain.
5. **Cloudflare note:** Use **Grey cloud (DNS-only)** `A` records pointing to your VPS IP (avoids Cloudflare's 100s WebSocket timeout), OR if using Orange cloud, exclude `pc2.psutacm.com`, `pc2-admin.psutacm.com`, and `pc2-files.psutacm.com` from any `HTTP/1.1` bot-challenge WAF rule (WebSocket upgrades always use HTTP/1.1).
6. **Arena ICPC → PC² tab (optional):** On `arena-prod` in Coolify, set `PC2_WTI_URL=https://pc2.psutacm.com`, `PC2_ADMIN_URL=https://pc2-admin.psutacm.com`, and `PC2_FILES_URL=https://pc2-files.psutacm.com` to enable live health badges, the in-browser `pc2v9.ini` editor, and `accounts.tsv` / CDP `.zip` exports at `/icpc?tab=pc2`.
7. Click **Deploy**.
   *(Tip: **Stop** this Coolify resource between contests so the containers don't hold ~1–2 GB of idle RAM on the shared VPS.)*

---

## 2. First-Time Contest Setup (inside `pc2-admin`)

1. Open `https://pc2-admin.psutacm.com`, pass HTTP Basic Auth, and enter your `VNC_PASSWORD`.
   *(If you close `pc2admin`, right-click the desktop to reopen `PC2 Admin`, `PC2 Judge GUI`, or `Terminal`.)*
2. Log in to PC² Admin with the vanilla default **`administrator1`** / **`administrator1`**.
3. **Immediately change `administrator1`'s password** (*Accounts → Edit*).
4. **Create the WTI scoreboard account** (*Accounts → Add* → type `Scoreboard`, password matching `WTI_SCOREBOARD_PASSWORD`). Note that PC² login names use `<type><Account Id>` (not Display Name), so `scoreboard2` requires **Account Id `2`** (or set `WTI_SCOREBOARD_ACCOUNT=scoreboard1` for Account Id `1`). Restart `pc2-wti` once created.
5. **Create team accounts** (*Accounts → Generate* → e.g. `team1`..`team40`) and test logging in at `https://pc2.psutacm.com`.
6. **Configure Languages & Auto-Judging:**
   - *Languages*: verify `g++`, `gcc`, `javac`/`java`, `python3` commands.
   - *Problems*: add problems and test data.
   - *Configure → Auto-Judging*: enable Auto-Judging for `judge1` (change `judge1`'s password in both `pc2admin` and `PC2_JUDGE_PASSWORD` in Coolify, then restart `pc2-judge`).

### Live `pc2v9.ini` Overrides (via `pc2-files`)

Both `pc2-wti` and `pc2-server` mount the `pc2-files` volume read-only at `/pc2-files`. To customize `pc2v9.ini` without SSH or editing code:

1. Open **PC² Files** (`https://pc2-files.psutacm.com/files/config/`) — or generate the file from Arena's **ICPC → PC²** tab.
2. Upload or edit `config/wti.pc2v9.ini` (for `pc2-wti`) and/or `config/server.pc2v9.ini` (for `pc2-server`).
3. Restart `pc2-wti` / `pc2-server` in Coolify. Delete the override file to fall back to the default env-var config.

---

## 3. Offline / Exam-Mode Lab Fallback (Local PC — No Domain Whitelisting Needed)

If the university lab cuts off external internet or does not whitelist `psutacm.com` domains, run the entire stack on a lab PC / laptop:

- **With Docker:**
  - Windows (PowerShell): `.\infra\pc2\start-local.ps1` (stop: `.\infra\pc2\start-local.ps1 -Action stop`)
  - Linux / macOS: `./infra/pc2/start-local.sh` (stop: `./infra/pc2/start-local.sh stop`)
- **Without Docker (Java 17+ only — uses pre-cached `pc2-9.10.0-7065.tar.gz` from the script folder / `PC2_ARCHIVE` / `-ArchivePath` when offline, or auto-downloads & SHA256-verifies from GitHub):**
  - Windows (PowerShell): `.\infra\pc2\pc2-native.ps1 -Mode local -ContestPassword "<strong-pass>"`
  - Linux / macOS: `PC2_CONTEST_PASSWORD="<strong-pass>" ./infra/pc2/pc2-native.sh local`

Students open `http://<laptop-lan-ip>:8080` in their browser (Docker mode also exposes Admin noVNC at `:6080` and Files at `:8081`).

---

## 4. Pre-Contest Lab Network Check

Before contest day, test from an actual lab PC:
- Open `https://pc2.psutacm.com`, log in as a test team, and submit a sample solution (verifies HTTPS + `wss://` WebSockets pass through the lab proxy).
- Open `https://pc2-admin.psutacm.com` (verifies noVNC WebSockets work from the instructor PC).
- If DNS is proxied through Cloudflare, make sure **Network → WebSockets** is enabled (default ON).

---

## 5. Copy-Paste Command Cheat Sheet (VPS + Local Windows / Linux / macOS PCs)

### Step 0 — One-time VPS Tailscale setup (in Coolify — zero SSH needed)

1. Generate a **Reusable** auth key in Tailscale Admin → **Settings → Keys** (`tskey-auth-...`).
2. In Coolify, open your **PC² resource → Environment Variables** and add:
   - `TS_AUTHKEY` = `tskey-auth-...`
3. Click **Reload Compose File** (if needed) and **Redeploy**.

`pc2-server` joins your tailnet directly as **`pc2-server`**. Every script below **automatically installs Tailscale if missing** (`winget` on Windows, official installer on Linux, Homebrew on macOS), runs `tailscale up` (pass `-TsAuthKey` / `TS_AUTHKEY` for non-interactive login), defaults to `pc2-server:50002`, and auto-detects your Tailscale IPv4 for RMI callbacks.

---

### Option A — Native (Zero Docker, just Java 17+)

*Auto-downloads, SHA256-verifies, and extracts PC² `9.10.0-7065` + WTI `1.1` on first run.*

**Windows (PowerShell):**
> If PowerShell blocks `.ps1` scripts on a fresh lab PC, run `Set-ExecutionPolicy -Scope Process Bypass` once in that terminal first.

```powershell
# 1. Open native PC² Admin / Judge GUI connected to VPS:
.\infra\pc2\pc2-native.ps1 -Mode admin

# 2. Turn this PC into a local WTI LAN bridge (students open http://<this-pc-lan-ip>:8080 -> VPS):
.\infra\pc2\pc2-native.ps1 -Mode wti -ScoreboardPassword "<WTI_SCOREBOARD_PASSWORD>"

# 3. Turn this PC into an extra auto-judge for the VPS (create judge2 + enable Auto-Judging in Admin):
.\infra\pc2\pc2-native.ps1 -Mode judge -JudgeLogin judge2 -JudgePassword "<judge2-pass>"

# 4. Turn this PC into a full offline standalone PC² server (no VPS/internet):
.\infra\pc2\pc2-native.ps1 -Mode local -ContestPassword "<strong-contest-pass>"
```

**Linux / macOS:**

```bash
# 1. Native PC² Admin / Judge GUI -> VPS:
./infra/pc2/pc2-native.sh admin

# 2. Local WTI LAN bridge -> VPS:
WTI_SCOREBOARD_PASSWORD="<WTI_SCOREBOARD_PASSWORD>" ./infra/pc2/pc2-native.sh wti

# 3. Extra auto-judge -> VPS:
PC2_JUDGE_LOGIN=judge2 PC2_JUDGE_PASSWORD="<judge2-pass>" ./infra/pc2/pc2-native.sh judge

# 4. Full offline standalone PC² server:
PC2_CONTEST_PASSWORD="<strong-contest-pass>" ./infra/pc2/pc2-native.sh local
```

---

### Option B — Docker (Sandboxed containers)

**Windows (PowerShell + Docker Desktop):**

```powershell
# 1. Local WTI LAN bridge -> VPS:
.\infra\pc2\connect-laptop.ps1 -Mode wti -ScoreboardPassword "<WTI_SCOREBOARD_PASSWORD>"

# 2. Turn this PC into 2 sandboxed burst auto-judges (judge2 & judge3) -> VPS:
.\infra\pc2\connect-laptop.ps1 -Mode judge -JudgePassword "<judge-pass>" -Workers 2

# Stop & remove local VPS connector containers:
.\infra\pc2\connect-laptop.ps1 -Mode stop

# 3. Full offline standalone PC² stack (WTI :8080, Admin :6080, Files :8081):
.\infra\pc2\start-local.ps1
.\infra\pc2\start-local.ps1 -Action stop
```

**Linux / macOS:**

```bash
# 1. Local WTI LAN bridge -> VPS:
WTI_SCOREBOARD_PASSWORD="<WTI_SCOREBOARD_PASSWORD>" ./infra/pc2/connect-laptop.sh wti

# 2. Turn this PC into 2 sandboxed burst auto-judges (judge2 & judge3) -> VPS:
PC2_JUDGE_PASSWORD="<judge-pass>" WORKERS=2 ./infra/pc2/connect-laptop.sh judge

# Stop & remove local VPS connector containers:
./infra/pc2/connect-laptop.sh stop

# 3. Full offline standalone PC² stack:
./infra/pc2/start-local.sh
./infra/pc2/start-local.sh stop
```

*(To override the server host manually without Tailscale, pass `-ServerHost <host>` / `PC2_SERVER_HOST=<host>` and `-LocalRmiHost <ip>` / `LOCAL_RMI_HOST=<ip>`.)*

---

### Option C — Zero-Clone One-Liners (No `git`, No Repo Download)

All scripts work standalone without cloning this repository.

**Windows (works in BOTH Command Prompt `cmd` and PowerShell):**

```bat
:: Native (zero Docker) — Admin / Judge GUI -> VPS:
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/pc2-native.ps1' -OutFile $env:TEMP\pc2-native.ps1; & $env:TEMP\pc2-native.ps1 -Mode admin"

:: Native (zero Docker) — Local WTI LAN bridge -> VPS:
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/pc2-native.ps1' -OutFile $env:TEMP\pc2-native.ps1; & $env:TEMP\pc2-native.ps1 -Mode wti -ScoreboardPassword '<pass>'"

:: Native (zero Docker) — Extra auto-judge -> VPS:
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/pc2-native.ps1' -OutFile $env:TEMP\pc2-native.ps1; & $env:TEMP\pc2-native.ps1 -Mode judge -JudgeLogin judge2 -JudgePassword '<pass>'"

:: Native (zero Docker) — Full offline standalone PC^2 on this PC:
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/pc2-native.ps1' -OutFile $env:TEMP\pc2-native.ps1; & $env:TEMP\pc2-native.ps1 -Mode local -ContestPassword '<pass>'"

:: Docker — Burst auto-judges -> VPS (builds directly from GitHub):
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/connect-laptop.ps1' -OutFile $env:TEMP\connect-laptop.ps1; & $env:TEMP\connect-laptop.ps1 -Mode judge -JudgePassword '<pass>' -Workers 2"

:: Docker — Full offline standalone PC^2 stack:
powershell -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/start-local.ps1' -OutFile $env:TEMP\start-local.ps1; & $env:TEMP\start-local.ps1"
```

**Linux / macOS:**

```bash
# Native (zero Docker) — Admin GUI -> VPS (swap admin for wti|judge|local):
curl -fsSL https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/pc2-native.sh -o /tmp/pc2-native.sh && bash /tmp/pc2-native.sh admin

# Docker — Burst auto-judges -> VPS:
curl -fsSL https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/connect-laptop.sh -o /tmp/connect-laptop.sh && PC2_JUDGE_PASSWORD='<pass>' WORKERS=2 bash /tmp/connect-laptop.sh judge

# Docker — Full offline standalone PC^2 stack:
curl -fsSL https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2/start-local.sh -o /tmp/start-local.sh && bash /tmp/start-local.sh
```
