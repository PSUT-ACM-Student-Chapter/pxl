#!/usr/bin/env bash
set -euo pipefail

# PXL ICPC Resolver launcher (mirrors official ICPC Tools resolver.sh).
# Resolve symlinks so pxl-resolver.sh can be symlinked onto PATH safely.
SOURCE="${BASH_SOURCE[0]}"
while [[ -L "${SOURCE}" ]]; do
  DIR="$(cd -P "$(dirname "${SOURCE}")" && pwd)"
  SOURCE="$(readlink "${SOURCE}")"
  [[ "${SOURCE}" != /* ]] && SOURCE="${DIR}/${SOURCE}"
done
SCRIPT_DIR="$(cd -P "$(dirname "${SOURCE}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required to run pxl-resolver." >&2
  exit 1
fi

exec node "${SCRIPT_DIR}/pxl-resolver.mjs" "$@"
