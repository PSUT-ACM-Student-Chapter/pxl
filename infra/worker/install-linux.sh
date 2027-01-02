#!/usr/bin/env bash
# Zero-Docker bare-metal Linux installer for pxl-worker (Ubuntu 22.04 / 24.04, Debian 12+).
# Supports multiple co-located worker instances on one VM via --service-name and --box-id-offset.
# Usage:
#   sudo PXL_WORKER_TOKEN="pxl_wrk_..." ./infra/worker/install-linux.sh \
#     --arenas "https://arena.psutacm.com" \
#     --name "Lab-301-PC01" \
#     --pool "official" \
#     --slots 4 \
#     --cas-max-gb 8 \
#     --service-name "pxl-worker-official" \
#     --box-id-offset 0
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
CAS_MAX_GB="8"
SERVICE_NAME="pxl-worker"
BOX_ID_OFFSET="0"
ISOLATE_REF="${PXL_ISOLATE_REF:-v2.7}"
PINNED_V27_SHA="8f185bb37f3f23e29b33b0c7727c91c13429abe3"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --arenas) ARENAS="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --pool) POOL="$2"; shift 2 ;;
    --slots) SLOTS="$2"; shift 2 ;;
    --cas-dir) CAS_DIR="$2"; shift 2 ;;
    --cas-max-gb) CAS_MAX_GB="$2"; shift 2 ;;
    --service-name) SERVICE_NAME="$2"; shift 2 ;;
    --box-id-offset) BOX_ID_OFFSET="$2"; shift 2 ;;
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
reject_ctrl "service-name" "$SERVICE_NAME"

if ! [[ "$SERVICE_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$ ]]; then
  echo "Error: --service-name must match ^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$" >&2
  exit 2
fi

case "$POOL" in
  reference|official|ide|emergency) ;;
  *) echo "Error: --pool must be one of reference, official, ide, emergency." >&2; exit 2 ;;
esac

if ! [[ "$SLOTS" =~ ^[0-9]+$ ]] || (( SLOTS < 1 || SLOTS > 32 )); then
  echo "Error: --slots must be an integer between 1 and 32." >&2
  exit 2
fi

if ! [[ "$CAS_MAX_GB" =~ ^[0-9]+$ ]] || (( CAS_MAX_GB < 1 || CAS_MAX_GB > 256 )); then
  echo "Error: --cas-max-gb must be an integer between 1 and 256." >&2
  exit 2
fi

if ! [[ "$BOX_ID_OFFSET" =~ ^[0-9]+$ ]] || (( BOX_ID_OFFSET < 0 || BOX_ID_OFFSET > 900 )); then
  echo "Error: --box-id-offset must be an integer between 0 and 900." >&2
  exit 2
fi

if [[ "$EUID" -ne 0 ]]; then
  echo "Please run with sudo so isolate and the systemd service can be installed." >&2
  exit 1
fi

echo "[1/5] Installing compilers and ioi/isolate dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates g++ openjdk-21-jdk-headless python3 git make libcap-dev libsystemd-dev pkg-config

if ! command -v isolate >/dev/null 2>&1; then
  echo "[2/5] Building ioi/isolate (${ISOLATE_REF}) from source..."
  tmp_iso="$(mktemp -d)"
  trap 'rm -rf "$tmp_iso"' EXIT
  git clone --depth 1 --branch="$ISOLATE_REF" https://github.com/ioi/isolate.git "$tmp_iso"
  if [[ "$ISOLATE_REF" == "v2.7" ]]; then
    actual_sha="$(git -C "$tmp_iso" rev-parse HEAD)"
    if [[ "$actual_sha" != "$PINNED_V27_SHA" ]]; then
      echo "Error: ioi/isolate v2.7 commit SHA mismatch (expected ${PINNED_V27_SHA}, got ${actual_sha})." >&2
      exit 1
    fi
  fi
  make -C "$tmp_iso" isolate install
  rm -rf "$tmp_iso"
  trap - EXIT
else
  echo "[2/5] ioi/isolate already installed: $(command -v isolate)"
fi
chmod u+s "$(command -v isolate)"

echo "[3/5] Prebuilding C++ PCH and JVM CDS fast-lane caches..."
mkdir -p /opt/pxl-pch/bits /opt/pxl-jvm
STDC_HEADER="$(find /usr/include -path '*/bits/stdc++.h' -print -quit 2>/dev/null || true)"
if [[ -n "$STDC_HEADER" && ! -f /opt/pxl-pch/bits/stdc++.h.gch ]]; then
  printf '#include_next <bits/stdc++.h>\n' >/opt/pxl-pch/bits/stdc++.h
  g++ -std=gnu++20 -O2 -x c++-header "$STDC_HEADER" -o /opt/pxl-pch/bits/stdc++.h.gch || true
fi
if command -v java >/dev/null 2>&1 && [[ ! -f /opt/pxl-jvm/pxl.jsa ]]; then
  java -Xmx256m -XX:+UseSerialGC -Xshare:dump -XX:SharedArchiveFile=/opt/pxl-jvm/pxl.jsa >/dev/null 2>&1 || true
fi

if ! command -v pxl-worker >/dev/null 2>&1; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
  if command -v go >/dev/null 2>&1 && [[ -f "$REPO_ROOT/apps/worker/go.mod" ]]; then
    echo "[4/5] Building pxl-worker from local repo..."
    (cd "$REPO_ROOT/apps/worker" && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/pxl-worker ./cmd/pxl-worker)
  else
    echo "Error: pxl-worker binary not found in PATH and Go toolchain not installed." >&2
    echo "Install Go 1.24+ or copy the prebuilt pxl-worker binary to /usr/local/bin/pxl-worker." >&2
    exit 1
  fi
else
  echo "[4/5] pxl-worker already installed: $(command -v pxl-worker)"
fi

ENV_PATH="/etc/pxl-worker/${SERVICE_NAME}.env"
UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}.service"

echo "[5/5] Configuring systemd service ${SERVICE_NAME}.service..."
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
  printf 'PXL_CAS_MAX_GB=%s\n' "$CAS_MAX_GB"
  printf 'PXL_BOX_ID_OFFSET=%s\n' "$BOX_ID_OFFSET"
  printf 'PXL_CPP_PCH_DIR=/opt/pxl-pch\n'
  printf 'PXL_JAVA_CDS_ARCHIVE=/opt/pxl-jvm/pxl.jsa\n'
} >"$ENV_PATH"
chmod 0600 "$ENV_PATH"

cat >"$UNIT_PATH" <<EOF
[Unit]
Description=PXL Native Judge Worker (${SERVICE_NAME})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${ENV_PATH}
ExecStart=/usr/local/bin/pxl-worker join
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now "${SERVICE_NAME}.service"
echo "Done! Check status with: sudo journalctl -u ${SERVICE_NAME} -f"
