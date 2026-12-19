#!/usr/bin/env bash
# One-command offline / lab-LAN PC^2 launcher (no external domains or internet required).
# Ideal when a university lab firewall does not whitelist psutacm.com domains.
#
# Usage:
#   ./infra/pc2/start-local.sh          # auto-detect LAN IP and start local PC^2 stack
#   LAN_IP=192.168.1.50 ./infra/pc2/start-local.sh
#   ./infra/pc2/start-local.sh stop     # stop local PC^2 stack (keeps volumes)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ACTION="${1:-start}"
RAW_BASE="https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2"

if [[ -f "${SCRIPT_DIR}/docker-compose.yml" ]]; then
  WORK_DIR="$SCRIPT_DIR"
else
  WORK_DIR="${HOME}/.cache/pxl-pc2-docker"
  mkdir -p "$WORK_DIR"
  if [[ "$ACTION" == "start" ]]; then
    echo "[pc2-local] Fetching PC^2 Docker files into ${WORK_DIR}..."
    for f in docker-compose.yml docker-compose.local.yml Dockerfile entrypoint.sh .env.example; do
      curl -fsSL "${RAW_BASE}/${f}" -o "${WORK_DIR}/${f}"
    done
    chmod +x "${WORK_DIR}/entrypoint.sh"
  fi
fi

if [[ "$ACTION" == "stop" ]]; then
  if [[ -f "${WORK_DIR}/docker-compose.yml" ]]; then
    docker compose \
      -f "${WORK_DIR}/docker-compose.yml" \
      -f "${WORK_DIR}/docker-compose.local.yml" \
      down
    echo "[pc2-local] Stopped local PC^2 stack (contest volumes preserved)."
  else
    echo "[pc2-local] No local PC^2 stack found at ${WORK_DIR}."
  fi
  exit 0
fi

if [[ "$ACTION" != "start" ]]; then
  echo "Usage: $0 [start|stop]" >&2
  exit 1
fi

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
  if [[ -z "$ip" ]]; then
    echo "[pc2-local] ERROR: Could not auto-detect LAN IP. Run with LAN_IP=<your-laptop-ip> $0" >&2
    exit 1
  fi
  printf '%s' "$ip"
}

LOCAL_LAN_IP="$(detect_lan_ip)"
ENV_FILE="${WORK_DIR}/.env"

if [[ ! -f "$ENV_FILE" ]]; then
  cp "${WORK_DIR}/.env.example" "$ENV_FILE"
  echo "[pc2-local] Created ${ENV_FILE} from .env.example — change default passwords before a real contest!"
fi

# Update WTI_PUBLIC_URL in .env to match this laptop's current LAN IP so lab browsers reach /api & ws://
TMP_ENV="$(mktemp)"
trap 'rm -f "$TMP_ENV"' EXIT
awk -v url="http://${LOCAL_LAN_IP}:8080" '
  BEGIN { replaced = 0 }
  /^WTI_PUBLIC_URL=/ { print "WTI_PUBLIC_URL=" url; replaced = 1; next }
  { print }
  END { if (!replaced) print "WTI_PUBLIC_URL=" url }
' "$ENV_FILE" > "$TMP_ENV"
mv "$TMP_ENV" "$ENV_FILE"

echo "[pc2-local] Starting offline/LAN PC^2 stack on ${LOCAL_LAN_IP}..."
docker compose \
  --env-file "$ENV_FILE" \
  -f "${WORK_DIR}/docker-compose.yml" \
  -f "${WORK_DIR}/docker-compose.local.yml" \
  up -d --build

cat <<EOF

[pc2-local] PC^2 is starting up! No external domain whitelisting needed:
  Students (WTI):  http://${LOCAL_LAN_IP}:8080
  Admin (noVNC):   http://localhost:6080  (LAN: http://${LOCAL_LAN_IP}:6080)
  Files manager:   http://localhost:8081  (LAN: http://${LOCAL_LAN_IP}:8081)

  Stop afterwards: ./infra/pc2/start-local.sh stop
EOF
