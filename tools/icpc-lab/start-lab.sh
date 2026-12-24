#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

PRESET="4gb"
WITH_LAN=0
WITH_CAS_PROXY=0
WITH_WORKERS=0
TARGET_URL=""
TEAMS=60
UI_LISTEN="127.0.0.1:7070"
NO_UI=0
SKIP_DOCKER=0

usage() {
  cat <<EOF
PXL ICPC Lab Launcher

Usage:
  ./tools/icpc-lab/start-lab.sh [options]

Options:
  --preset <2gb|4gb|8gb>   VPS CPU/RAM cap preset for local Arena + Postgres (default: 4gb)
  --with-cas-proxy         Start LAN CAS edge cache proxy container (:8090)
  --with-lan               Start LAN Arena (:3001) + LAN Postgres + cluster-sync daemon (:8095)
  --with-workers           Start heterogeneous local judge workers (ref, fast, slow, IDE)
  --target <url>           Skip local Docker Arena and attach to an existing staging Arena URL
  --teams <N>              Number of synthetic contest teams to seed (default: 60)
  --listen <addr:port>     Live Web UI listen address (default: 127.0.0.1:7070)
  --no-ui                  Only start topology + seed manifest; do not start the Web UI
  -h, --help               Show this help
EOF
}

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Option $1 requires a value" >&2
    exit 1
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --preset) require_arg "$@"; PRESET="$2"; shift 2 ;;
    --with-lan) WITH_LAN=1; shift ;;
    --with-cas-proxy) WITH_CAS_PROXY=1; shift ;;
    --with-workers) WITH_WORKERS=1; shift ;;
    --target) require_arg "$@"; TARGET_URL="$2"; SKIP_DOCKER=1; shift 2 ;;
    --teams) require_arg "$@"; TEAMS="$2"; shift 2 ;;
    --listen) require_arg "$@"; UI_LISTEN="$2"; shift 2 ;;
    --no-ui) NO_UI=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

case "${PRESET}" in
  2gb|4gb|8gb) ;;
  *) echo "Unknown preset '${PRESET}'. Expected one of: 2gb, 4gb, 8gb" >&2; exit 1 ;;
esac

if ! [[ "${TEAMS}" =~ ^[0-9]+$ ]] || [[ "${TEAMS}" -lt 2 || "${TEAMS}" -gt 400 ]]; then
  echo "Invalid --teams value '${TEAMS}': must be an integer between 2 and 400" >&2
  exit 1
fi

PRESET_FILE="${SCRIPT_DIR}/presets/${PRESET}.env"
MANIFEST_PATH="${SCRIPT_DIR}/.lab-manifest.json"
BIN_PATH="${SCRIPT_DIR}/icpc-lab"

echo "==> Building icpc-lab Go binary..."
(cd "${SCRIPT_DIR}" && go build -o "${BIN_PATH}" ./cmd/icpc-lab)

