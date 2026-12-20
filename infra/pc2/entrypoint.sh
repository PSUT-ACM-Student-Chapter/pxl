#!/usr/bin/env bash
set -euo pipefail

ROLE="${1:-}"
PC2_SERVER_HOST="${PC2_SERVER_HOST:-pc2-server}"
PC2_SERVER_PORT="${PC2_SERVER_PORT:-50002}"

wait_for_server() {
  local host="$1"
  local port="$2"
  echo "[pc2] Waiting for ${host}:${port}..."
  for _ in $(seq 1 60); do
    if (: < "/dev/tcp/${host}/${port}") >/dev/null 2>&1; then
      echo "[pc2] ${host}:${port} is reachable."
      return 0
    fi
    sleep 2
  done
  echo "[pc2] Timed out waiting for ${host}:${port}." >&2
  exit 1
}

write_client_ini() {
  local target="$1"
  cat > "$target" <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}
EOF
}

install_ini_override() {
  local override="$1"
  local target="$2"
  local label="$3"
  if [[ -f "$override" && -s "$override" ]]; then
    echo "[${label}] Using config override from ${override}"
    tr -d '\r' < "$override" > "$target"
    return 0
  fi
  return 1
}

case "$ROLE" in
  server)
    if [[ -z "${PC2_CONTEST_PASSWORD:-}" ]]; then
      echo "[pc2-server] ERROR: PC2_CONTEST_PASSWORD must be set." >&2
      exit 1
    fi

    if ! install_ini_override /pc2-files/config/server.pc2v9.ini /data/pc2v9.ini pc2-server; then
      cat > /data/pc2v9.ini <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}

