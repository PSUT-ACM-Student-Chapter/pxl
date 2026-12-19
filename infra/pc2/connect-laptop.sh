#!/usr/bin/env bash
# Connect a committee laptop (over Tailscale, WireGuard, or LAN) to the VPS pc2-server
# to run either:
#   1) Native PC^2 Admin / Judge GUI locally (faster/crisper than noVNC), or
#   2) Burst headless auto-judge container(s) (judge2, judge3, ...) like DOMjudge's burst-laptop.sh.
#
# Prerequisites:
#   - Bidirectional network route between this laptop and pc2-server (e.g. Tailscale subnet router
#     on the VPS advertising the PC^2 Docker subnet; one-way SSH -L / sshuttle will NOT work for Java RMI).
#   - For `admin` mode: Java 17+ (`java`), `curl`, `tar`, `sha256sum` (or `shasum`).
#   - For `judge` mode: Docker.
#
# Usage:
#   # 1. Launch native PC^2 Admin / Judge GUI:
#   PC2_SERVER_HOST=<pc2-server-ip> ./infra/pc2/connect-laptop.sh admin
#
#   # 2. Attach 2 burst headless auto-judges (judge2 & judge3):
#   PC2_SERVER_HOST=<pc2-server-ip> \
#   PC2_JUDGE_PASSWORD='<strong-judge-password>' \
#   WORKERS=2 \
#   ./infra/pc2/connect-laptop.sh judge
#
#   # 3. Stop & remove local burst auto-judge containers:
#   ./infra/pc2/connect-laptop.sh stop

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PC2_VERSION="9.10.0-7065"
PC2_DIR="pc2-9.10.0"
PC2_SHA256="ab60258228381cd24e766234d1e4cccdddf8b20fe2ba5785e95d1efc5af92392"
PC2_URL="https://github.com/pc2ccs/builds/releases/download/v${PC2_VERSION}/pc2-${PC2_VERSION}.tar.gz"

MODE="${1:-admin}"
PC2_SERVER_PORT="${PC2_SERVER_PORT:-50002}"
PC2_HOME="${PC2_HOME:-${HOME}/.cache/pc2-${PC2_VERSION}}"

stop_containers() {
  local ids
  ids="$(docker ps -aq --filter "name=^pxl-pc2-laptop-")"
  if [[ -z "$ids" ]]; then
    echo "[pc2-laptop] No running local PC^2 laptop containers found."
    return 0
  fi
  # shellcheck disable=SC2086
  docker rm -f $ids
  echo "[pc2-laptop] Stopped and removed local PC^2 laptop containers."
}

if [[ "$MODE" == "stop" ]]; then
  stop_containers
  exit 0
fi

if [[ "$MODE" != "admin" && "$MODE" != "wti" && "$MODE" != "judge" ]]; then
  echo "Usage: $0 {admin|wti|judge|stop}" >&2
  exit 1
fi

PC2_SERVER_HOST="${PC2_SERVER_HOST:-pc2-server}"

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

detect_local_ip() {
  if [[ -n "${LOCAL_RMI_HOST:-}" ]]; then
    printf '%s' "$LOCAL_RMI_HOST"
    return 0
  fi

  if ! command -v tailscale >/dev/null 2>&1; then
    echo "[pc2-laptop] Tailscale not found — attempting to install..." >&2
    if [[ "$(uname -s)" == "Linux" ]]; then
      curl -fsSL https://tailscale.com/install.sh | sh >&2
    elif [[ "$(uname -s)" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install --cask tailscale >&2
    else
      echo "[pc2-laptop] ERROR: Install Tailscale (https://tailscale.com/download) or set LOCAL_RMI_HOST=<ip>." >&2
      exit 1
    fi
  fi

  local ts_ip
  ts_ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  if [[ -z "$ts_ip" ]]; then
    echo "[pc2-laptop] Connecting to Tailscale..." >&2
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
  echo "[pc2-laptop] ERROR: Could not obtain Tailscale IPv4. Set LOCAL_RMI_HOST=<your-laptop-vpn-or-lan-ip>." >&2
  exit 1
}

verify_sha256() {
  local file="$1"
  local expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    echo "${expected}  ${file}" | sha256sum -c - >/dev/null
  elif command -v shasum >/dev/null 2>&1; then
    echo "${expected}  ${file}" | shasum -a 256 -c - >/dev/null
  else
    echo "[pc2-laptop] ERROR: Neither sha256sum nor shasum is installed." >&2
    exit 1
  fi
}

ensure_pc2_local() {
  if [[ -d "${PC2_HOME}/lib" ]]; then
    return 0
  fi
  echo "[pc2-laptop] Downloading PC^2 v${PC2_VERSION} into ${PC2_HOME}..."
  local tmp_tar
  tmp_tar="$(mktemp /tmp/pc2-XXXXXX.tar.gz)"
  trap 'rm -f "$tmp_tar"' RETURN
  curl -fsSL -o "$tmp_tar" "$PC2_URL"
  verify_sha256 "$tmp_tar" "$PC2_SHA256"
  mkdir -p "$PC2_HOME"
  tar -xzf "$tmp_tar" -C "$PC2_HOME" --strip-components=1 "$PC2_DIR"
  echo "[pc2-laptop] PC^2 v${PC2_VERSION} verified and extracted."
}

LOCAL_IP="$(detect_local_ip)"
echo "[pc2-laptop] Server: ${PC2_SERVER_HOST}:${PC2_SERVER_PORT} | Local RMI callback IP: ${LOCAL_IP}"

if [[ -f "${SCRIPT_DIR}/Dockerfile" ]]; then
  BUILD_CONTEXT="$SCRIPT_DIR"
else
  BUILD_CONTEXT="https://github.com/PSUT-ACM-Student-Chapter/pxl.git#main:infra/pc2"
fi

case "$MODE" in
  wti)
    if ! command -v docker >/dev/null 2>&1; then
      echo "[pc2-laptop] ERROR: Docker is required for Docker WTI bridge (or use pc2-native.sh wti)." >&2
      exit 1
    fi
    HOST_LAN="$(detect_lan_ip)"
    WTI_PORT="${WTI_PORT:-8080}"
    IMAGE="pxl-pc2-wti:${PC2_VERSION}"
    echo "[pc2-laptop] Building/verifying local WTI image ${IMAGE} from ${BUILD_CONTEXT}..."
    docker build --target wti -t "$IMAGE" "$BUILD_CONTEXT"
    docker rm -f pxl-pc2-laptop-wti >/dev/null 2>&1 || true
    docker run -d \
      --name pxl-pc2-laptop-wti \
      --restart unless-stopped \
      --network host \
      --cap-drop ALL \
      -e PC2_SERVER_HOST="$PC2_SERVER_HOST" \
      -e PC2_SERVER_PORT="$PC2_SERVER_PORT" \
      -e PC2_WTI_RMI_HOST="$LOCAL_IP" \
      -e WTI_PUBLIC_URL="http://${HOST_LAN}:${WTI_PORT}" \
      -e WTI_SCOREBOARD_ACCOUNT="${WTI_SCOREBOARD_ACCOUNT:-scoreboard2}" \
      -e WTI_SCOREBOARD_PASSWORD="${WTI_SCOREBOARD_PASSWORD:-scoreboard2}" \
      "$IMAGE" >/dev/null
    echo "[pc2-laptop] Local WTI bridge running -> VPS ${PC2_SERVER_HOST}:${PC2_SERVER_PORT}"
    echo "[pc2-laptop] Lab students open: http://${HOST_LAN}:${WTI_PORT}"
    echo "[pc2-laptop] Stop afterwards with: $0 stop"
    ;;

  admin)
    if ! command -v java >/dev/null 2>&1; then
      echo "[pc2-laptop] ERROR: Java 17+ is required to run PC^2 Admin/Judge GUI locally." >&2
      exit 1
    fi

    ensure_pc2_local

    WORK_DIR="${PC2_HOME}/work"
    mkdir -p "$WORK_DIR"
    cat > "${WORK_DIR}/pc2v9.ini" <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}
