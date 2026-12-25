#!/usr/bin/env bash
# Zero-Docker PC^2 9.10.0 launcher for Linux & macOS.
# Automatically downloads, SHA256-verifies, and extracts PC^2 + WebTeamInterface (WTI).
#
# Modes:
#   admin  - Launch native PC^2 Admin / Judge GUI connected to VPS pc2-server.
#   wti    - Run local WTI on http://<lan-ip>:8080 bridged to VPS pc2-server
#            (lets lab students connect over LAN even if psutacm.com domains are not whitelisted!).
#   judge  - Run native headless auto-judge connected to VPS pc2-server.
#   local  - Run a full offline PC^2 stack (server + WTI + admin) on this machine.
#
# Usage:
#   PC2_SERVER_HOST=<pc2-server-ip> ./infra/pc2/pc2-native.sh admin
#   PC2_SERVER_HOST=<pc2-server-ip> WTI_SCOREBOARD_PASSWORD='...' ./infra/pc2/pc2-native.sh wti
#   PC2_SERVER_HOST=<pc2-server-ip> PC2_JUDGE_LOGIN=judge2 PC2_JUDGE_PASSWORD='...' ./infra/pc2/pc2-native.sh judge
#   PC2_CONTEST_PASSWORD='...' ./infra/pc2/pc2-native.sh local

set -euo pipefail

PC2_VERSION="9.10.0-7065"
PC2_DIR="pc2-9.10.0"
PC2_SHA256="ab60258228381cd24e766234d1e4cccdddf8b20fe2ba5785e95d1efc5af92392"
PC2_URL="https://github.com/pc2ccs/builds/releases/download/v${PC2_VERSION}/pc2-${PC2_VERSION}.tar.gz"
WTI_ARCHIVE="WebTeamInterface-1.1-7065.tar.gz"
WTI_DIR="WebTeamInterface-1.1"

MODE="${1:-admin}"
PC2_SERVER_PORT="${PC2_SERVER_PORT:-50002}"
WTI_PORT="${WTI_PORT:-8080}"
WTI_SCOREBOARD_ACCOUNT="${WTI_SCOREBOARD_ACCOUNT:-scoreboard2}"
WTI_SCOREBOARD_PASSWORD="${WTI_SCOREBOARD_PASSWORD:-scoreboard2}"
PC2_JUDGE_LOGIN="${PC2_JUDGE_LOGIN:-judge2}"
PC2_CONTEST_PASSWORD="${PC2_CONTEST_PASSWORD:-change-me-local-contest}"
PC2_HOME="${PC2_HOME:-${HOME}/.cache/pxl-pc2-${PC2_VERSION}}"

if [[ "$MODE" != "admin" && "$MODE" != "wti" && "$MODE" != "judge" && "$MODE" != "local" ]]; then
  echo "Usage: $0 {admin|wti|judge|local}" >&2
  exit 1
fi

if ! command -v java >/dev/null 2>&1; then
  echo "[pc2-native] ERROR: Java 17+ is required." >&2
  exit 1
fi

verify_sha256() {
  local file="$1"
  local expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "${expected}  ${file}" | sha256sum -c - >/dev/null
  elif command -v shasum >/dev/null 2>&1; then
    echo "${expected}  ${file}" | shasum -a 256 -c - >/dev/null
  else
    echo "[pc2-native] ERROR: Neither sha256sum nor shasum is installed." >&2
    exit 1
  fi
}

detect_lan_ip() {
  if [[ -n "${LAN_IP:-}" ]]; then
    printf '%s' "$LAN_IP"
    return 0
  fi
  local ip=""
  if command -v ip >/dev/null 2>&1; then
    ip="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
  fi
  if [[ -z "$ip" ]] && command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  if [[ -z "$ip" ]] && command -v ipconfig >/dev/null 2>&1; then
    ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
  fi
  printf '%s' "${ip:-127.0.0.1}"
}

