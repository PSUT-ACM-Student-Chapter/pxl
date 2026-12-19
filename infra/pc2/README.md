# Vanilla PC² Backup Stack (Lab-Friendly, HTTPS-Only)

Standalone **PC² v9.10.0** deployment with zero Arena integration, designed to work from restricted university lab networks where outbound high TCP ports (like Java RMI `50002`) are blocked.

## Architecture

- **`pc2-server`** — Headless PC² server (`--nogui`), internal RMI only (`50002`), persistent `pc2-data` volume for contest profiles and logs.
- **`pc2-wti`** — Official PC² Web Team Interface (`8080`). Students submit code, view runs/clarifications, and see the scoreboard in a normal browser over HTTPS (`443`).
- **`pc2-admin`** — Headless Xvfb + Fluxbox + `noVNC` (`6080`) running `pc2admin` (and `pc2judge` GUI via right-click menu), with `autocutsel` clipboard sync and `unzip`. Manage the contest from any browser over HTTPS (`443`).
- **`pc2-files`** — Lightweight browser drag-and-drop file manager (`filebrowser/filebrowser:v2` on `8080`, protected by `PC2_ADMIN_BASIC_AUTH`) sharing the persistent `pc2-files` volume mounted at `/home/pc2/files` inside `pc2-admin`.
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
   - `WTI_SCOREBOARD_ACCOUNT` / `WTI_SCOREBOARD_PASSWORD` — optional (default `scoreboard2` / `scoreboard2`).
   - `PC2_JUDGE_LOGIN` / `PC2_JUDGE_PASSWORD` — optional (default `judge1` / `judge1`).
4. **Assign Domains in Coolify:**
   - `pc2-wti` → `https://pc2.psutacm.com:8080`
   - `pc2-admin` → `https://pc2-admin.psutacm.com:6080`
   - `pc2-files` → `https://pc2-files.psutacm.com:8080`
   - Leave `pc2-server` and `pc2-judge` with **no** public domain.
5. **Cloudflare note:** Use **Grey cloud (DNS-only)** `A` records pointing to your VPS IP (avoids Cloudflare's 100s WebSocket timeout), OR if using Orange cloud, exclude `pc2.psutacm.com`, `pc2-admin.psutacm.com`, and `pc2-files.psutacm.com` from any `HTTP/1.1` bot-challenge WAF rule (WebSocket upgrades always use HTTP/1.1).
6. Click **Deploy**.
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

## 3. Offline / Exam-Mode Lab Fallback (Local Laptop)

If the university lab cuts off external internet completely, run the exact same stack on a laptop connected to the lab LAN:

```bash
cd infra/pc2
cp .env.example .env
# Edit .env: set WTI_PUBLIC_URL=http://<laptop-lan-ip>:8080 and strong passwords
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

- Students open `http://<laptop-lan-ip>:8080`
- Admin opens `http://<laptop-lan-ip>:6080`

---

## 4. Pre-Contest Lab Network Check

Before contest day, test from an actual lab PC:
- Open `https://pc2.psutacm.com`, log in as a test team, and submit a sample solution (verifies HTTPS + `wss://` WebSockets pass through the lab proxy).
- Open `https://pc2-admin.psutacm.com` (verifies noVNC WebSockets work from the instructor PC).
- If DNS is proxied through Cloudflare, make sure **Network → WebSockets** is enabled (default ON).
