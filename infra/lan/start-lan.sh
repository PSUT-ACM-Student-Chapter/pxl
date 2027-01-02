#!/usr/bin/env bash
# Turnkey bootstrap script for a Slim & Secure LAN Arena (`ARENA_PROFILE=lan-contest`).
# Zero Tailscale, zero inbound ports required from Cloud — syncs purely via outbound HTTPS.
#
# Usage:
#   ./infra/lan/start-lan.sh \
#     --primary https://arena.psutacm.com \
#     --contest psut-2026 \
#     --token pxl_node_... \
#     [--contest-id <uuid>] \
#     [--local-token pxl_node_...] \
#     [--domain arena-lan.local] \
#     [--node-id lan-arena-1] \
#     [--load-bundle /path/to/pxl-lan-images.tar] \
#     [--reset-env]
#
#   # Export offline Docker image bundle onto a USB stick (run once while online):
#   ./infra/lan/start-lan.sh --save-bundle ./pxl-lan-images.tar

set -euo pipefail

PRIMARY_URL=""
CONTEST_SLUG=""
CONTEST_ID=""
NODE_TOKEN=""
LOCAL_NODE_TOKEN=""
LAN_DOMAIN="arena-lan.local"
NODE_ID="lan-arena-1"
RESET_ENV=0
HAS_CLI_OVERRIDES=0
SAVE_BUNDLE=""
LOAD_BUNDLE=""

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: option $1 requires a non-empty value." >&2
    exit 1
  fi
}

validate_safe_value() {
  local label="$1"
  local val="$2"
  local pattern="$3"
  if [[ "$val" =~ [$'\r\n'] || "$val" == *'$'* || ! "$val" =~ $pattern ]]; then
    echo "Error: invalid ${label} value." >&2
    exit 1
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --primary)
      require_arg "$@"
      PRIMARY_URL="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --contest)
      require_arg "$@"
      CONTEST_SLUG="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --contest-id)
      require_arg "$@"
      CONTEST_ID="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --token)
      require_arg "$@"
      NODE_TOKEN="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --local-token)
      require_arg "$@"
      LOCAL_NODE_TOKEN="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --domain)
      require_arg "$@"
      LAN_DOMAIN="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --node-id)
      require_arg "$@"
      NODE_ID="$2"
      HAS_CLI_OVERRIDES=1
      shift 2
      ;;
    --save-bundle)
      require_arg "$@"
      SAVE_BUNDLE="$2"
      shift 2
      ;;
    --load-bundle)
      require_arg "$@"
      LOAD_BUNDLE="$2"
      shift 2
      ;;
    --reset-env)
      RESET_ENV=1
      shift
      ;;
    -h|--help)
      sed -n '2,19p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is required for the LAN Arena compose bundle." >&2
  echo "Tip: For a zero-Docker USB LAN Arena, use ./infra/lan/build-portable-lan.sh instead." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -n "$SAVE_BUNDLE" ]]; then
  echo "Building and pulling Slim LAN Arena images for offline USB bundle..."
  docker pull postgres:16-alpine
  docker pull caddy:2-alpine
  docker build -t pxl-arena-lan:local -f "${SCRIPT_DIR}/../../apps/arena/Dockerfile" "${SCRIPT_DIR}/../.."
  docker build --target slim -t pxl-cluster-sync:local -f "${SCRIPT_DIR}/../../apps/worker/Dockerfile" "${SCRIPT_DIR}/../../apps/worker"
  mkdir -p "$(dirname "$SAVE_BUNDLE")"
  echo "Saving Docker images to ${SAVE_BUNDLE}..."
  docker save -o "$SAVE_BUNDLE" postgres:16-alpine caddy:2-alpine pxl-arena-lan:local pxl-cluster-sync:local
  echo "Offline Docker bundle ready: ${SAVE_BUNDLE}"
  echo "Load on an offline PC with: ./infra/lan/start-lan.sh --load-bundle ${SAVE_BUNDLE} --contest <slug>"
  exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required to generate local secrets." >&2
  exit 1
fi

[[ -n "${PRIMARY_URL}" ]] && validate_safe_value "--primary" "${PRIMARY_URL}" '^https?://[A-Za-z0-9._:/-]+$'
[[ -n "${CONTEST_SLUG}" ]] && validate_safe_value "--contest" "${CONTEST_SLUG}" '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$'
[[ -n "${CONTEST_ID}" ]] && validate_safe_value "--contest-id" "${CONTEST_ID}" '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
[[ -n "${NODE_TOKEN}" ]] && validate_safe_value "--token" "${NODE_TOKEN}" '^[A-Za-z0-9._-]{16,256}$'
[[ -n "${LOCAL_NODE_TOKEN}" ]] && validate_safe_value "--local-token" "${LOCAL_NODE_TOKEN}" '^[A-Za-z0-9._-]{16,256}$'
validate_safe_value "--domain" "${LAN_DOMAIN}" '^[A-Za-z0-9.-]{1,128}$'
validate_safe_value "--node-id" "${NODE_ID}" '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'