detect_rmi_ip() {
  if [[ -n "${LOCAL_RMI_HOST:-}" ]]; then
    printf '%s' "$LOCAL_RMI_HOST"
    return 0
  fi

  if ! command -v tailscale >/dev/null 2>&1; then
    echo "[pc2-native] Tailscale not found — attempting to install..." >&2
    if [[ "$(uname -s)" == "Linux" ]]; then
      curl -fsSL https://tailscale.com/install.sh | sh >&2
    elif [[ "$(uname -s)" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install --cask tailscale >&2
    else
      echo "[pc2-native] ERROR: Install Tailscale (https://tailscale.com/download) or set LOCAL_RMI_HOST=<ip>." >&2
      exit 1
    fi
  fi

  local ts_ip
  ts_ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  if [[ -z "$ts_ip" ]]; then
    echo "[pc2-native] Connecting to Tailscale..." >&2
    local ts_cmd=(tailscale up)
    if [[ -n "${TS_AUTHKEY:-}" ]]; then
      ts_cmd+=(--auth-key="$TS_AUTHKEY")
    fi
    if [[ "$(uname -s)" == "Linux" && "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
      sudo "${ts_cmd[@]}" >&2
    else
      "${ts_cmd[@]}" >&2
    fi
    for _ in $(seq 1 15); do
      ts_ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
      [[ -n "$ts_ip" ]] && break
      sleep 1
    done
  fi

  if [[ -n "$ts_ip" ]]; then
    printf '%s' "$ts_ip"
    return 0
  fi
  echo "[pc2-native] ERROR: Could not obtain Tailscale IPv4. Set LOCAL_RMI_HOST=<your-vpn-or-lan-ip>." >&2
  exit 1
}

ensure_installed() {
  local pc2_root="${PC2_HOME}/pc2"
  local wti_root="${PC2_HOME}/wti"
  if [[ -d "${pc2_root}/lib" && -f "${wti_root}/WebTeamInterface-1.1.jar" ]]; then
    return 0
  fi
  mkdir -p "$pc2_root" "$wti_root"
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  local local_archive=""
  for candidate in \
    "${PC2_ARCHIVE:-}" \
    "${script_dir}/pc2-${PC2_VERSION}.tar.gz" \
    "${script_dir}/cache/pc2-${PC2_VERSION}.tar.gz"; do
    if [[ -n "$candidate" && -f "$candidate" ]]; then
      local_archive="$candidate"
      break
    fi
  done

  local tar_path=""
  local tmp_tar=""
  trap '[[ -n "$tmp_tar" ]] && rm -f "$tmp_tar"' RETURN
  if [[ -n "$local_archive" ]]; then
    echo "[pc2-native] Using pre-cached offline archive: ${local_archive}"
    tar_path="$local_archive"
  else
    tmp_tar="$(mktemp /tmp/pc2-XXXXXX.tar.gz)"
    echo "[pc2-native] Downloading PC^2 v${PC2_VERSION}..."
    curl -fsSL -o "$tmp_tar" "$PC2_URL"
    tar_path="$tmp_tar"
  fi
  verify_sha256 "$tar_path" "$PC2_SHA256"
  tar -xzf "$tar_path" -C "$pc2_root" --strip-components=1 "$PC2_DIR"
  tar -xzf "${pc2_root}/projects/${WTI_ARCHIVE}" -C "$wti_root" --strip-components=1 "$WTI_DIR"
  echo "[pc2-native] PC^2 + WTI extracted to ${PC2_HOME}"
}

ensure_installed
PC2_ROOT="${PC2_HOME}/pc2"
WTI_ROOT="${PC2_HOME}/wti"

if [[ "$MODE" == "local" ]]; then
  HOST_LAN="$(detect_lan_ip)"
  DATA_DIR="${PC2_HOME}/local-data"
  mkdir -p "$DATA_DIR"

  cat > "${DATA_DIR}/pc2v9.ini" <<EOF
[client]
server=127.0.0.1:${PC2_SERVER_PORT}

[server]
wtiport=${WTI_PORT}
wtiwsName=/websocket
EOF

  cat > "${WTI_ROOT}/pc2v9.ini" <<EOF
[client]
server=127.0.0.1:${PC2_SERVER_PORT}

[server]
wtiport=${WTI_PORT}
wtiwsName=/websocket
wtiscoreboardaccount=${WTI_SCOREBOARD_ACCOUNT}
wtiscoreboardpassword=${WTI_SCOREBOARD_PASSWORD}
EOF

  cat > "${WTI_ROOT}/WebContent/WTI-UI/assets/appconfig.json" <<EOF
{
  "baseUrl": "http://${HOST_LAN}:${WTI_PORT}/api",
  "websocketUrl": "ws://${HOST_LAN}:${WTI_PORT}/websocket/WTISocket"
}
EOF

  echo "[pc2-native] Starting local pc2-server on 127.0.0.1:${PC2_SERVER_PORT}..."
  (
    cd "$DATA_DIR"
    java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname=127.0.0.1 \
      -Xms256M -Xmx1G -cp "${PC2_ROOT}/lib/*" edu.csus.ecs.pc2.Starter \
      --server --nogui --login site1 --password site1 --contestpassword "$PC2_CONTEST_PASSWORD"
  ) &
  SERVER_PID=$!

  trap 'kill "$SERVER_PID" "${WTI_PID:-}" 2>/dev/null || true' EXIT

  for _ in $(seq 1 30); do
    if (: < "/dev/tcp/127.0.0.1/${PC2_SERVER_PORT}") >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done

  echo "[pc2-native] Starting local WTI on http://${HOST_LAN}:${WTI_PORT}..."
  (
    cd "$WTI_ROOT"
    java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname=127.0.0.1 \
      -Xms64M -Xmx512M -jar WebTeamInterface-1.1.jar
  ) &
  WTI_PID=$!

  echo "[pc2-native] Students open: http://${HOST_LAN}:${WTI_PORT}"
  echo "[pc2-native] Launching PC^2 Admin GUI (close it or Ctrl+C to stop)..."
  cd "$DATA_DIR"
  java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname=127.0.0.1 \
    -Xms64M -Xmx512M -cp "${PC2_ROOT}/lib/*" edu.csus.ecs.pc2.Starter
  exit 0
fi

PC2_SERVER_HOST="${PC2_SERVER_HOST:-pc2-server}"
RMI_IP="$(detect_rmi_ip)"
echo "[pc2-native] Mode: ${MODE} | Server: ${PC2_SERVER_HOST}:${PC2_SERVER_PORT} | Local RMI IP: ${RMI_IP}"

case "$MODE" in
  admin)
    WORK_DIR="${PC2_HOME}/work-admin"
    mkdir -p "$WORK_DIR"
    cat > "${WORK_DIR}/pc2v9.ini" <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}
EOF
    cd "$WORK_DIR"
    exec java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname="${RMI_IP}" \
      -Xms64M -Xmx"${PC2_ADMIN_HEAP:-512M}" -cp "${PC2_ROOT}/lib/*" edu.csus.ecs.pc2.Starter
    ;;

  wti)
    HOST_LAN="$(detect_lan_ip)"
    cat > "${WTI_ROOT}/pc2v9.ini" <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}

