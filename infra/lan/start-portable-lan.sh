#!/usr/bin/env bash
# Zero-Docker Portable Slim LAN Arena launcher (Linux / macOS).
# Runs embedded PGlite Postgres + Drizzle migrations + standalone Next.js Arena (`ARENA_PROFILE=lan-contest`)
# directly from a USB flash drive or local folder with zero Docker and zero internet required.
#
# Usage:
#   ./start-portable-lan.sh \
#     [--contest <slug>] \
#     [--primary https://arena.psutacm.com] \
#     [--token pxl_node_...] \
#     [--node-id lan-usb-1] \
#     [--port 3000] \
#     [--db-port 5434] \
#     [--data-dir /tmp/pxl-lan-data]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${SCRIPT_DIR}/app"

# Load optional lan.env safely (no arbitrary shell execution)
if [[ -f "${SCRIPT_DIR}/lan.env" ]]; then
  while IFS= read -r raw || [[ -n "$raw" ]]; do
    raw="${raw%$'\r'}"
    [[ -z "$raw" || "$raw" =~ ^[[:space:]]*# ]] && continue
    if [[ "$raw" =~ ^[[:space:]]*([A-Z0-9_]+)[[:space:]]*=(.*)$ ]]; then
      k="${BASH_REMATCH[1]}"
      v="${BASH_REMATCH[2]}"
      v="${v#"${v%%[![:space:]]*}"}"
      v="${v%"${v##*[![:space:]]}"}"
      if (( ${#v} >= 2 )) && [[ ( "$v" == \"*\" && "$v" == *\" ) || ( "$v" == \'*\' && "$v" == *\' ) ]]; then
        v="${v:1:${#v}-2}"
      fi
      case "$k" in
        LAN_CONTEST_SLUG|PXL_NODE_ID|PXL_PRIMARY_URL|PXL_NODE_TOKEN|PORT|PGLITE_PORT|APP_SECRET|PXL_LAN_DATA_DIR)
          if [[ -z "${!k:-}" ]]; then export "$k=$v"; fi
          ;;
      esac
    fi
  done < "${SCRIPT_DIR}/lan.env"
fi

CONTEST_SLUG="${LAN_CONTEST_SLUG:-}"
PRIMARY_URL="${PXL_PRIMARY_URL:-}"
NODE_TOKEN="${PXL_NODE_TOKEN:-}"
NODE_ID="${PXL_NODE_ID:-lan-usb-1}"
HTTP_PORT="${PORT:-3000}"
DB_PORT="${PGLITE_PORT:-5434}"
DATA_DIR="${PXL_LAN_DATA_DIR:-${SCRIPT_DIR}/data}"

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --contest) require_arg "$@"; CONTEST_SLUG="$2"; shift 2 ;;
    --primary) require_arg "$@"; PRIMARY_URL="$2"; shift 2 ;;
    --token) require_arg "$@"; NODE_TOKEN="$2"; shift 2 ;;
    --node-id) require_arg "$@"; NODE_ID="$2"; shift 2 ;;
    --port) require_arg "$@"; HTTP_PORT="$2"; shift 2 ;;
    --db-port) require_arg "$@"; DB_PORT="$2"; shift 2 ;;
    --data-dir) require_arg "$@"; DATA_DIR="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

validate_port() {
  local label="$1" val="$2"
  if ! [[ "$val" =~ ^[0-9]+$ ]] || (( val < 1 || val > 65535 )); then
    echo "Error: ${label} must be an integer between 1 and 65535 (got: ${val})." >&2
    exit 2
  fi
}

validate_port "--port" "$HTTP_PORT"
validate_port "--db-port" "$DB_PORT"

if [[ ! -f "${APP_DIR}/server.js" ]]; then
  echo "Error: ${APP_DIR}/server.js not found. Build this kit first with ./infra/lan/build-portable-lan.sh." >&2
  exit 1
fi

