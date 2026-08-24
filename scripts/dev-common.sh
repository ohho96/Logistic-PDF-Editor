#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEV_DIR="$ROOT_DIR/.dev"
WEB_PORT="${WEB_PORT:-5173}"

log() {
  printf '%s\n' "$*"
}

err() {
  printf 'Error: %s\n' "$*" >&2
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    err "Missing required command: $1"
    exit 1
  fi
}

port_in_use() {
  lsof -ti ":$1" >/dev/null 2>&1
}

kill_port() {
  local port="$1"
  if port_in_use "$port"; then
    lsof -ti ":$port" | xargs kill 2>/dev/null || true
    sleep 0.5
  fi
}

ensure_dev_dir() {
  mkdir -p "$DEV_DIR"
}

ensure_node_deps() {
  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    log "Installing Node dependencies..."
    (cd "$ROOT_DIR" && pnpm install)
  fi
}

start_web() {
  ensure_dev_dir

  if [[ -f "$DEV_DIR/web.pid" ]] && kill -0 "$(cat "$DEV_DIR/web.pid")" 2>/dev/null; then
    log "Web dev server already running (pid $(cat "$DEV_DIR/web.pid"))"
    return 0
  fi

  if port_in_use "$WEB_PORT"; then
    err "Port $WEB_PORT is already in use. Run ./reset.sh first."
    exit 1
  fi

  require_cmd pnpm
  log "Starting web dev server (:$WEB_PORT)..."

  (
    cd "$ROOT_DIR"
    pnpm --filter @logistic-pdf/web dev --host 127.0.0.1 --port "$WEB_PORT"
  ) >>"$DEV_DIR/web.log" 2>&1 &

  echo $! >"$DEV_DIR/web.pid"

  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${WEB_PORT}" >/dev/null 2>&1; then
      log "Web app is ready at http://localhost:${WEB_PORT}"
      return 0
    fi
    if ! kill -0 "$(cat "$DEV_DIR/web.pid")" 2>/dev/null; then
      err "Web dev server exited during startup. See $DEV_DIR/web.log"
      tail -20 "$DEV_DIR/web.log" >&2 || true
      exit 1
    fi
    sleep 0.25
  done

  err "Web dev server did not become ready. See $DEV_DIR/web.log"
  exit 1
}

stop_web() {
  if [[ -f "$DEV_DIR/web.pid" ]]; then
    local pid
    pid="$(cat "$DEV_DIR/web.pid")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
    rm -f "$DEV_DIR/web.pid"
  fi
  kill_port "$WEB_PORT"
}

print_dev_status() {
  log ""
  log "Local web app"
  log "  Web:  http://localhost:${WEB_PORT}"
  log ""
  log "Logs: $DEV_DIR/web.log"
  log "Stop: ./reset.sh"
}
