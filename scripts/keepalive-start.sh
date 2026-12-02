#!/usr/bin/env bash
# Start the keep-awake SSH session in the background and remember that the user
# wants it. Safe to run more than once.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="$ROOT/.data"
PID_FILE="$DATA_DIR/keepalive.pid"
MARKER="$DATA_DIR/keepalive.enabled"
LOG="$ROOT/logs/keepalive.log"

export HOME="${HOME:-/home/codespace}"
export PATH="/usr/bin:/home/codespace/.opencode/bin:/home/codespace/nvm/current/bin:$PATH"
export GH_PROMPT_DISABLED=1

# shellcheck source=load-codespace-env.sh
source "$ROOT/scripts/load-codespace-env.sh"
load_codespace_secrets >/dev/null 2>&1 || true
export GH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

mkdir -p "$DATA_DIR" "$ROOT/logs"

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null \
    && grep -aq 'keepalive-bg.sh' "/proc/$PID/cmdline" 2>/dev/null; then
    touch "$MARKER"
    echo "Keep awake is already running (pid $PID)."
    exit 0
  fi
  rm -f "$PID_FILE"
fi

setsid nohup bash "$ROOT/scripts/keepalive-bg.sh" >>"$LOG" 2>&1 </dev/null &
disown 2>/dev/null || true

# Wait for the background process to write its pid file.
for _ in $(seq 1 20); do
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then
    touch "$MARKER"
    echo "Keep awake started (pid $PID). GitHub is contacted every 4 minutes."
    exit 0
  fi
  sleep 0.5
done

echo "Keep awake did not start. Check $LOG" >&2
exit 1
