#!/usr/bin/env bash
# Builds a self-contained USB flash-drive kit (`pxl-worker-usb-kit/` + `pxl-worker-usb-kit.zip`)
# containing static Linux (amd64, arm64) and native Windows (amd64) pxl-worker binaries plus
# plug-and-run USB launchers (run-usb.sh, run-usb.ps1, run-usb.bat).
#
# Usage:
#   ./infra/worker/build-usb-kit.sh [--bin-dir <prebuilt-dir>] [--out-dir <output-dir>]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BIN_DIR=""
OUT_DIR="${REPO_ROOT}/apps/worker/dist"

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bin-dir) require_arg "$@"; BIN_DIR="$2"; shift 2 ;;
    --out-dir) require_arg "$@"; OUT_DIR="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,7p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

mkdir -p "$OUT_DIR"
KIT_DIR="${OUT_DIR}/pxl-worker-usb-kit"
rm -rf "$KIT_DIR"
mkdir -p "$KIT_DIR"

if [[ -n "$BIN_DIR" ]]; then
  echo "[usb-kit] Copying prebuilt binaries from ${BIN_DIR}..."
  for bin in pxl-worker-linux-amd64 pxl-worker-linux-arm64 pxl-worker-windows-amd64.exe; do
    if [[ ! -f "${BIN_DIR}/${bin}" ]]; then
      echo "Error: missing prebuilt binary ${BIN_DIR}/${bin}" >&2
      exit 1
    fi
    cp -f "${BIN_DIR}/${bin}" "${KIT_DIR}/${bin}"
  done
else
  echo "[usb-kit] Cross-compiling static pxl-worker binaries (linux/amd64, linux/arm64, windows/amd64)..."
  (
    cd "${REPO_ROOT}/apps/worker"
    CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "${KIT_DIR}/pxl-worker-linux-amd64" ./cmd/pxl-worker
    CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o "${KIT_DIR}/pxl-worker-linux-arm64" ./cmd/pxl-worker
    CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "${KIT_DIR}/pxl-worker-windows-amd64.exe" ./cmd/pxl-worker
  )
fi

chmod +x "${KIT_DIR}/pxl-worker-linux-amd64" "${KIT_DIR}/pxl-worker-linux-arm64"
cp -f "${SCRIPT_DIR}/run-usb.sh" "${KIT_DIR}/run-usb.sh"
cp -f "${SCRIPT_DIR}/run-usb.ps1" "${KIT_DIR}/run-usb.ps1"
cp -f "${SCRIPT_DIR}/run-usb.bat" "${KIT_DIR}/run-usb.bat"
cp -f "${SCRIPT_DIR}/pxl-worker.env.example" "${KIT_DIR}/pxl-worker.env.example"
chmod +x "${KIT_DIR}/run-usb.sh"

cat > "${KIT_DIR}/README-USB.txt" <<'EOF'
PXL Native Judge — Portable USB Worker Kit
==========================================
Copy this entire folder onto any USB flash drive. Zero Docker, zero WSL2,
zero sudo, and zero internet downloads required on the lab PC.

1) QUICK CHECK (verify compilers on the PC)
   - Linux:   bash ./run-usb.sh doctor
   - Windows: double-click or run `run-usb.bat doctor`
              (or PowerShell: `.\run-usb.ps1 -Command doctor`)

2) PLUG-AND-RUN MODE (recommended for 5+ lab PCs)
   - Copy `pxl-worker.env.example` to `pxl-worker.env` in this folder.
   - Paste your Arena URL (`PXL_ARENAS`) and minted join token (`PXL_WORKER_TOKEN`).
   - On Linux:   bash ./run-usb.sh
   - On Windows: run-usb.bat  (or .\run-usb.ps1)

3) ONE-OFF COMMAND MODE
   - Linux:
       PXL_WORKER_TOKEN="pxl_wrk_..." bash ./run-usb.sh join \
         --arenas "https://arena.psutacm.com" --name "Lab301-PC01" --pool official --slots 2
   - Windows (PowerShell):
       .\run-usb.ps1 -Arenas "https://arena.psutacm.com" -Token "pxl_wrk_..." -Name "Lab301-Win01" -Pool official -Slots 2
   - Windows (CMD, works even when PowerShell scripts are blocked):
       set PXL_WORKER_TOKEN=pxl_wrk_...
       run-usb.bat join --arenas https://arena.psutacm.com --name Lab301-Win01 --pool official --slots 2

4) OPTIONAL PORTABLE COMPILERS ON USB
   If a lab PC has no g++/python/java installed, drop a portable toolchain (e.g.
   WinLibs MinGW on Windows) into a `toolchain/` subfolder next to `run-usb.bat`.
   The launcher automatically exposes `PXL_TOOLCHAIN_DIR=./toolchain`.

5) STRICT SANDBOXING NOTE
   On Linux without root/ioi-isolate and on native Windows, the launcher runs in
   `--isolation process` mode (suitable for proctored university labs). For strict
   cgroups v2 + ioi/isolate sandboxing on locked-down lab PCs, boot the PXL Live
   Linux USB (`infra/live-usb/`).
EOF

(
  cd "$KIT_DIR"
  sha256sum pxl-worker-linux-amd64 pxl-worker-linux-arm64 pxl-worker-windows-amd64.exe run-usb.sh run-usb.ps1 run-usb.bat > SHA256SUMS.txt
)

ZIP_PATH="${OUT_DIR}/pxl-worker-usb-kit.zip"
rm -f "$ZIP_PATH"
if command -v zip >/dev/null 2>&1; then
  (cd "$OUT_DIR" && zip -qr "pxl-worker-usb-kit.zip" "pxl-worker-usb-kit")
elif command -v python3 >/dev/null 2>&1; then
  python3 - "$OUT_DIR" "$ZIP_PATH" <<'PY'
import os, sys, zipfile
out_dir, zip_path = sys.argv[1], sys.argv[2]
kit_dir = os.path.join(out_dir, "pxl-worker-usb-kit")
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(kit_dir):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, out_dir)
            zf.write(full, rel)
PY
else
  echo "[usb-kit] Warning: neither zip nor python3 found; skipped creating ${ZIP_PATH} (folder ready at ${KIT_DIR})." >&2
fi

echo "[usb-kit] Ready:"
echo "  Folder: ${KIT_DIR}"
[[ -f "$ZIP_PATH" ]] && echo "  Archive: ${ZIP_PATH}"
