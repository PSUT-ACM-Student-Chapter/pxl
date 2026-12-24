#!/usr/bin/env bash
# Builds a self-contained, ZERO-DOCKER Portable LAN Arena USB kit (`pxl-lan-portable/`).
# Packages Next.js standalone server + embedded PGlite Postgres + Drizzle migrations so any
# Linux, macOS, or Windows machine can run a Slim LAN Arena (`ARENA_PROFILE=lan-contest`)
# straight off a flash drive with zero Docker and zero internet downloads.
#
# Usage:
#   ./infra/lan/build-portable-lan.sh \
#     [--out-dir ./dist/pxl-lan-portable] \
#     [--skip-build] \
#     [--bundle-node /path/to/portable-node-dir] \
#     [--bundle-current-node]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ARENA_DIR="${REPO_ROOT}/apps/arena"
OUT_DIR="${REPO_ROOT}/dist/pxl-lan-portable"
SKIP_BUILD=0
BUNDLE_NODE_DIR=""
BUNDLE_CURRENT_NODE=0

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-dir) require_arg "$@"; OUT_DIR="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --bundle-node) require_arg "$@"; BUNDLE_NODE_DIR="$2"; shift 2 ;;
    --bundle-current-node) BUNDLE_CURRENT_NODE=1; shift ;;
    -h|--help)
      sed -n '2,13p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "[portable-lan] Building apps/arena standalone bundle..."
  (cd "$ARENA_DIR" && NEXT_TELEMETRY_DISABLED=1 npm run build)
fi

STANDALONE_DIR="${ARENA_DIR}/.next/standalone/apps/arena"
if [[ ! -f "${STANDALONE_DIR}/server.js" ]]; then
  echo "Error: ${STANDALONE_DIR}/server.js not found. Run without --skip-build first." >&2
  exit 1
fi

echo "[portable-lan] Assembling portable kit into ${OUT_DIR}..."
rm -rf "$OUT_DIR"
mkdir -p "${OUT_DIR}/app" "${OUT_DIR}/data"

# 1. Next.js standalone server + static assets + public files
cp -R "${STANDALONE_DIR}/." "${OUT_DIR}/app/"
if [[ -d "${ARENA_DIR}/.next/standalone/node_modules" ]]; then
  mkdir -p "${OUT_DIR}/app/node_modules"
  cp -Rn "${ARENA_DIR}/.next/standalone/node_modules/." "${OUT_DIR}/app/node_modules/" 2>/dev/null || \
    cp -R "${ARENA_DIR}/.next/standalone/node_modules/." "${OUT_DIR}/app/node_modules/"
fi
mkdir -p "${OUT_DIR}/app/.next/static" "${OUT_DIR}/app/public"
cp -R "${ARENA_DIR}/.next/static/." "${OUT_DIR}/app/.next/static/"
cp -R "${ARENA_DIR}/public/." "${OUT_DIR}/app/public/"

# 2. Drizzle migrations + migrate.mjs + required runtime deps (drizzle-orm, postgres, pglite)
mkdir -p "${OUT_DIR}/app/drizzle/meta" "${OUT_DIR}/app/scripts" "${OUT_DIR}/app/node_modules/@electric-sql"
cp -f "${ARENA_DIR}/drizzle/"*.sql "${OUT_DIR}/app/drizzle/"
cp -f "${ARENA_DIR}/drizzle/meta/_journal.json" "${OUT_DIR}/app/drizzle/meta/_journal.json"
cp -f "${ARENA_DIR}/scripts/migrate.mjs" "${OUT_DIR}/app/scripts/migrate.mjs"

for pkg in drizzle-orm postgres; do
  if [[ -d "${ARENA_DIR}/node_modules/${pkg}" ]]; then
    rm -rf "${OUT_DIR}/app/node_modules/${pkg}"
    cp -RL "${ARENA_DIR}/node_modules/${pkg}" "${OUT_DIR}/app/node_modules/${pkg}"
  fi
done