# Pick bundled portable Node binary if present (copying off noexec USB mounts into user-owned local dir if needed), else host node.
NODE_BIN=""
for candidate in "${SCRIPT_DIR}/node/bin/node" "${SCRIPT_DIR}/node/node" "$(command -v node 2>/dev/null || true)"; do
  if [[ -n "$candidate" && -f "$candidate" ]]; then
    if "$candidate" -v >/dev/null 2>&1; then
      NODE_BIN="$candidate"
      break
    else
      # Likely on a noexec USB mount: copy safely into user-owned executable dir
      tmp_node_dir="${XDG_RUNTIME_DIR:-/tmp}/pxl-lan-node-$(id -u)"
      if [[ -e "$tmp_node_dir" && ( ! -d "$tmp_node_dir" || -L "$tmp_node_dir" || ! -O "$tmp_node_dir" ) ]]; then
        tmp_node_dir="$(mktemp -d "/tmp/pxl-lan-node-$(id -u).XXXXXX")"
      else
        (umask 077 && mkdir -p "$tmp_node_dir")
      fi
      tmp_node_bin="$(mktemp "${tmp_node_dir}/.node.XXXXXX")"
      if cp -f "$candidate" "$tmp_node_bin" && chmod 0700 "$tmp_node_bin" && mv -f "$tmp_node_bin" "${tmp_node_dir}/node"; then
        if "${tmp_node_dir}/node" -v >/dev/null 2>&1; then
          NODE_BIN="${tmp_node_dir}/node"
          break
        fi
      else
        rm -f "$tmp_node_bin" 2>/dev/null || true
      fi
    fi
  fi
done

if [[ -z "$NODE_BIN" ]]; then
  echo "Error: Node.js 20+ not found on host and no portable node binary bundled in ./node/." >&2
  exit 1
fi

mkdir -p "${DATA_DIR}/pglite" "${DATA_DIR}/cas" "${DATA_DIR}/icpc-data"

# Warn if PGlite + CAS are stored on a FAT32/exFAT USB stick (slower under contest bursts).
DATA_FSTYPE="$(df -T "$DATA_DIR" 2>/dev/null | awk 'NR==2 {print $2}' || true)"
if [[ "$DATA_FSTYPE" == "vfat" || "$DATA_FSTYPE" == "msdos" || "$DATA_FSTYPE" == "exfat" ]]; then
  echo "[portable-lan] Tip: ${DATA_DIR} is on ${DATA_FSTYPE}; for 50+ contestants pass --data-dir /tmp/pxl-lan-data (local SSD) for faster DB/CAS writes." >&2
fi

