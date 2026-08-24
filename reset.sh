#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/dev-common.sh
source "$ROOT_DIR/scripts/dev-common.sh"

usage() {
  cat <<EOF
Usage: ./reset.sh

Stop the local web app.

  -h, --help     Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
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

require_cmd lsof

log "Stopping local web app..."
stop_web
rm -rf "$DEV_DIR"

log "Reset complete."
log "Start again with: ./run.sh"
