#!/usr/bin/env bash
# Maintain a persistent SSH session into this Codespace. GitHub treats activity
# on that session as use, so it resets the idle timeout. A short line is printed
# every 4 minutes to keep the connection active.
#
# This is a best-effort keep-awake: Codespaces still have a 12-hour maximum
# lifetime, and GitHub can change its idle rules at any time.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$ROOT/logs"
DATA_DIR="$ROOT/.data"
LOG="$LOG_DIR/keepalive.log"
PID_FILE="$DATA_DIR/keepalive.pid"

export HOME="${HOME:-/home/codespace}"
export PATH="/usr/bin:/home/codespace/.opencode/bin:/home/codespace/nvm/current/bin:$PATH"
export GH_PROMPT_DISABLED=1

mkdir -p "$LOG_DIR" "$DATA_DIR"

# The container-start hook has no SSH connection, so load the Codespaces
# secrets ourselves. Never print their values.
# shellcheck source=load-codespace-env.sh
source "$ROOT/scripts/load-codespace-env.sh"
load_codespace_secrets >/dev/null 2>&1 || true

export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

log() {
  printf '%s [keepalive] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"
}

if [[ -z "${GH_TOKEN:-}" ]]; then
  log "No GitHub token is available; cannot keep the Codespace awake"
  exit 1
fi

if [[ -z "${CODESPACE_NAME:-}" ]]; then
  log "CODESPACE_NAME is not set; cannot keep the Codespace awake"
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  log "The gh CLI is not installed; cannot keep the Codespace awake"
  exit 1
fi

# One keepalive process at a time.
exec 8>"$DATA_DIR/keepalive.lock"
if ! flock -n 8; then
  exit 0
fi

echo "$$" >"$PID_FILE"
log "Started (pid $$)"

child=""
cleanup() {
  if [[ -n "$child" ]] && kill -0 "$child" 2>/dev/null; then
    kill "$child" 2>/dev/null || true
  fi
  if [[ "$(cat "$PID_FILE" 2>/dev/null || true)" == "$$" ]]; then
    rm -f "$PID_FILE"
  fi
  log "Stopped"
}
trap cleanup INT TERM EXIT

while true; do
  log "Connecting to $CODESPACE_NAME"
  GH_TOKEN="$GH_TOKEN" gh codespace ssh -c "$CODESPACE_NAME" -- \
    'while true; do printf "keepalive %s\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; sleep 240; done' \
    >>"$LOG" 2>&1 &
  child=$!

  wait "$child" || true
  log "Connection ended; retrying in 10 seconds"
  child=""
  sleep 10
done
