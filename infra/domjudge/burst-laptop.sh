#!/usr/bin/env bash
# Attach a committee member's Linux laptop (or WSL2 with Docker) as a temporary
# burst DOMjudge judgehost. Requires zero university lab IT permissions.
#
# Usage:
#   DOMSERVER_BASEURL=https://judge.psutacm.com/ \
#   JUDGEDAEMON_PASSWORD=... \
#   WORKERS=2 \
#   ./infra/domjudge/burst-laptop.sh
#
# Stop & clean up afterwards:
#   docker rm -f $(docker ps -aq --filter "name=pxl-laptop-judgehost-")

set -euo pipefail

: "${DOMSERVER_BASEURL:?Set DOMSERVER_BASEURL (e.g. https://judge.psutacm.com/)}"
: "${JUDGEDAEMON_PASSWORD:?Set JUDGEDAEMON_PASSWORD from Coolify}"
WORKERS="${WORKERS:-2}"

if ! [[ "$WORKERS" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: WORKERS must be a positive integer (got '$WORKERS')" >&2
  exit 1
fi

HOST_TAG="$(hostname | tr -cd 'a-zA-Z0-9-' | cut -c1-16)"

docker pull domjudge/judgehost:8.3.1

for i in $(seq 0 $((WORKERS - 1))); do
  NAME="pxl-laptop-judgehost-${i}"
  docker rm -f "$NAME" >/dev/null 2>&1 || true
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
    domjudge/judgehost:8.3.1
  echo "Started $NAME"
done

echo "All $WORKERS burst judgehost(s) running. Check DOMjudge -> Judgehosts."
