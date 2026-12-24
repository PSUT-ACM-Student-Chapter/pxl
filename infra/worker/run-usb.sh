#!/usr/bin/env bash
# Portable zero-install Linux launcher for pxl-worker (runs directly from a USB flash drive).
#
# Solves common university lab restrictions:
#   - Copies the static binary off the USB stick into an executable local dir (bypasses `noexec` USB mounts)
#   - Uses a non-root writable CAS directory (/tmp/pxl-cas-<uid>) by default
#   - Automatically uses `ioi/isolate` when installed + usable (setuid/root), otherwise falls back
#     cleanly to `--isolation process` for proctored labs without `sudo`
#   - Loads optional `pxl-worker.env` sitting next to this script so staff can preconfigure a USB stick once
#
# Usage:
#   ./run-usb.sh doctor
#   ./run-usb.sh calibrate
#   PXL_WORKER_TOKEN="pxl_wrk_..." ./run-usb.sh join --arenas "https://arena.psutacm.com" --pool official --slots 2
#   ./run-usb.sh cas-proxy --upstream "https://arena.psutacm.com" --listen "0.0.0.0:8090"
#   ./run-usb.sh   # if pxl-worker.env is present next to run-usb.sh, runs `join` automatically

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Load optional pxl-worker.env without executing arbitrary shell code.
load_env_file() {
  local env_file="$1"
  [[ -f "$env_file" ]] || return 0
  while IFS= read -r raw || [[ -n "$raw" ]]; do
    # Strip CR and leading/trailing spaces
    raw="${raw%$'\r'}"
    [[ -z "$raw" || "$raw" =~ ^[[:space:]]*# ]] && continue
    if [[ "$raw" =~ ^[[:space:]]*(PXL_[A-Z0-9_]+)[[:space:]]*=(.*)$ ]]; then
      local key="${BASH_REMATCH[1]}"
      local val="${BASH_REMATCH[2]}"
      # Trim surrounding single or double quotes if matched
      val="${val#"${val%%[![:space:]]*}"}"
      val="${val%"${val##*[![:space:]]}"}"
      if (( ${#val} >= 2 )) && [[ ( "$val" == \"*\" && "$val" == *\" ) || ( "$val" == \'*\' && "$val" == *\' ) ]]; then
        val="${val:1:${#val}-2}"
      fi
      # Do not clobber env vars already explicitly passed by the caller.
      if [[ -z "${!key:-}" ]]; then
        export "$key=$val"
      fi
    fi
  done < "$env_file"
}

load_env_file "${SCRIPT_DIR}/pxl-worker.env"

# Support optional USB-bundled compilers in ./toolchain/bin and resolve relative PXL_TOOLCHAIN_DIR against SCRIPT_DIR
if [[ -z "${PXL_TOOLCHAIN_DIR:-}" && -d "${SCRIPT_DIR}/toolchain/bin" ]]; then
  export PXL_TOOLCHAIN_DIR="${SCRIPT_DIR}/toolchain"
elif [[ -n "${PXL_TOOLCHAIN_DIR:-}" && "${PXL_TOOLCHAIN_DIR}" != /* && -d "${SCRIPT_DIR}/${PXL_TOOLCHAIN_DIR}" ]]; then
  export PXL_TOOLCHAIN_DIR="$(cd "${SCRIPT_DIR}/${PXL_TOOLCHAIN_DIR}" && pwd)"
fi
if [[ -n "${PXL_TOOLCHAIN_DIR:-}" ]]; then
  if [[ -d "${PXL_TOOLCHAIN_DIR}/bin" ]]; then
    export PATH="${PXL_TOOLCHAIN_DIR}/bin:${PATH}"
  elif [[ -d "${PXL_TOOLCHAIN_DIR}" ]]; then
    export PATH="${PXL_TOOLCHAIN_DIR}:${PATH}"
  fi
fi

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) BIN_NAME="pxl-worker-linux-amd64" ;;
  aarch64|arm64) BIN_NAME="pxl-worker-linux-arm64" ;;
  *)
    echo "Error: unsupported Linux architecture: $ARCH" >&2
    exit 1
    ;;
esac

SRC_BIN=""
for candidate in \
  "${SCRIPT_DIR}/${BIN_NAME}" \
  "${SCRIPT_DIR}/bin/${BIN_NAME}" \
  "${SCRIPT_DIR}/pxl-worker" \
  "$(command -v pxl-worker 2>/dev/null || true)"; do
  if [[ -n "$candidate" && -f "$candidate" ]]; then
    SRC_BIN="$candidate"
    break
  fi
done

if [[ -z "$SRC_BIN" ]]; then
  echo "Error: could not find ${BIN_NAME} next to run-usb.sh (or pxl-worker in PATH)." >&2
  echo "Download pxl-worker-usb-kit.zip from GitHub Releases or run ./infra/worker/build-usb-kit.sh." >&2
  exit 1
fi

# Copy off the USB mount into a user-owned, non-symlink executable directory to bypass `noexec` mounts
# and prevent `/tmp` pre-creation hijacking or `ETXTBSY` on concurrent runs.
UID_NUM="$(id -u)"
pick_exec_dir() {
  local dir tmp_bin target
  for dir in "${XDG_RUNTIME_DIR:-}/pxl-worker-usb" "${HOME:-}/.cache/pxl-worker-usb" "/tmp/pxl-worker-usb-${UID_NUM}" "/dev/shm/pxl-worker-usb-${UID_NUM}"; do
    [[ -n "$dir" && "$dir" != "/pxl-worker-usb" && "$dir" != "/.cache/pxl-worker-usb" ]] || continue
    if [[ -e "$dir" ]]; then
      [[ -d "$dir" && ! -L "$dir" && -O "$dir" ]] || continue
    else
      (umask 077 && mkdir -p "$dir") 2>/dev/null || continue
    fi
    chmod 0700 "$dir" 2>/dev/null || true
    target="${dir}/pxl-worker"
    tmp_bin="$(mktemp "${dir}/.pxl-worker.XXXXXX" 2>/dev/null || true)"
    [[ -n "$tmp_bin" ]] || continue
    if cp -f "$SRC_BIN" "$tmp_bin" 2>/dev/null && chmod 0700 "$tmp_bin" 2>/dev/null && mv -f "$tmp_bin" "$target" 2>/dev/null; then
      if "$target" version >/dev/null 2>&1; then
        echo "$target"
        return 0
      fi
    else
      rm -f "$tmp_bin" 2>/dev/null || true
    fi
  done
  return 1
}

RUN_BIN="$(pick_exec_dir || true)"
if [[ -z "$RUN_BIN" ]]; then
  echo "Error: could not execute pxl-worker in \$XDG_RUNTIME_DIR, \$HOME/.cache, /tmp, or /dev/shm." >&2
  echo "This host appears to enforce noexec across all user-writable filesystems. Boot the PXL Live Linux USB instead." >&2
  exit 1
fi

# Default to a user-owned, non-symlink CAS directory so root access to /var/lib/pxl-cas is never required.
if [[ -z "${PXL_CAS_DIR:-}" ]]; then
  if [[ -n "${HOME:-}" && -d "${HOME}" && -w "${HOME}" ]]; then
    export PXL_CAS_DIR="${HOME}/.pxl-cas"
  else
    tmp_cas="/tmp/pxl-cas-${UID_NUM}"
    if [[ -e "$tmp_cas" && ( ! -d "$tmp_cas" || -L "$tmp_cas" || ! -O "$tmp_cas" ) ]]; then
      tmp_cas="$(mktemp -d "/tmp/pxl-cas-${UID_NUM}.XXXXXX")"
    fi
    export PXL_CAS_DIR="$tmp_cas"
  fi
fi

if [[ $# -eq 0 ]]; then
  if [[ -n "${PXL_ARENAS:-}" && -n "${PXL_WORKER_TOKEN:-}" ]]; then
    set -- join
  else
    set -- doctor
  fi
fi

SUBCMD="$1"
shift

EXTRA_ARGS=()
if [[ "$SUBCMD" == "join" ]]; then
  # Check if caller already specified --isolation
  HAS_ISO_FLAG=0
  for arg in "$@"; do
    case "$arg" in
      --isolation|--isolation=*) HAS_ISO_FLAG=1 ;;
    esac
  done
  if [[ "$HAS_ISO_FLAG" -eq 0 && -z "${PXL_ISOLATION:-}" ]]; then
    ISO_BIN="$(command -v isolate 2>/dev/null || true)"
    if [[ -n "$ISO_BIN" && ( "$EUID" -eq 0 || -u "$ISO_BIN" ) ]]; then
      EXTRA_ARGS+=(--isolation isolate)
    else
      echo "[pxl-usb] ioi/isolate is not available with root/setuid on this PC — using --isolation process (proctored lab mode)." >&2
      EXTRA_ARGS+=(--isolation process)
    fi
  fi
fi

exec "$RUN_BIN" "$SUBCMD" "${EXTRA_ARGS[@]}" "$@"
