#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/dev-common.sh
source "$ROOT_DIR/scripts/dev-common.sh"

FOREGROUND=false
INSTALL=false

usage() {
  cat <<EOF
Usage: ./run.sh [options]

Start the local web app (no backend).

Options:
  --foreground   Run web in the foreground (Ctrl+C stops it)
  --install      Run pnpm install before starting
  -h, --help     Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --foreground)
      FOREGROUND=true
      shift
      ;;
    --install)
      INSTALL=true
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      err "Unknown option: $1"
      usage
      exit 1
      ;;
  esac
done

require_cmd curl
require_cmd lsof

if [[ "$INSTALL" == true ]]; then
  require_cmd pnpm
  (cd "$ROOT_DIR" && pnpm install)
else
  ensure_node_deps
fi

cleanup() {
  log ""
  log "Shutting down..."
  stop_web
}

if [[ "$FOREGROUND" == true ]]; then
  trap cleanup EXIT INT TERM
  require_cmd pnpm
  print_dev_status
  log "Running web in foreground. Press Ctrl+C to stop."
  log ""
  (
    cd "$ROOT_DIR"
    pnpm --filter @logistic-pdf/web dev --host 127.0.0.1 --port "$WEB_PORT"
  )
else
  start_web
  print_dev_status
  log "Web is running in the background."
fi
