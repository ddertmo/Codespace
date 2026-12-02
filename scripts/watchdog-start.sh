#!/usr/bin/env bash
# Start the watchdog in the background (safe to run more than once).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT/.data/watchdog.pid"

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "Watchdog is already running (pid $PID)."
    exit 0
  fi
  rm -f "$PID_FILE"
fi

nohup bash "$ROOT/scripts/watchdog-bg.sh" >/dev/null 2>&1 &
sleep 1

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then
  echo "Watchdog started in the background (pid $PID)."
  echo "Logs: $ROOT/logs/watchdog.log"
else
  echo "Watchdog did not start. Check $ROOT/logs/watchdog.log" >&2
  exit 1
fi
