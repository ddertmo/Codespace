#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT/bot.pid"
LOG_FILE="$ROOT/logs/bot.log"

# A manual start from a non-SSH shell may not have the Codespaces secrets.
# shellcheck source=load-codespace-env.sh
source "$ROOT/scripts/load-codespace-env.sh"
load_codespace_secrets || true

mkdir -p "$ROOT/logs"

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" || true)"
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "Bot is already running (pid $PID)."
    exit 0
  fi
  rm -f "$PID_FILE"
fi

cd "$ROOT"
nohup node src/index.js >>"$LOG_FILE" 2>&1 &
PID=$!
echo "$PID" >"$PID_FILE"

sleep 2
if kill -0 "$PID" 2>/dev/null; then
  echo "Bot started in the background (pid $PID)."
  echo "Logs: $LOG_FILE"
  echo "Check connection: npm run status"
else
  echo "Bot exited during startup. Last log lines:" >&2
  tail -n 20 "$LOG_FILE" >&2 || true
  rm -f "$PID_FILE"
  exit 1
fi