for epkg in pglite pglite-socket; do
  if [[ ! -d "${ARENA_DIR}/node_modules/@electric-sql/${epkg}" ]]; then
    echo "Error: missing @electric-sql/${epkg} in apps/arena/node_modules (run npm ci in apps/arena)." >&2
    exit 1
  fi
  rm -rf "${OUT_DIR}/app/node_modules/@electric-sql/${epkg}"
  cp -RL "${ARENA_DIR}/node_modules/@electric-sql/${epkg}" "${OUT_DIR}/app/node_modules/@electric-sql/${epkg}"
done

# Copy pglite-socket CLI dependencies if needed
for extra in mri std-env; do
  if [[ -d "${ARENA_DIR}/node_modules/${extra}" && ! -d "${OUT_DIR}/app/node_modules/${extra}" ]]; then
    cp -RL "${ARENA_DIR}/node_modules/${extra}" "${OUT_DIR}/app/node_modules/${extra}"
  fi
done

# 3. Optional bundled Node.js runtime (for PCs without Node installed)
if [[ -n "$BUNDLE_NODE_DIR" ]]; then
  echo "[portable-lan] Bundling portable Node runtime from ${BUNDLE_NODE_DIR}..."
  mkdir -p "${OUT_DIR}/node"
  cp -R "${BUNDLE_NODE_DIR}/." "${OUT_DIR}/node/"
elif [[ "$BUNDLE_CURRENT_NODE" -eq 1 ]]; then
  NODE_BIN="$(command -v node)"
  echo "[portable-lan] Bundling current host node binary (${NODE_BIN})..."
  mkdir -p "${OUT_DIR}/node/bin"
  cp -f "$NODE_BIN" "${OUT_DIR}/node/bin/node"
  chmod +x "${OUT_DIR}/node/bin/node"
fi

# 4. Launchers and config template
cp -f "${SCRIPT_DIR}/start-portable-lan.sh" "${OUT_DIR}/start-portable-lan.sh"
cp -f "${SCRIPT_DIR}/start-portable-lan.ps1" "${OUT_DIR}/start-portable-lan.ps1"
chmod +x "${OUT_DIR}/start-portable-lan.sh"

cat > "${OUT_DIR}/lan.env.example" <<'EOF'
# Optional auto-config for Zero-Docker Portable LAN Arena.
# Copy to `lan.env` in this folder before contest day.
# Never commit `lan.env` with real tokens!

LAN_CONTEST_SLUG=psut-2026
PXL_NODE_ID=lan-usb-1
# Optional: sync with Cloud Primary when internet is available
# PXL_PRIMARY_URL=https://arena.psutacm.com
# PXL_NODE_TOKEN=pxl_node_replace_me
PORT=3000
PGLITE_PORT=5434
EOF

cat > "${OUT_DIR}/README-PORTABLE-LAN.txt" <<'EOF'
PXL Slim LAN Arena — Zero-Docker Portable USB Kit
=================================================
Runs a complete offline-capable Slim LAN Arena (`ARENA_PROFILE=lan-contest`)
with embedded PGlite Postgres — zero Docker, zero Postgres install, zero internet.

1) LINUX / MACOS
   bash ./start-portable-lan.sh --contest <slug> [--primary https://arena.psutacm.com --token pxl_node_...]

2) WINDOWS (PowerShell)
   .\start-portable-lan.ps1 -Contest <slug> [-Primary https://arena.psutacm.com -Token pxl_node_...]

3) PLUG-AND-RUN MODE
   Copy `lan.env.example` -> `lan.env`, edit your contest slug/token, then run
   `bash ./start-portable-lan.sh` or `.\start-portable-lan.ps1` with no flags.

4) CONNECTING JUDGES & CONTESTANTS
   Contestants open: http://<this-pc-lan-ip>:3000/icpc/<slug>
   Point USB `pxl-worker` nodes at: --arenas "http://<this-pc-lan-ip>:3000"
EOF

echo "[portable-lan] Done! Copy ${OUT_DIR} to your USB flash drive."
