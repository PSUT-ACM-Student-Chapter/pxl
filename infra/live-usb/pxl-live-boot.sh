#!/usr/bin/env bash
# Boot-time and on-demand launcher for PXL Live Linux USB judge nodes.
#
# Installed at /usr/local/bin/pxl-live-boot by `provision-live-node.sh`.
# Automatically searches mounted USB / Ventoy / media partitions (and mounts the Ventoy
# data partition read-only if Ubuntu Desktop hasn't mounted it yet at multi-user.target),
# loads an explicit allowlist of PXL_* keys from `pxl-worker.env`, assigns a unique per-PC
# worker name (pxl-live-<mac4>) if unset, mounts fast RAM-backed CAS on >=6 GiB hosts with
# a matching bounded LRU cap, and fails closed requiring `ioi/isolate` when running as root.
#
# Usage:
#   sudo pxl-live-boot [--config /path/to/pxl-worker.env] [--once]
set -euo pipefail

CONFIG_PATH=""
RUN_ONCE=0

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --config) require_arg "$@"; CONFIG_PATH="$2"; shift 2 ;;
    --once) RUN_ONCE=1; shift ;;
    -h|--help)
      sed -n '2,13p' "$0"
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
      if (( ${#val} >= 2 )) && [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
        val="${val:1:${#val}-2}"
      fi
      # Strict allowlist: never allow USB `.env` to override isolation mode or host CAS path under root.
      case "$key" in
        PXL_ARENAS|PXL_WORKER_TOKEN|PXL_WORKER_NAME|PXL_WORKER_POOL|PXL_WORKER_SLOTS|PXL_CAS_MAX_GB)
          if [[ -z "${!key:-}" ]]; then
            export "$key=$val"
          fi
          ;;
      esac
    fi
  done < "$file"
  return 0
}

# Mount unmounted Ventoy/USB data partitions read-only at boot so systemd multi-user.target
# does not depend on desktop auto-mounting under /media.
# Uses NAME,MOUNTPOINT + blkid so empty or space-containing labels never misalign columns.
probe_unmounted_usb_partitions() {
  [[ "$EUID" -eq 0 ]] || return 0
  command -v lsblk >/dev/null 2>&1 || return 0
  command -v blkid >/dev/null 2>&1 || return 0
  local probe_root="/run/pxl-usb-probe"
  mkdir -p "$probe_root"
  local dev mnt label target
  while read -r dev mnt; do
    [[ -n "$dev" && -z "$mnt" ]] || continue
    label="$(blkid -s LABEL -o value "$dev" 2>/dev/null || true)"
    if [[ "$label" == "Ventoy" || "$label" == "PXL_LIVE" || "$label" == "PXL-LIVE" ]]; then
      target="${probe_root}/$(basename "$dev")"
      mkdir -p "$target"
      if ! mountpoint -q "$target"; then
        mount -o ro,nosuid,nodev,noexec "$dev" "$target" 2>/dev/null || true
      fi
    fi
  done < <(lsblk -rnpo NAME,MOUNTPOINT 2>/dev/null || true)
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

  probe_unmounted_usb_partitions

  local found
  found="$(find /run/pxl-usb-probe /media /mnt /run/media -maxdepth 3 -type f -name 'pxl-worker.env' 2>/dev/null | head -n1 || true)"
  if [[ -n "$found" ]]; then
    echo "$found"
    return 0
  fi
  return 1
}

CFG="$(find_config || true)"
if [[ -z "$CFG" ]]; then
  echo "[pxl-live] No pxl-worker.env found yet."
  echo "[pxl-live] Place pxl-worker.env on the Ventoy USB drive (pxl-live/pxl-worker.env) or /etc/pxl-worker/pxl-worker.env."
  if [[ "$RUN_ONCE" -eq 1 ]]; then
    exit 0
  fi
  # Exit non-zero in systemd boot mode so Restart=on-failure retries while waiting for USB mount/plug-in.
  exit 1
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

# Pin CAS to /var/lib/pxl-cas under root (never let an untrusted USB redirect root CAS pruning).
if [[ "$EUID" -eq 0 ]]; then
  export PXL_CAS_DIR="/var/lib/pxl-cas"
else
  export PXL_CAS_DIR="${PXL_CAS_DIR:-/tmp/pxl-cas-$(id -u)}"
fi
mkdir -p "$PXL_CAS_DIR"
chmod 0700 "$PXL_CAS_DIR" 2>/dev/null || true

# Prefer fast local RAM-backed CAS on Live USBs (avoids slow USB 2.0 writes & flash wear).
# Clamp PXL_CAS_MAX_GB to 1 GiB inside the 2 GiB tmpfs so LRU eviction triggers before ENOSPC.
if [[ "$EUID" -eq 0 ]]; then
  if ! mountpoint -q "$PXL_CAS_DIR"; then
    TOTAL_MEM_KB="$(awk '/MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
    if (( TOTAL_MEM_KB >= 6 * 1024 * 1024 )); then
      mount -t tmpfs -o size=2G,mode=0700 tmpfs "$PXL_CAS_DIR" 2>/dev/null || true
    fi
  fi
  if mountpoint -q "$PXL_CAS_DIR"; then
    if ! [[ "${PXL_CAS_MAX_GB:-}" =~ ^[0-9]+$ ]] || (( PXL_CAS_MAX_GB < 1 || PXL_CAS_MAX_GB > 1 )); then
      export PXL_CAS_MAX_GB=1
    fi
  fi
fi

# Use pre-baked PCH and Java CDS caches if provisioned.
[[ -z "${PXL_CPP_PCH_DIR:-}" && -f /opt/pxl-pch/bits/stdc++.h.gch ]] && export PXL_CPP_PCH_DIR="/opt/pxl-pch"
[[ -z "${PXL_JAVA_CDS_ARCHIVE:-}" && -f /opt/pxl-jvm/pxl.jsa ]] && export PXL_JAVA_CDS_ARCHIVE="/opt/pxl-jvm/pxl.jsa"

# Fail closed as root: never execute untrusted submissions in unsandboxed `--isolation process` as UID 0.
if [[ "$EUID" -eq 0 ]]; then
  if ! command -v isolate >/dev/null 2>&1; then
    echo "[pxl-live] Error: ioi/isolate is required when running as root (refusing unsandboxed --isolation process as UID 0)." >&2
    exit 1
  fi
  ISOLATION="isolate"
else
  ISOLATION="${PXL_ISOLATION:-auto}"
  case "$ISOLATION" in
    auto|isolate|process) ;;
    *)
      echo "[pxl-live] Error: invalid PXL_ISOLATION value '${ISOLATION}' (must be auto, isolate, or process)." >&2
      exit 2
      ;;
  esac
fi

echo "[pxl-live] Running host doctor check..."
/usr/local/bin/pxl-worker doctor --cas-dir "$PXL_CAS_DIR" || true

echo "[pxl-live] Joining ${PXL_ARENAS} as ${PXL_WORKER_NAME} (pool=${PXL_WORKER_POOL}, slots=${PXL_WORKER_SLOTS}, isolation=${ISOLATION}, cas-max-gb=${PXL_CAS_MAX_GB:-4})..."
exec /usr/local/bin/pxl-worker join --isolation "$ISOLATION"
