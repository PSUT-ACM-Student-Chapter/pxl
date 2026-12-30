#!/bin/sh
# First-boot Postgres init hook for infra/docker-compose.stack.yml.
# Creates isolated databases for Arena, Reviews, and IDE inside the single shared
# Postgres 16 container (POSTGRES_DB already creates the Arena database).
set -eu

validate_ident() {
  label="$1"
  ident="$2"
  case "$ident" in
    *[!a-zA-Z0-9_]*|"")
      echo "[stack-init-dbs] Refusing invalid ${label} identifier: ${ident}" >&2
      exit 1
      ;;
  esac
}

validate_ident "POSTGRES_USER" "${POSTGRES_USER:-}"

create_db_if_missing() {
  db_name="$1"
  validate_ident "database" "$db_name"
  exists="$(psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v db="$db_name" -tA <<'SQL'
SELECT 1 FROM pg_database WHERE datname = :'db';
SQL
  )"
  if [ "$exists" != "1" ]; then
    echo "[stack-init-dbs] Creating database ${db_name}..."
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
      -v db="$db_name" -v owner="$POSTGRES_USER" <<'SQL'
CREATE DATABASE :"db" OWNER :"owner";
SQL
  fi
}

create_db_if_missing "${ARENA_DB:-arena}"
create_db_if_missing "${REVIEWS_DB:-reviews}"
create_db_if_missing "${IDE_DB:-ide}"
