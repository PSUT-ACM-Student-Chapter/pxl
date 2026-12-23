#!/usr/bin/env bash
# Zero-Docker bare-metal Linux installer for pxl-worker (Ubuntu 22.04 / 24.04, Debian 12+).
# Usage:
#   sudo PXL_WORKER_TOKEN="pxl_wrk_..." ./infra/worker/install-linux.sh \
#     --arenas "https://arena.psutacm.com" \
#     --name "Lab-301-PC01" \
#     --pool "official" \
#     --slots 4
set -euo pipefail

ARENAS="${PXL_ARENAS:-}"
TOKEN="${PXL_WORKER_TOKEN:-}"
NAME="$(hostname)"
POOL="official"
DEFAULT_SLOTS="$(( $(nproc) / 2 ))"
(( DEFAULT_SLOTS < 1 )) && DEFAULT_SLOTS=1
(( DEFAULT_SLOTS > 32 )) && DEFAULT_SLOTS=32
SLOTS="$DEFAULT_SLOTS"
CAS_DIR="/var/lib/pxl-cas"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --arenas) ARENAS="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --pool) POOL="$2"; shift 2 ;;
    --slots) SLOTS="$2"; shift 2 ;;
    --cas-dir) CAS_DIR="$2"; shift 2 ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

reject_ctrl() {
  local label="$1" val="$2"
  if [[ "$val" =~ [[:cntrl:]] ]]; then
    echo "Error: $label must not contain control characters or newlines." >&2
    exit 2
  fi
}

if [[ -z "$ARENAS" || -z "$TOKEN" ]]; then
  echo "Error: --arenas and PXL_WORKER_TOKEN (or --token) are required." >&2
  exit 2
fi

reject_ctrl "arenas" "$ARENAS"
reject_ctrl "token" "$TOKEN"
reject_ctrl "name" "$NAME"
reject_ctrl "cas-dir" "$CAS_DIR"

case "$POOL" in
  reference|official|ide|emergency) ;;
  *) echo "Error: --pool must be one of reference, official, ide, emergency." >&2; exit 2 ;;
esac

if ! [[ "$SLOTS" =~ ^[0-9]+$ ]] || (( SLOTS < 1 || SLOTS > 32 )); then
  echo "Error: --slots must be an integer between 1 and 32." >&2
  exit 2
fi

if [[ "$EUID" -ne 0 ]]; then
  echo "Please run with sudo so isolate and the systemd service can be installed." >&2
  exit 1
fi

echo "[1/4] Installing compilers and ioi/isolate dependencies..."
apt-get update -qq
apt-get install -y -qq ca-certificates g++ openjdk-21-jdk-headless python3 git make libcap-dev libsystemd-dev pkg-config

if ! command -v isolate >/dev/null 2>&1; then
  echo "[2/4] Building ioi/isolate from source..."
  tmp_iso="$(mktemp -d)"
  git clone --depth 1 https://github.com/ioi/isolate.git "$tmp_iso"
  make -C "$tmp_iso" isolate install
  rm -rf "$tmp_iso"
else
  echo "[2/4] ioi/isolate already installed: $(command -v isolate)"
fi

if ! command -v pxl-worker >/dev/null 2>&1; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
  if command -v go >/dev/null 2>&1 && [[ -f "$REPO_ROOT/apps/worker/go.mod" ]]; then
    echo "[3/4] Building pxl-worker from local repo..."
    (cd "$REPO_ROOT/apps/worker" && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/pxl-worker ./cmd/pxl-worker)
  else
    echo "Error: pxl-worker binary not found in PATH and Go toolchain not installed." >&2
    echo "Install Go 1.24+ or copy the prebuilt pxl-worker binary to /usr/local/bin/pxl-worker." >&2
    exit 1
  fi
fi

echo "[4/4] Configuring systemd service pxl-worker.service..."
mkdir -p "$CAS_DIR" /etc/pxl-worker
chmod 0700 "$CAS_DIR" /etc/pxl-worker

# Write all config via EnvironmentFile (chmod 0600) so ExecStart has zero interpolated args.
umask 077
{
  printf 'PXL_ARENAS=%s\n' "$ARENAS"
  printf 'PXL_WORKER_TOKEN=%s\n' "$TOKEN"
  printf 'PXL_WORKER_NAME=%s\n' "$NAME"
  printf 'PXL_WORKER_POOL=%s\n' "$POOL"
  printf 'PXL_WORKER_SLOTS=%s\n' "$SLOTS"
  printf 'PXL_CAS_DIR=%s\n' "$CAS_DIR"
} >/etc/pxl-worker/env
chmod 0600 /etc/pxl-worker/env

cat >/etc/systemd/system/pxl-worker.service <<'EOF'
[Unit]
Description=PXL Native Judge Worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/pxl-worker/env
ExecStart=/usr/local/bin/pxl-worker join
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now pxl-worker.service
echo "Done! Check status with: sudo journalctl -u pxl-worker -f"