ENV_FILE="${SCRIPT_DIR}/.env.lan"

if [[ -f "${ENV_FILE}" && "${RESET_ENV}" -eq 0 ]]; then
  if [[ "${HAS_CLI_OVERRIDES}" -eq 1 ]]; then
    echo "Error: ${ENV_FILE} already exists. Pass --reset-env to regenerate it with new CLI flags, or run without flags to reuse existing settings." >&2
    exit 1
  fi
  echo "Using existing ${ENV_FILE}."
  # Read display metadata from existing env file
  LAN_DOMAIN="$({ grep -E '^LAN_DOMAIN=' "${ENV_FILE}" || true; } | head -n1 | cut -d= -f2- | tr -d "'\"")"
  CONTEST_SLUG="$({ grep -E '^LAN_CONTEST_SLUG=' "${ENV_FILE}" || true; } | head -n1 | cut -d= -f2- | tr -d "'\"")"
  CONTEST_ID="$({ grep -E '^PXL_CONTEST_ID=' "${ENV_FILE}" || true; } | head -n1 | cut -d= -f2- | tr -d "'\"")"
  PRIMARY_URL="$({ grep -E '^PXL_PRIMARY_URL=' "${ENV_FILE}" || true; } | head -n1 | cut -d= -f2- | tr -d "'\"")"
  NODE_TOKEN="$({ grep -E '^PXL_NODE_TOKEN=' "${ENV_FILE}" || true; } | head -n1 | cut -d= -f2- | tr -d "'\"")"
else
  PG_PASS="$(openssl rand -hex 20)"
  SESS_SECRET="$(openssl rand -hex 32)"
  (
    umask 077
    cat >"${ENV_FILE}" <<EOF
POSTGRES_USER='pxl_lan'
POSTGRES_PASSWORD='${PG_PASS}'
POSTGRES_DB='pxl_lan'
APP_SECRET='${SESS_SECRET}'
SESSION_SECRET='${SESS_SECRET}'
LAN_DOMAIN='${LAN_DOMAIN}'
LAN_CONTEST_SLUG='${CONTEST_SLUG}'
PXL_CONTEST_ID='${CONTEST_ID}'
PXL_NODE_ID='${NODE_ID}'
PXL_PRIMARY_URL='${PRIMARY_URL}'
PXL_NODE_TOKEN='${NODE_TOKEN}'
PXL_LOCAL_NODE_TOKEN='${LOCAL_NODE_TOKEN}'
EOF
  )
  echo "Generated ${ENV_FILE} (mode 0600) with fresh local secrets."
fi

COMPOSE_ARGS=(--env-file "${ENV_FILE}" -f "${SCRIPT_DIR}/docker-compose.lan.yml")
if [[ -n "${PRIMARY_URL}" && -n "${CONTEST_ID}" && -n "${NODE_TOKEN}" ]]; then
  COMPOSE_ARGS+=(--profile sync)
fi

if [[ -n "$LOAD_BUNDLE" ]]; then
  if [[ ! -f "$LOAD_BUNDLE" ]]; then
    echo "Error: offline Docker bundle not found: ${LOAD_BUNDLE}" >&2
    exit 1
  fi
  echo "Loading offline Docker images from ${LOAD_BUNDLE}..."
  docker load -i "$LOAD_BUNDLE"
  echo "Starting Slim LAN Arena (ARENA_PROFILE=lan-contest, offline --no-build)..."
  docker compose "${COMPOSE_ARGS[@]}" up -d --no-build
else
  echo "Starting Slim LAN Arena (ARENA_PROFILE=lan-contest)..."
  docker compose "${COMPOSE_ARGS[@]}" up -d --build
fi

echo ""
echo "Slim LAN Arena is up!"
echo "  Local URL:  https://${LAN_DOMAIN}/icpc/${CONTEST_SLUG}"
echo "  Health:     http://127.0.0.1:3000/api/health"
echo "  Profile:    ARENA_PROFILE=lan-contest (all non-contest routes return 404)"
if [[ -n "${PRIMARY_URL}" && -n "${CONTEST_ID}" && -n "${NODE_TOKEN}" ]]; then
  echo "  Sync:       pxl-worker cluster-sync sidecar active (Cloud <-> LAN)"
fi
echo ""
echo "Next: connect local pxl-worker binaries on any lab PC pointing at https://${LAN_DOMAIN}."