if [[ "${SKIP_DOCKER}" -eq 0 ]]; then
  # Ensure local bind-mounted CAS/ICPC directories exist and are writable by container uid 1001
  mkdir -p \
    "${SCRIPT_DIR}/.lab-data/arena/cas" \
    "${SCRIPT_DIR}/.lab-data/arena-icpc" \
    "${SCRIPT_DIR}/.lab-data/arena-lan/cas" \
    "${SCRIPT_DIR}/.lab-data/arena-lan-icpc"
  chmod 0777 \
    "${SCRIPT_DIR}/.lab-data/arena" \
    "${SCRIPT_DIR}/.lab-data/arena/cas" \
    "${SCRIPT_DIR}/.lab-data/arena-icpc" \
    "${SCRIPT_DIR}/.lab-data/arena-lan" \
    "${SCRIPT_DIR}/.lab-data/arena-lan/cas" \
    "${SCRIPT_DIR}/.lab-data/arena-lan-icpc"

  PROFILES=()
  CORE_SERVICES=(postgres arena toxiproxy)
  if [[ "${WITH_LAN}" -eq 1 ]]; then
    PROFILES+=(--profile lan)
    CORE_SERVICES+=(postgres-lan arena-lan)
  fi

  echo "==> Starting local lab core (preset: ${PRESET})..."
  docker compose -f "${SCRIPT_DIR}/docker-compose.yml" --env-file "${PRESET_FILE}" \
    ${PROFILES[@]+"${PROFILES[@]}"} up -d "${CORE_SERVICES[@]}"

  echo "==> Initializing Toxiproxy links (cloud_sync, worker_ingress, cas_proxy)..."
  TOXI_OK=0
  for _ in $(seq 1 20); do
    if "${BIN_PATH}" init-toxiproxy --toxiproxy http://127.0.0.1:8474 >/dev/null 2>&1; then
      TOXI_OK=1
      break
    fi
    sleep 1
  done
  if [[ "${TOXI_OK}" -ne 1 ]]; then
    echo "ERROR: Toxiproxy did not become ready on http://127.0.0.1:8474" >&2
    exit 1
  fi

  ARENA_PORT="${LAB_ARENA_PORT:-3000}"
  echo "==> Waiting for Primary Arena health on http://127.0.0.1:${ARENA_PORT}..."
  ARENA_OK=0
  for _ in $(seq 1 45); do
    if curl -fsS "http://127.0.0.1:${ARENA_PORT}/api/health/icpc" >/dev/null 2>&1; then
      ARENA_OK=1
      break
    fi
    sleep 2
  done
  if [[ "${ARENA_OK}" -ne 1 ]]; then
    echo "ERROR: Primary Arena did not become healthy on http://127.0.0.1:${ARENA_PORT}" >&2
    exit 1
  fi

  if [[ "${WITH_LAN}" -eq 1 ]]; then
    echo "==> Waiting for LAN Mirror Arena health on http://127.0.0.1:3001..."
    LAN_OK=0
    for _ in $(seq 1 45); do
      if curl -fsS "http://127.0.0.1:3001/api/health/icpc" >/dev/null 2>&1; then
        LAN_OK=1
        break
      fi
      sleep 2
    done
    if [[ "${LAN_OK}" -ne 1 ]]; then
      echo "ERROR: LAN Mirror Arena did not become healthy on http://127.0.0.1:3001" >&2
      exit 1
    fi
  fi

  PG_USER="${LAB_PG_USER:-pxl_lab}"
  PG_PASS="${LAB_PG_PASS:-pxl_lab_local_only}"
  PG_DB="${LAB_PG_DB:-pxl_lab}"
  PG_PORT="${LAB_PG_PORT:-55432}"
  PG_LAN_PORT="${LAB_PG_LAN_PORT:-55433}"

  SEED_ARGS=(
    --target "http://127.0.0.1:${ARENA_PORT}"
    --toxiproxy "http://127.0.0.1:8474"
    --teams "${TEAMS}"
    --out "${MANIFEST_PATH}"
  )
  [[ "${WITH_CAS_PROXY}" -eq 1 ]] && SEED_ARGS+=(--cas-proxy "http://127.0.0.1:8090")
  if [[ "${WITH_LAN}" -eq 1 ]]; then
    SEED_ARGS+=(
      --lan "http://127.0.0.1:3001"
      --cluster-sync-health "http://127.0.0.1:8095/healthz"
      --lan-db-url "postgresql://${PG_USER}:${PG_PASS}@127.0.0.1:${PG_LAN_PORT}/${PG_DB}_lan"
      --lan-cas-dir "${SCRIPT_DIR}/.lab-data/arena-lan/cas"
    )
  fi

  echo "==> Seeding realistic Native ICPC contest (${TEAMS} teams, 8 CAS Merkle problems)..."
  NODE_PATH="${REPO_ROOT}/apps/arena/node_modules" \
  DATABASE_URL="postgresql://${PG_USER}:${PG_PASS}@127.0.0.1:${PG_PORT}/${PG_DB}" \
  APP_SECRET="${LAB_APP_SECRET:-pxl_lab_dev_app_secret_do_not_use_in_prod_32bytes}" \
  SESSION_SECRET="${LAB_SESSION_SECRET:-pxl_lab_dev_session_secret_do_not_use_in_prod_32b}" \
  PXL_CAS_DIR="${SCRIPT_DIR}/.lab-data/arena/cas" \
    "${REPO_ROOT}/apps/arena/node_modules/.bin/tsx" --tsconfig "${REPO_ROOT}/apps/arena/tsconfig.json" \
      "${SCRIPT_DIR}/scripts/seed-lab-contest.ts" "${SEED_ARGS[@]}"

  if [[ "${WITH_WORKERS}" -eq 1 || "${WITH_CAS_PROXY}" -eq 1 || "${WITH_LAN}" -eq 1 ]]; then
    eval "$(node - "${MANIFEST_PATH}" <<'NODE'