# Persist a stable 32+ char APP_SECRET so sessions survive restarts (regenerate if file is truncated).
SECRET_FILE="${DATA_DIR}/.app-secret"
APP_SECRET="${APP_SECRET:-}"
if (( ${#APP_SECRET} < 32 )); then
  if [[ -f "$SECRET_FILE" ]]; then
    APP_SECRET="$(tr -d '\r\n' < "$SECRET_FILE")"
  fi
  if (( ${#APP_SECRET} < 32 )); then
    APP_SECRET="$("$NODE_BIN" -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
    (umask 077 && printf '%s\n' "$APP_SECRET" > "$SECRET_FILE")
  fi
fi

PGLITE_CLI=""
for p in \
  "${APP_DIR}/node_modules/@electric-sql/pglite-socket/dist/scripts/server.js" \
  "${APP_DIR}/node_modules/@electric-sql/pglite-socket/dist/cli.js" \
  "${APP_DIR}/node_modules/.bin/pglite-server"; do
  if [[ -f "$p" ]]; then
    PGLITE_CLI="$p"
    break
  fi
done
if [[ -z "$PGLITE_CLI" ]]; then
  # Resolve pglite-server bin dynamically via process.argv (never interpolate paths into JS).
  PGLITE_CLI="$("$NODE_BIN" -e "const path=require('path');const dir=path.join(process.argv[1],'node_modules','@electric-sql','pglite-socket');const pkg=require(path.join(dir,'package.json'));const b=typeof pkg.bin==='string'?pkg.bin:pkg.bin['pglite-server'];console.log(path.resolve(dir,b));" "${APP_DIR}" 2>/dev/null || true)"
fi
if [[ -z "$PGLITE_CLI" || ! -f "$PGLITE_CLI" ]]; then
  echo "Error: could not locate @electric-sql/pglite-socket server entrypoint in ${APP_DIR}/node_modules." >&2
  exit 1
fi

PGLITE_PID=""
cleanup() {
  if [[ -n "$PGLITE_PID" ]] && kill -0 "$PGLITE_PID" 2>/dev/null; then
    echo ""
    echo "[portable-lan] Stopping embedded PGlite database cleanly..."
    kill -TERM "$PGLITE_PID" 2>/dev/null || true
    wait "$PGLITE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "[portable-lan] Starting embedded PGlite Postgres on 127.0.0.1:${DB_PORT} (${DATA_DIR}/pglite)..."
"$NODE_BIN" "$PGLITE_CLI" --db="${DATA_DIR}/pglite" --host=127.0.0.1 --port="${DB_PORT}" --max-connections=10 &
PGLITE_PID=$!

# Wait for PGlite TCP port to accept connections (fail explicitly on timeout).
PGLITE_READY=0
for _ in $(seq 1 30); do
  if "$NODE_BIN" -e "const net=require('net');const s=net.connect(Number(process.argv[1]),'127.0.0.1',()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));" "${DB_PORT}" 2>/dev/null; then
    PGLITE_READY=1
    break
  fi
  if ! kill -0 "$PGLITE_PID" 2>/dev/null; then
    echo "Error: embedded PGlite exited unexpectedly." >&2
    exit 1
  fi
  sleep 0.5
done
if [[ "$PGLITE_READY" -ne 1 ]]; then
  echo "Error: timed out waiting for embedded PGlite on 127.0.0.1:${DB_PORT}." >&2
  exit 1
fi

export NODE_ENV=production
export HOSTNAME=0.0.0.0
export PORT="${HTTP_PORT}"
export ARENA_PROFILE=lan-contest
export ALLOW_INSECURE_LAN_COOKIES=1
export DATABASE_PREPARE=false
export LAN_CONTEST_SLUG="${CONTEST_SLUG}"
export PXL_NODE_ID="${NODE_ID}"
export PXL_PRIMARY_URL="${PRIMARY_URL}"
export PXL_NODE_TOKEN="${NODE_TOKEN}"
export DATABASE_URL="postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres"
export DATABASE_POOL_MAX=1
export APP_SECRET="${APP_SECRET}"
export PXL_CAS_DIR="${DATA_DIR}/cas"
export ICPC_STORAGE_DIR="${DATA_DIR}/icpc-data"
export IDE_NATIVE_WORKER_POOL=1
export NEXT_TELEMETRY_DISABLED=1

echo "[portable-lan] Running Drizzle database migrations..."
(cd "$APP_DIR" && "$NODE_BIN" scripts/migrate.mjs)

LAN_IP=""
if command -v ip >/dev/null 2>&1; then
  LAN_IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
fi
if [[ -z "$LAN_IP" ]] && command -v hostname >/dev/null 2>&1; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi
LAN_IP="${LAN_IP:-127.0.0.1}"

echo ""
echo "================================================================"
echo " PXL Slim LAN Arena (Zero-Docker Portable Mode) is starting!"
echo "   Local URL:   http://${LAN_IP}:${HTTP_PORT}/icpc/${CONTEST_SLUG}"
echo "   Health:      http://127.0.0.1:${HTTP_PORT}/api/health"
echo "   Workers:     --arenas \"http://${LAN_IP}:${HTTP_PORT}\""
echo "   Data Dir:    ${DATA_DIR}"
echo "================================================================"
echo ""

(cd "$APP_DIR" && "$NODE_BIN" server.js)
