#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT/bot.pid"
WATCHDOG_PID_FILE="$ROOT/.data/watchdog.pid"
LOG_FILE="$ROOT/logs/bot.log"

if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE" || true)"
  if [[ -n "${PID:-}" ]] && kill -0 "$PID" 2>/dev/null; then
    echo "Bot process: running (pid $PID)"
  else
    echo "Bot process: not running (stale pid file)"
  fi
else
  echo "Bot process: not running"
fi

if [[ -f "$WATCHDOG_PID_FILE" ]]; then
  WATCHDOG_PID="$(cat "$WATCHDOG_PID_FILE" || true)"
  if [[ -n "${WATCHDOG_PID:-}" ]] && kill -0 "$WATCHDOG_PID" 2>/dev/null; then
    echo "Watchdog process: running (pid $WATCHDOG_PID)"
  else
    echo "Watchdog process: not running (stale pid file)"
  fi
else
  echo "Watchdog process: not running"
fi

KEEPALIVE_PID_FILE="$ROOT/.data/keepalive.pid"
KEEPALIVE_MARKER="$ROOT/.data/keepalive.enabled"
if [[ -f "$KEEPALIVE_PID_FILE" ]]; then
  KEEPALIVE_PID="$(cat "$KEEPALIVE_PID_FILE" || true)"
  if [[ -n "${KEEPALIVE_PID:-}" ]] && kill -0 "$KEEPALIVE_PID" 2>/dev/null; then
    echo "Keep awake: running (pid $KEEPALIVE_PID)"
  else
    echo "Keep awake: not running (stale pid file)"
  fi
elif [[ -f "$KEEPALIVE_MARKER" ]]; then
  echo "Keep awake: enabled but not running"
else
  echo "Keep awake: off"
fi

if [[ -f "$LOG_FILE" ]]; then
  echo "Log file: $LOG_FILE"
  echo "--- last 15 log lines ---"
  tail -n 15 "$LOG_FILE"
else
  echo "No log file yet."
fi
