#!/usr/bin/env bash
# Prepares a Ventoy-ready Bootable Live Linux USB payload directory (or writes directly to a
# mounted Ventoy USB drive) containing:
#   - Static pxl-worker binary (linux/amd64 + arm64)
#   - One-time provisioning script (`provision-live-node.sh`) + boot launcher (`pxl-live-boot.sh`)
#   - `pxl-worker.env.example` template for 60-second contest-day token drop-in
#   - Optional Ventoy `ventoy/ventoy.json` + ext4 `casper-rw` persistence image (`--create-persistence-gb`)
#   - Optional portable zero-Docker LAN Arena kit or offline Docker image bundle on the same USB!
#
# Usage:
#   ./infra/live-usb/build-live-usb.sh \
#     --target /media/$USER/Ventoy \
#     [--iso-name ubuntu-24.04.2-desktop-amd64.iso] \
#     [--create-persistence-gb 4] \
#     [--bin-dir ./apps/worker/dist] \
#     [--include-portable-lan ./dist/pxl-lan-portable] \
#     [--include-lan-bundle ./pxl-lan-images.tar]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
TARGET_DIR="${REPO_ROOT}/dist/pxl-live-usb"
ISO_NAME="ubuntu-24.04.2-desktop-amd64.iso"
PERSIST_GB=0
BIN_DIR=""
PORTABLE_LAN_DIR=""
LAN_BUNDLE_TAR=""

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) require_arg "$@"; TARGET_DIR="$2"; shift 2 ;;
    --iso-name) require_arg "$@"; ISO_NAME="$2"; shift 2 ;;
    --create-persistence-gb) require_arg "$@"; PERSIST_GB="$2"; shift 2 ;;
    --bin-dir) require_arg "$@"; BIN_DIR="$2"; shift 2 ;;
    --include-portable-lan) require_arg "$@"; PORTABLE_LAN_DIR="$2"; shift 2 ;;
    --include-lan-bundle) require_arg "$@"; LAN_BUNDLE_TAR="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

ISO_NAME="${ISO_NAME#/}"
if [[ -z "$ISO_NAME" || "$ISO_NAME" == *".."* || ! "$ISO_NAME" =~ ^[A-Za-z0-9._/-]+$ ]]; then
  echo "Error: invalid --iso-name '${ISO_NAME}' (use only letters, digits, ., _, -, / with no '..')." >&2
  exit 2
fi

if ! [[ "$PERSIST_GB" =~ ^[0-9]+$ ]]; then
  echo "Error: --create-persistence-gb must be a non-negative integer." >&2
  exit 2
fi

LIVE_DIR="${TARGET_DIR}/pxl-live"
mkdir -p "$LIVE_DIR" "${TARGET_DIR}/ventoy"

# 1. Build or copy static Linux pxl-worker binaries
if [[ -n "$BIN_DIR" && -f "${BIN_DIR}/pxl-worker-linux-amd64" ]]; then
  echo "[live-usb] Copying prebuilt pxl-worker binaries from ${BIN_DIR}..."
  cp -f "${BIN_DIR}/pxl-worker-linux-amd64" "${LIVE_DIR}/pxl-worker-linux-amd64"
  [[ -f "${BIN_DIR}/pxl-worker-linux-arm64" ]] && cp -f "${BIN_DIR}/pxl-worker-linux-arm64" "${LIVE_DIR}/pxl-worker-linux-arm64"
else
  echo "[live-usb] Building static pxl-worker-linux-amd64 binary..."
  (
    cd "${REPO_ROOT}/apps/worker"
    CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "${LIVE_DIR}/pxl-worker-linux-amd64" ./cmd/pxl-worker
  )
fi
chmod +x "${LIVE_DIR}/pxl-worker-linux-amd64"

# 2. Copy provisioning, boot, and USB fallback scripts
cp -f "${SCRIPT_DIR}/provision-live-node.sh" "${LIVE_DIR}/provision-live-node.sh"
cp -f "${SCRIPT_DIR}/pxl-live-boot.sh" "${LIVE_DIR}/pxl-live-boot.sh"
cp -f "${REPO_ROOT}/infra/worker/pxl-worker.env.example" "${LIVE_DIR}/pxl-worker.env.example"
cp -f "${REPO_ROOT}/infra/worker/run-usb.sh" "${LIVE_DIR}/run-usb.sh"
chmod +x "${LIVE_DIR}/provision-live-node.sh" "${LIVE_DIR}/pxl-live-boot.sh" "${LIVE_DIR}/run-usb.sh"