[server]
wtiport=8080
wtiwsName=/websocket
EOF
    fi

    cd /data
    exec java \
      -Djdk.crypto.KeyAgreement.legacyKDF=true \
      -Djava.rmi.server.hostname="${PC2_RMI_HOST:-$PC2_SERVER_HOST}" \
      -Xms256M \
      -Xmx"${PC2_SERVER_HEAP:-1G}" \
      -cp "/opt/pc2/lib/*" \
      edu.csus.ecs.pc2.Starter \
      --server \
      --nogui \
      --login "${PC2_SERVER_LOGIN:-site1}" \
      --password "${PC2_SERVER_PASSWORD:-site1}" \
      --contestpassword "${PC2_CONTEST_PASSWORD}"
    ;;

  wti)
    if [[ -z "${WTI_PUBLIC_URL:-}" ]]; then
      echo "[pc2-wti] ERROR: WTI_PUBLIC_URL must be set (e.g. https://pc2.psutacm.com)." >&2
      exit 1
    fi

    wait_for_server "$PC2_SERVER_HOST" "$PC2_SERVER_PORT"

    PUBLIC_URL="${WTI_PUBLIC_URL%/}"
    if [[ "$PUBLIC_URL" == https://* ]]; then
      WS_URL="wss://${PUBLIC_URL#https://}"
    elif [[ "$PUBLIC_URL" == http://* ]]; then
      WS_URL="ws://${PUBLIC_URL#http://}"
    else
      echo "[pc2-wti] ERROR: WTI_PUBLIC_URL must start with http:// or https://" >&2
      exit 1
    fi

    if ! install_ini_override /pc2-files/config/wti.pc2v9.ini /opt/wti/pc2v9.ini pc2-wti; then
      cat > /opt/wti/pc2v9.ini <<EOF
[client]
server=${PC2_SERVER_HOST}:${PC2_SERVER_PORT}

[server]
wtiport=8080
wtiwsName=/websocket
wtiscoreboardaccount=${WTI_SCOREBOARD_ACCOUNT:-scoreboard2}
wtiscoreboardpassword=${WTI_SCOREBOARD_PASSWORD:-scoreboard2}
EOF
    fi

    # Restore write permissions before regenerating appconfig.json (for container restarts),
    # then lock both file and parent directory read-only so WebTeamInterface-1.1.jar's
    # ServerInit.updateUIAppConfig() cannot delete/overwrite it with the container's internal IP.
    chmod 755 /opt/wti/WebContent/WTI-UI/assets
    chmod 644 /opt/wti/WebContent/WTI-UI/assets/appconfig.json 2>/dev/null || true
    cat > /opt/wti/WebContent/WTI-UI/assets/appconfig.json <<EOF
{
  "baseUrl": "${PUBLIC_URL}/api",
  "websocketUrl": "${WS_URL}/websocket/WTISocket"
}
EOF
    chmod 444 /opt/wti/WebContent/WTI-UI/assets/appconfig.json
    chmod 555 /opt/wti/WebContent/WTI-UI/assets

    cd /opt/wti
    exec java \
      -Djdk.crypto.KeyAgreement.legacyKDF=true \
      -Djava.rmi.server.hostname="${PC2_WTI_RMI_HOST:-pc2-wti}" \
      -Xms64M \
      -Xmx"${PC2_WTI_HEAP:-512M}" \
      -jar WebTeamInterface-1.1.jar
    ;;

  admin)
    if [[ -z "${VNC_PASSWORD:-}" ]]; then
      echo "[pc2-admin] ERROR: VNC_PASSWORD must be set." >&2
      exit 1
    fi
    if (( ${#VNC_PASSWORD} > 8 )); then
      echo "[pc2-admin] WARNING: Standard VNC auth truncates VNC_PASSWORD to 8 characters; ensure Coolify HTTP Basic Auth is enabled." >&2
    fi

    mkdir -p /home/pc2/files/config || true
    write_client_ini /home/pc2/pc2v9.ini
    wait_for_server "$PC2_SERVER_HOST" "$PC2_SERVER_PORT"

    export DISPLAY=:1
    RESOLUTION="${VNC_RESOLUTION:-1366x800}"

    rm -f /tmp/.X1-lock /tmp/.X11-unix/X1
    Xvfb :1 -screen 0 "${RESOLUTION}x24" -ac +extension GLX +render -noreset &
    for _ in $(seq 1 30); do
      [[ -S /tmp/.X11-unix/X1 ]] && break
      sleep 0.2
    done

    fluxbox &
    autocutsel -fork
    autocutsel -selection PRIMARY -fork

    (umask 077 && x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vncpass >/dev/null)
    (
      while true; do
        x11vnc -display :1 -rfbauth /tmp/vncpass -listen 127.0.0.1 -rfbport 5900 -forever -shared -noxdamage -quiet || true
        sleep 1
      done
    ) &

    # Auto-launch pc2admin inside the virtual desktop (right-click desktop to reopen if closed)
    (
      cd /home/pc2
      java \
        -Djdk.crypto.KeyAgreement.legacyKDF=true \
        -Djava.rmi.server.hostname="${PC2_ADMIN_RMI_HOST:-pc2-admin}" \
        -Xms64M \
        -Xmx512M \
        -cp "/opt/pc2/lib/*" \
        edu.csus.ecs.pc2.Starter
    ) &

    exec websockify --web=/usr/share/novnc 6080 127.0.0.1:5900
    ;;

  judge)
    wait_for_server "$PC2_SERVER_HOST" "$PC2_SERVER_PORT"
    write_client_ini /work/pc2v9.ini

    cd /work
    exec java \
      -Djdk.crypto.KeyAgreement.legacyKDF=true \
      -Djava.rmi.server.hostname="${PC2_JUDGE_RMI_HOST:-pc2-judge}" \
      -Xms64M \
      -Xmx"${PC2_JUDGE_HEAP:-512M}" \
      -cp "/opt/pc2/lib/*" \
      edu.csus.ecs.pc2.Starter \
      --nogui \
      --login "${PC2_JUDGE_LOGIN:-judge1}" \
      --password "${PC2_JUDGE_PASSWORD:-judge1}"
    ;;

  *)
    echo "Usage: $0 {server|wti|admin|judge}" >&2
    exit 1
    ;;
esac
