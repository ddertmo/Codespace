#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT/bot.pid"
WATCHDOG_PID_FILE="$ROOT/.data/watchdog.pid"

# Stop keep awake too, so an intentional stop really lets the Codespace idle.
bash "$ROOT/scripts/keepalive-stop.sh" >/dev/null 2>&1 || true

# Stop the watchdog first, otherwise it would restart the bot within a minute.
if [[ -f "$WATCHDOG_PID_FILE" ]]; then
  WATCHDOG_PID="$(cat "$WATCHDOG_PID_FILE" 2>/dev/null || true)"
  if [[ -n "${WATCHDOG_PID:-}" ]] && kill -0 "$WATCHDOG_PID" 2>/dev/null; then
    if grep -aq 'src/watchdog.js' "/proc/$WATCHDOG_PID/cmdline" 2>/dev/null; then
      echo "Stopping watchdog (pid $WATCHDOG_PID)..."
      kill "$WATCHDOG_PID" 2>/dev/null || true
    fi
  fi
  rm -f "$WATCHDOG_PID_FILE"
fi

if [[ ! -f "$PID_FILE" ]]; then
  echo "Bot is not running (no pid file)."
  exit 0
fi

PID="$(cat "$PID_FILE" || true)"
if [[ -z "${PID:-}" ]] || ! kill -0 "$PID" 2>/dev/null; then
  echo "Bot is not running. Removing stale pid file."
  rm -f "$PID_FILE"
  exit 0
fi

echo "Stopping bot (pid $PID)..."
kill "$PID" 2>/dev/null || true

for _ in $(seq 1 20); do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "Bot stopped."
    exit 0
  fi
  sleep 0.5
done

echo "Bot did not stop in time; sending SIGKILL."
kill -9 "$PID" 2>/dev/null || true
rm -f "$PID_FILE"
echo "Bot killed."