[server]
wtiport=${WTI_PORT}
wtiwsName=/websocket
wtiscoreboardaccount=${WTI_SCOREBOARD_ACCOUNT}
wtiscoreboardpassword=${WTI_SCOREBOARD_PASSWORD}
EOF
    cat > "${WTI_ROOT}/WebContent/WTI-UI/assets/appconfig.json" <<EOF
{
  "baseUrl": "http://${HOST_LAN}:${WTI_PORT}/api",
  "websocketUrl": "ws://${HOST_LAN}:${WTI_PORT}/websocket/WTISocket"
}
EOF
    echo "[pc2-native] Lab students open: http://${HOST_LAN}:${WTI_PORT} (bridged to VPS ${PC2_SERVER_HOST}:${PC2_SERVER_PORT})"
    cd "$WTI_ROOT"
    exec java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname="${RMI_IP}" \
      -Xms64M -Xmx"${PC2_WTI_HEAP:-512M}" -jar WebTeamInterface-1.1.jar
    ;;

  judge)
    : "${PC2_JUDGE_PASSWORD:?Set PC2_JUDGE_PASSWORD (matching ${PC2_JUDGE_LOGIN} in PC^2 Admin)}"
    WORK_DIR="${PC2_HOME}/work-judge-${PC2_JUDGE_LOGIN}"
    mkdir -p "$WORK_DIR"
    cat > "${WORK_DIR}/pc2v9.ini" <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}
EOF
    cd "$WORK_DIR"
    exec java -Djdk.crypto.KeyAgreement.legacyKDF=true -Djava.rmi.server.hostname="${RMI_IP}" \
      -Xms64M -Xmx"${PC2_JUDGE_HEAP:-512M}" -cp "${PC2_ROOT}/lib/*" edu.csus.ecs.pc2.Starter \
      --nogui --login "${PC2_JUDGE_LOGIN}" --password "${PC2_JUDGE_PASSWORD}"
    ;;
esac