const fs = require("fs");
const m = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const sh = (v) => "'" + String(v || "").replace(/'/g, "'\\''") + "'";
console.log("export LAB_WORKER_TOKEN_REF=" + sh(m.workerTokens?.reference));
console.log("export LAB_WORKER_TOKEN_OFFICIAL=" + sh(m.workerTokens?.official));
console.log("export LAB_WORKER_TOKEN_OFFICIAL_SLOW=" + sh(m.workerTokens?.officialSlow));
console.log("export LAB_WORKER_TOKEN_IDE=" + sh(m.workerTokens?.ide));
console.log("export LAB_CLUSTER_SYNC_TOKEN=" + sh(m.clusterSyncToken));
console.log("export LAB_CONTEST_ID=" + sh(m.contestId));
NODE
)"

    if [[ "${WITH_CAS_PROXY}" -eq 1 ]]; then
      PROFILES+=(--profile cas-proxy)
      export LAB_WORKER_ARENAS="http://toxiproxy:18082,http://toxiproxy:18081"
    else
      export LAB_WORKER_ARENAS="http://toxiproxy:18081"
    fi
    [[ "${WITH_WORKERS}" -eq 1 ]] && PROFILES+=(--profile workers)

    echo "==> Starting optional lab profiles (${PROFILES[*]})..."
    docker compose -f "${SCRIPT_DIR}/docker-compose.yml" --env-file "${PRESET_FILE}" \
      ${PROFILES[@]+"${PROFILES[@]}"} up -d
  fi
else
  echo "==> External target mode: ${TARGET_URL}"
  if [[ -f "${MANIFEST_PATH}" ]]; then
    EXISTING_TARGET="$(node -e 'const fs=require("fs"); try { console.log(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).targetUrl || ""); } catch { console.log(""); }' "${MANIFEST_PATH}")"
    if [[ "${EXISTING_TARGET%/}" != "${TARGET_URL%/}" ]]; then
      echo "WARNING: Existing ${MANIFEST_PATH} points to '${EXISTING_TARGET}', not '${TARGET_URL}'." >&2
      echo "Re-seed your staging DB first so icpc-lab targets '${TARGET_URL}':" >&2
      echo "  NODE_PATH=\"\$(pwd)/apps/arena/node_modules\" DATABASE_URL=... APP_SECRET=... SESSION_SECRET=... PXL_CAS_DIR=... \\" >&2
      echo "    ./apps/arena/node_modules/.bin/tsx --tsconfig apps/arena/tsconfig.json tools/icpc-lab/scripts/seed-lab-contest.ts \\" >&2
      echo "      --allow-staging-db --target ${TARGET_URL} --teams ${TEAMS} --out ${MANIFEST_PATH}" >&2
      exit 1
    fi
  else
    echo "NOTE: ${MANIFEST_PATH} not found yet. Seed your staging DB first with:"
    echo "  NODE_PATH=\"\$(pwd)/apps/arena/node_modules\" DATABASE_URL=... APP_SECRET=... SESSION_SECRET=... PXL_CAS_DIR=... \\"
    echo "    ./apps/arena/node_modules/.bin/tsx --tsconfig apps/arena/tsconfig.json tools/icpc-lab/scripts/seed-lab-contest.ts \\"
    echo "      --allow-staging-db --target ${TARGET_URL} --teams ${TEAMS} --out ${MANIFEST_PATH}"
  fi
fi

if [[ "${NO_UI}" -eq 1 ]]; then
  echo "==> Lab ready! Launch UI anytime with:"
  echo "    ${BIN_PATH} serve --manifest ${MANIFEST_PATH} --listen ${UI_LISTEN}"
  exit 0
fi

echo "==> Launching PXL ICPC Lab Live UI on http://${UI_LISTEN}"
exec "${BIN_PATH}" serve --manifest "${MANIFEST_PATH}" --listen "${UI_LISTEN}"
