#!/usr/bin/env bash
# Attach a committee member's Linux / macOS / WSL2 laptop as a temporary burst DOMjudge judgehost.
# Requires ONLY Docker (zero Tailscale install & zero VPS SSH needed when using TS_AUTHKEY).
#
# Usage (recommended — Docker-only Tailscale mode, zero SSH):
#   TS_AUTHKEY=tskey-auth-... \
#   JUDGEDAEMON_PASSWORD=... \
#   WORKERS=4 \
#   ./infra/domjudge/burst-laptop.sh
#
# Usage (direct URL if already on Tailscale/WireGuard):
#   DOMSERVER_BASEURL=http://pxl-domserver/ \
#   JUDGEDAEMON_PASSWORD=... \
#   WORKERS=2 \
#   ./infra/domjudge/burst-laptop.sh
#
# Stop & clean up afterwards (removes judgehosts & logs out Tailscale container):
#   ./infra/domjudge/burst-laptop.sh stop

set -euo pipefail

TS_CONTAINER="pxl-laptop-tailscale"
TS_SOCKET="/var/run/tailscale/tailscaled.sock"
TS_IMAGE="${TS_IMAGE:-tailscale/tailscale:stable}"
JUDGE_IMAGE="${JUDGE_IMAGE:-domjudge/judgehost:9.0.2}"

if [[ "${1:-}" == "stop" ]]; then
  IDS="$(docker ps -aq --filter 'name=^pxl-laptop-judgehost-')"
  if [[ -n "$IDS" ]]; then
    # shellcheck disable=SC2086
    docker rm -f $IDS >/dev/null
    echo "Stopped and removed burst judgehost container(s)."
  fi
  if docker ps -aq --filter "name=^${TS_CONTAINER}$" | grep -q .; then
    docker exec "$TS_CONTAINER" tailscale --socket "$TS_SOCKET" logout >/dev/null 2>&1 || true
    docker rm -f "$TS_CONTAINER" >/dev/null 2>&1 || true
    echo "Logged out and removed Tailscale sidecar."
  fi
  exit 0
fi

: "${JUDGEDAEMON_PASSWORD:?Set JUDGEDAEMON_PASSWORD from Coolify}"
WORKERS="${WORKERS:-2}"

if ! [[ "$WORKERS" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: WORKERS must be a positive integer (got '$WORKERS')" >&2
  exit 1
fi

HOST_TAG="$(hostname | cut -d. -f1 | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-' | cut -c1-16 | sed 's/^-*//; s/-*$//')"
HOST_TAG="${HOST_TAG:-linux}"
USE_TS=0

if [[ -n "${TS_AUTHKEY:-}" ]]; then
  USE_TS=1
  TS_DOMSERVER_HOST="${TS_DOMSERVER_HOST:-pxl-domserver}"
  docker exec "$TS_CONTAINER" tailscale --socket "$TS_SOCKET" logout >/dev/null 2>&1 || true
  docker rm -f "$TS_CONTAINER" >/dev/null 2>&1 || true

  docker pull "$TS_IMAGE"
  docker run -d \
    --name "$TS_CONTAINER" \
    --hostname "laptop-${HOST_TAG}" \
    --cap-add NET_ADMIN \
    --cap-add NET_RAW \
    --device /dev/net/tun:/dev/net/tun \
    -e TS_USERSPACE=false \
    -e TS_AUTHKEY="$TS_AUTHKEY" \
    -e TS_HOSTNAME="laptop-${HOST_TAG}" \
    -e TS_SOCKET="$TS_SOCKET" \
    "$TS_IMAGE" >/dev/null

  echo "Waiting for Tailscale sidecar to join tailnet and locate '${TS_DOMSERVER_HOST}'..."
  TS_IP=""
  for _ in $(seq 1 30); do
    sleep 1
    if [[ "$(docker inspect -f '{{.State.Running}}' "$TS_CONTAINER" 2>/dev/null || true)" != "true" ]]; then
      echo "ERROR: Tailscale sidecar exited unexpectedly. Recent logs:" >&2
      docker logs --tail 25 "$TS_CONTAINER" >&2 || true
      docker rm -f "$TS_CONTAINER" >/dev/null 2>&1 || true
      exit 1
    fi
    TS_IP="$(docker exec "$TS_CONTAINER" tailscale --socket "$TS_SOCKET" ip -4 "$TS_DOMSERVER_HOST" 2>/dev/null | head -n1 || true)"
    if [[ "$TS_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      break
    fi
  done
  if [[ -z "$TS_IP" ]]; then
    echo "ERROR: Could not resolve '${TS_DOMSERVER_HOST}' on Tailscale within 30s." >&2
    docker exec "$TS_CONTAINER" tailscale --socket "$TS_SOCKET" status >&2 || true
    docker logs --tail 25 "$TS_CONTAINER" >&2 || true
    exit 1
  fi
  DOMSERVER_BASEURL="http://${TS_IP}/"
  echo "Resolved ${TS_DOMSERVER_HOST} -> ${DOMSERVER_BASEURL}"
else
  : "${DOMSERVER_BASEURL:?Set TS_AUTHKEY or DOMSERVER_BASEURL (e.g. http://pxl-domserver/)}"
fi

docker pull "$JUDGE_IMAGE"

for i in $(seq 0 $((WORKERS - 1))); do
  NAME="pxl-laptop-judgehost-${i}"
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  if [[ "$USE_TS" -eq 1 ]]; then
    docker run -d \
      --name "$NAME" \
      --privileged \
      --cgroupns=host \
      --network "container:${TS_CONTAINER}" \
      -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
      -e CONTAINER_TIMEZONE=Asia/Amman \
      -e DOMSERVER_BASEURL="$DOMSERVER_BASEURL" \
      -e JUDGEDAEMON_USERNAME=judgehost \
      -e JUDGEDAEMON_PASSWORD="$JUDGEDAEMON_PASSWORD" \
      -e DAEMON_ID="$i" \
      "$JUDGE_IMAGE" >/dev/null
  else
    docker run -d \
      --name "$NAME" \
      --privileged \
      --cgroupns=host \
      --hostname "laptop-${HOST_TAG}-${i}" \
      -v /sys/fs/cgroup:/sys/fs/cgroup:rw \
      -e CONTAINER_TIMEZONE=Asia/Amman \
      -e DOMSERVER_BASEURL="$DOMSERVER_BASEURL" \
      -e JUDGEDAEMON_USERNAME=judgehost \
      -e JUDGEDAEMON_PASSWORD="$JUDGEDAEMON_PASSWORD" \
      -e DAEMON_ID="$i" \
      "$JUDGE_IMAGE" >/dev/null
  fi
  echo "Started $NAME"
done

echo "All $WORKERS burst judgehost(s) running. Check DOMjudge -> Judgehosts."
echo "Stop & clean up afterwards: $0 stop"
