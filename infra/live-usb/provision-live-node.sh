#!/usr/bin/env bash
# Idempotent one-time provisioning script for a persistent Ubuntu 24.04 Live USB (or Live ISO chroot).
#
# Installs:
#   - Compilers: g++, openjdk-21-jdk-headless, python3
#   - Sandboxing: ioi/isolate (setuid root + cgroups v2)
#   - Worker binary: /usr/local/bin/pxl-worker
#   - Fast-lane caches: C++ bits/stdc++.h.gch (/opt/pxl-pch) + JVM CDS (/opt/pxl-jvm/pxl.jsa)
#   - Auto-boot service: pxl-live-worker.service (reads `pxl-worker.env` from USB partition on boot)
#
# Usage (run ONCE inside your persistent Ubuntu Live USB while online):
#   sudo ./provision-live-node.sh [--worker-bin ./pxl-worker-linux-amd64]
set -euo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Please run with sudo: sudo $0 $*" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKER_BIN=""
ISOLATE_REF="${PXL_ISOLATE_REF:-v2.7}"
PINNED_V27_SHA="8f185bb37f3f23e29b33b0c7727c91c13429abe3"

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a value." >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --worker-bin) require_arg "$@"; WORKER_BIN="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

echo "[1/6] Installing contest compilers and ioi/isolate build dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  ca-certificates curl git make pkg-config \
  g++ openjdk-21-jdk-headless python3 \
  libcap-dev libsystemd-dev

echo "[2/6] Installing ioi/isolate ${ISOLATE_REF} (setuid sandbox)..."
if ! command -v isolate >/dev/null 2>&1; then
  tmp_iso="$(mktemp -d)"
  trap 'rm -rf "$tmp_iso"' EXIT
  git clone --depth 1 --branch "$ISOLATE_REF" https://github.com/ioi/isolate.git "$tmp_iso"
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
  echo "  ioi/isolate already installed: $(command -v isolate)"
fi
chmod u+s "$(command -v isolate)"

echo "[3/6] Installing static pxl-worker binary..."
if [[ -z "$WORKER_BIN" ]]; then
  ARCH="$(uname -m)"
  BIN_NAME="pxl-worker-linux-amd64"
  [[ "$ARCH" == "aarch64" || "$ARCH" == "arm64" ]] && BIN_NAME="pxl-worker-linux-arm64"
  for candidate in \
    "${SCRIPT_DIR}/${BIN_NAME}" \
    "${SCRIPT_DIR}/../worker/bin/${BIN_NAME}" \
    "${SCRIPT_DIR}/../../apps/worker/dist/${BIN_NAME}"; do
    if [[ -f "$candidate" ]]; then
      WORKER_BIN="$candidate"
      break
    fi
  done
fi

if [[ -n "$WORKER_BIN" && -f "$WORKER_BIN" ]]; then
  install -m 0755 "$WORKER_BIN" /usr/local/bin/pxl-worker
elif command -v go >/dev/null 2>&1 && [[ -f "${SCRIPT_DIR}/../../apps/worker/go.mod" ]]; then
  (cd "${SCRIPT_DIR}/../../apps/worker" && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/pxl-worker ./cmd/pxl-worker)
  chmod 0755 /usr/local/bin/pxl-worker
else
  echo "Error: pxl-worker binary not found. Pass --worker-bin /path/to/pxl-worker-linux-amd64." >&2
  exit 1
fi
echo "  Installed: $(/usr/local/bin/pxl-worker version)"

echo "[4/6] Pre-building C++ bits/stdc++.h.gch fast-lane PCH (/opt/pxl-pch)..."
STDCXX_HDR="$(find /usr/include -path '*/bits/stdc++.h' -print -quit 2>/dev/null || true)"
if [[ -n "$STDCXX_HDR" && -f "$STDCXX_HDR" ]]; then
  mkdir -p /opt/pxl-pch/bits
  printf '#include_next <bits/stdc++.h>\n' > /opt/pxl-pch/bits/stdc++.h
  g++ -std=gnu++20 -O2 -pipe -x c++-header "$STDCXX_HDR" -o /opt/pxl-pch/bits/stdc++.h.gch
  chmod -R a+rX /opt/pxl-pch
  echo "  PCH ready at /opt/pxl-pch/bits/stdc++.h.gch"
else
  echo "  Warning: could not locate bits/stdc++.h; skipping PCH prebuild." >&2
fi

echo "[5/6] Pre-building JVM Class Data Sharing archive (/opt/pxl-jvm/pxl.jsa)..."
if command -v java >/dev/null 2>&1; then
  mkdir -p /opt/pxl-jvm
  java -Xshare:dump -XX:SharedArchiveFile=/opt/pxl-jvm/pxl.jsa -XX:+UseSerialGC >/dev/null 2>&1 || true
  if [[ -f /opt/pxl-jvm/pxl.jsa ]]; then
    chmod -R a+rX /opt/pxl-jvm
    echo "  JVM CDS ready at /opt/pxl-jvm/pxl.jsa"
  fi
fi

echo "[6/6] Installing pxl-live-boot & systemd auto-join service..."
install -m 0755 "${SCRIPT_DIR}/pxl-live-boot.sh" /usr/local/bin/pxl-live-boot
mkdir -p /etc/pxl-worker /var/lib/pxl-cas
chmod 0700 /etc/pxl-worker /var/lib/pxl-cas

cat >/etc/systemd/system/pxl-live-worker.service <<'EOF'
[Unit]
Description=PXL Live USB Auto-Join Judge Worker
After=network-online.target local-fs.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/pxl-live-boot
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF

# Only run systemctl if systemd is active (skip cleanly inside a chroot build)
if [[ -d /run/systemd/system ]]; then
  systemctl daemon-reload
  systemctl enable pxl-live-worker.service
else
  mkdir -p /etc/systemd/system/multi-user.target.wants
  ln -sf /etc/systemd/system/pxl-live-worker.service /etc/systemd/system/multi-user.target.wants/pxl-live-worker.service
fi

echo ""
echo "================================================================"
echo " PXL Live Linux USB node is provisioned!"
echo "================================================================"
/usr/local/bin/pxl-worker doctor --cas-dir /var/lib/pxl-cas || true
echo ""
echo "Contest-day usage:"
echo "  1. Drop a 'pxl-worker.env' file on the USB data partition (or /etc/pxl-worker/pxl-worker.env)."
echo "  2. Boot any lab PC from this USB stick — it will auto-join with ioi/isolate!"
echo "  3. Or run manually at any time: sudo pxl-live-boot --config /path/to/pxl-worker.env"