EOF

    echo "[pc2-laptop] Launching PC^2 Starter (log in as administrator1 or judgeN)..."
    cd "$WORK_DIR"
    exec java \
      -Djdk.crypto.KeyAgreement.legacyKDF=true \
      -Djava.rmi.server.hostname="${LOCAL_IP}" \
      -Xms64M \
      -Xmx"${PC2_ADMIN_HEAP:-512M}" \
      -cp "${PC2_HOME}/lib/*" \
      edu.csus.ecs.pc2.Starter
    ;;

  judge)
    if ! command -v docker >/dev/null 2>&1; then
      echo "[pc2-laptop] ERROR: Docker is required for burst judge mode." >&2
      exit 1
    fi

    : "${PC2_JUDGE_PASSWORD:?Set PC2_JUDGE_PASSWORD (matching judgeN password in PC^2 Admin)}"
    WORKERS="${WORKERS:-1}"
    JUDGE_START_ID="${JUDGE_START_ID:-2}"

    if ! [[ "$WORKERS" =~ ^[1-9][0-9]*$ ]]; then
      echo "[pc2-laptop] ERROR: WORKERS must be a positive integer (got '${WORKERS}')." >&2
      exit 1
    fi
    if ! [[ "$JUDGE_START_ID" =~ ^[1-9][0-9]*$ ]]; then
      echo "[pc2-laptop] ERROR: JUDGE_START_ID must be a positive integer (got '${JUDGE_START_ID}')." >&2
      exit 1
    fi

    IMAGE="pxl-pc2-judge:${PC2_VERSION}"
    echo "[pc2-laptop] Building/verifying local judge image ${IMAGE} from ${BUILD_CONTEXT}..."
    docker build --target judge -t "$IMAGE" "$BUILD_CONTEXT"

    for ((offset = 0; offset < WORKERS; offset++)); do
      id=$((JUDGE_START_ID + offset))
      name="pxl-pc2-laptop-judge-${id}"
      login="judge${id}"
      docker rm -f "$name" >/dev/null 2>&1 || true
      docker run -d \
        --name "$name" \
        --restart unless-stopped \
        --network host \
        --read-only \
        --cap-drop ALL \
        --security-opt no-new-privileges:true \
        --cpus "${PC2_JUDGE_CPUS:-1.0}" \
        --memory "${PC2_JUDGE_MEM:-1g}" \
        --pids-limit 128 \
        --tmpfs /work:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000 \
        --tmpfs /tmp:rw,exec,nosuid,nodev,size=256m \
        -e PC2_SERVER_HOST="$PC2_SERVER_HOST" \
        -e PC2_SERVER_PORT="$PC2_SERVER_PORT" \
        -e PC2_JUDGE_RMI_HOST="$LOCAL_IP" \
        -e PC2_JUDGE_LOGIN="$login" \
        -e PC2_JUDGE_PASSWORD="$PC2_JUDGE_PASSWORD" \
        -e PC2_JUDGE_HEAP="${PC2_JUDGE_HEAP:-512M}" \
        "$IMAGE" >/dev/null
      echo "[pc2-laptop] Started ${name} (login: ${login})"
    done

    echo "[pc2-laptop] All ${WORKERS} burst PC^2 judge(s) running. Enable Auto-Judging for them in PC^2 Admin."
    echo "[pc2-laptop] Stop afterwards with: $0 stop"
    ;;
esac
