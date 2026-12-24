#!/usr/bin/env bash
# Boot-time and on-demand launcher for PXL Live Linux USB judge nodes.
#
# Installed at /usr/local/bin/pxl-live-boot by `provision-live-node.sh`.
# Automatically searches mounted USB / Ventoy / media partitions and /etc/pxl-worker
# for `pxl-worker.env`, assigns a unique per-PC worker name (pxl-live-<mac4>) if unset,
# uses RAM-backed CAS (/run/pxl-cas) when disk space allows (zero USB wear + fast I/O),
# and starts `pxl-worker join --isolation isolate`.
#
# Usage:
#   sudo pxl-live-boot [--config /path/to/pxl-worker.env] [--once]
set -euo pipefail

CONFIG_PATH=""
RUN_ONCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --config) CONFIG_PATH="$2"; shift 2 ;;
    --once) RUN_ONCE=1; shift ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

load_safe_env() {
  local file="$1"
  [[ -f "$file" ]] || return 1
  while IFS= read -r raw || [[ -n "$raw" ]]; do
    raw="${raw%$'\r'}"
    [[ -z "$raw" || "$raw" =~ ^[[:space:]]*# ]] && continue
    if [[ "$raw" =~ ^[[:space:]]*(PXL_[A-Z0-9_]+)[[:space:]]*=(.*)$ ]]; then
      local key="${BASH_REMATCH[1]}"
      local val="${BASH_REMATCH[2]}"
      val="${val#"${val%%[![:space:]]*}"}"
      val="${val%"${val##*[![:space:]]}"}"
      if [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
        val="${val:1:${#val}-2}"
      fi
      if [[ -z "${!key:-}" ]]; then
        export "$key=$val"
      fi
    fi
  done < "$file"
  return 0
}

find_config() {
  if [[ -n "$CONFIG_PATH" ]]; then
    [[ -f "$CONFIG_PATH" ]] && echo "$CONFIG_PATH" && return 0
    return 1
  fi
  local candidates=(
    "/etc/pxl-worker/pxl-worker.env"
    "/etc/pxl-worker/env"
    "/cdrom/pxl-worker.env"
    "/cdrom/pxl-live/pxl-worker.env"
    "/isodevice/pxl-worker.env"
    "/isodevice/pxl-live/pxl-worker.env"
  )
  for c in "${candidates[@]}"; do
    [[ -f "$c" ]] && echo "$c" && return 0
  done
  # Scan mounted USB drives (e.g. Ventoy data partition mounted under /media or /mnt)
  local found
  found="$(find /media /mnt /run/media -maxdepth 3 -type f -name 'pxl-worker.env' 2>/dev/null | head -n1 || true)"
  if [[ -n "$found" ]]; then
    echo "$found"
    return 0
  fi
  return 1
}

CFG="$(find_config || true)"
if [[ -z "$CFG" ]]; then
  echo "[pxl-live] No pxl-worker.env found yet."
  echo "[pxl-live] Place pxl-worker.env on the USB drive (or /etc/pxl-worker/pxl-worker.env) and run:"
  echo "  sudo pxl-live-boot --config /path/to/pxl-worker.env"
  exit 0
fi

echo "[pxl-live] Loading worker config from ${CFG}..."
load_safe_env "$CFG"

if [[ -z "${PXL_ARENAS:-}" || -z "${PXL_WORKER_TOKEN:-}" || "${PXL_WORKER_TOKEN}" == "pxl_wrk_replace_me" ]]; then
  echo "[pxl-live] PXL_ARENAS or PXL_WORKER_TOKEN is unset or still a placeholder in ${CFG}. Skipping auto-join."
  exit 0
fi

# Generate a deterministic unique name per physical PC so one USB config can boot many lab PCs.
if [[ -z "${PXL_WORKER_NAME:-}" ]]; then
  MAC_SUFFIX="$(cat /sys/class/net/*/address 2>/dev/null | grep -v '^00:00:00:00:00:00$' | head -n1 | tr -d ':' | tail -c 5 || true)"
  if [[ -n "$MAC_SUFFIX" ]]; then
    export PXL_WORKER_NAME="pxl-live-${MAC_SUFFIX}"
  else
    export PXL_WORKER_NAME="pxl-live-$(hostname -s 2>/dev/null || echo node)"
  fi
fi

export PXL_WORKER_POOL="${PXL_WORKER_POOL:-official}"
if [[ -z "${PXL_WORKER_SLOTS:-}" ]]; then
  DEFAULT_SLOTS="$(( $(nproc) / 2 ))"
  (( DEFAULT_SLOTS < 1 )) && DEFAULT_SLOTS=1
  (( DEFAULT_SLOTS > 32 )) && DEFAULT_SLOTS=32
  export PXL_WORKER_SLOTS="$DEFAULT_SLOTS"
fi

# Prefer fast local RAM-backed CAS on Live USBs (avoids slow USB 2.0 writes & flash wear).
if [[ -z "${PXL_CAS_DIR:-}" ]]; then
  export PXL_CAS_DIR="/var/lib/pxl-cas"
  mkdir -p "$PXL_CAS_DIR"
  if [[ "$EUID" -eq 0 ]] && ! mountpoint -q "$PXL_CAS_DIR"; then
    TOTAL_MEM_KB="$(awk '/MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
    if (( TOTAL_MEM_KB >= 6 * 1024 * 1024 )); then
      mount -t tmpfs -o size=2G,mode=0700 tmpfs "$PXL_CAS_DIR" 2>/dev/null || true
    fi
  fi
fi

# Use pre-baked PCH and Java CDS caches if provisioned.
[[ -z "${PXL_CPP_PCH_DIR:-}" && -f /opt/pxl-pch/bits/stdc++.h.gch ]] && export PXL_CPP_PCH_DIR="/opt/pxl-pch"
[[ -z "${PXL_JAVA_CDS_ARCHIVE:-}" && -f /opt/pxl-jvm/pxl.jsa ]] && export PXL_JAVA_CDS_ARCHIVE="/opt/pxl-jvm/pxl.jsa"

ISOLATION="${PXL_ISOLATION:-isolate}"
if [[ "$ISOLATION" == "isolate" ]] && ! command -v isolate >/dev/null 2>&1; then
  echo "[pxl-live] Warning: isolate not found; falling back to --isolation process" >&2
  ISOLATION="process"
fi

echo "[pxl-live] Running host doctor check..."
/usr/local/bin/pxl-worker doctor --cas-dir "$PXL_CAS_DIR" || true

echo "[pxl-live] Joining ${PXL_ARENAS} as ${PXL_WORKER_NAME} (pool=${PXL_WORKER_POOL}, slots=${PXL_WORKER_SLOTS}, isolation=${ISOLATION})..."
if [[ "$RUN_ONCE" -eq 1 ]]; then
  exec /usr/local/bin/pxl-worker join --isolation "$ISOLATION"
fi

exec /usr/local/bin/pxl-worker join --isolation "$ISOLATION"