# 3. Optional Ventoy persistence image (`casper-rw`) + ventoy.json
if (( PERSIST_GB > 0 )); then
  PERSIST_IMG="${TARGET_DIR}/ventoy/pxl-persistence.dat"
  if [[ -f "$PERSIST_IMG" ]]; then
    echo "[live-usb] Persistence image already exists at ${PERSIST_IMG} (leaving intact)."
  else
    if ! command -v mkfs.ext4 >/dev/null 2>&1; then
      echo "Error: mkfs.ext4 (e2fsprogs) is required to create the persistence image." >&2
      exit 1
    fi
    TARGET_FSTYPE="$(df -T "$TARGET_DIR" 2>/dev/null | awk 'NR==2 {print $2}' || true)"
    PERSIST_MB="$(( PERSIST_GB * 1024 ))"
    if [[ "$TARGET_FSTYPE" == "vfat" || "$TARGET_FSTYPE" == "msdos" ]] && (( PERSIST_MB >= 4096 )); then
      echo "[live-usb] Target filesystem is FAT32 (4 GiB - 1B max file size) — clamping persistence image to 4095 MiB."
      PERSIST_MB=4095
    fi
    echo "[live-usb] Creating ${PERSIST_MB} MiB ext4 persistence image (label: casper-rw) at ${PERSIST_IMG}..."
    if [[ "$TARGET_FSTYPE" != "vfat" && "$TARGET_FSTYPE" != "msdos" ]] && command -v truncate >/dev/null 2>&1; then
      truncate -s "${PERSIST_MB}M" "$PERSIST_IMG"
    else
      dd if=/dev/zero of="$PERSIST_IMG" bs=1M count="$PERSIST_MB" status=progress
    fi
    mkfs.ext4 -F -L casper-rw "$PERSIST_IMG" >/dev/null
  fi

  cat > "${TARGET_DIR}/ventoy/ventoy.json" <<EOF
{
  "persistence": [
    {
      "image": "/${ISO_NAME}",
      "backend": [
        "/ventoy/pxl-persistence.dat"
      ],
      "autosel": 1
    }
  ]
}
EOF
  echo "[live-usb] Wrote Ventoy persistence config: ${TARGET_DIR}/ventoy/ventoy.json (for /${ISO_NAME})"
fi

# 4. Optional offline LAN Arena assets on the exact same USB stick
if [[ -n "$PORTABLE_LAN_DIR" ]]; then
  if [[ ! -d "$PORTABLE_LAN_DIR" ]]; then
    echo "Error: portable LAN directory not found: ${PORTABLE_LAN_DIR}" >&2
    exit 1
  fi
  echo "[live-usb] Copying zero-Docker portable LAN Arena kit..."
  rm -rf "${TARGET_DIR}/pxl-lan-portable"
  cp -R "$PORTABLE_LAN_DIR" "${TARGET_DIR}/pxl-lan-portable"
fi

if [[ -n "$LAN_BUNDLE_TAR" ]]; then
  if [[ ! -f "$LAN_BUNDLE_TAR" ]]; then
    echo "Error: offline Docker bundle not found: ${LAN_BUNDLE_TAR}" >&2
    exit 1
  fi
  echo "[live-usb] Copying offline LAN Docker image bundle..."
  cp -f "$LAN_BUNDLE_TAR" "${TARGET_DIR}/pxl-lan-images.tar"
fi

cat > "${LIVE_DIR}/README-LIVE-USB.txt" <<EOF
PXL Bootable Live Linux USB — Judge Node Kit
============================================
1. Install Ventoy on a 16+ GB USB 3.0 flash drive (https://www.ventoy.net).
2. Copy Ubuntu 24.04 Desktop/Server Live ISO (${ISO_NAME}) to the root of the Ventoy partition.
3. Copy this folder (\`pxl-live/\`) and \`ventoy/\` onto the Ventoy partition.
4. ONE-TIME SETUP (while online):
   - Boot any PC from the USB (choose the persistence option when Ventoy prompts).
   - Open a terminal, mount the Ventoy data partition if not auto-mounted, and run:
       sudo /path/to/pxl-live/provision-live-node.sh
   - Shut down cleanly so changes flush into \`ventoy/pxl-persistence.dat\`.
5. CONTEST DAY (works on locked-down lab PCs in ~60 seconds, zero downloads):
   - Copy \`pxl-live/pxl-worker.env.example\` -> \`pxl-live/pxl-worker.env\` with your
     Arena URL and minted worker token (or copy from Arena Admin Studio → USB / Live .env tab).
   - Boot the lab PC from this USB stick. \`pxl-live-worker.service\` automatically joins
     with full ioi/isolate + cgroups v2 + precompiled C++ PCH & Java CDS!
EOF

echo ""
echo "[live-usb] Live USB payload ready at: ${TARGET_DIR}"
echo "  Next: copy ${ISO_NAME} to the Ventoy USB root and follow ${LIVE_DIR}/README-LIVE-USB.txt"
