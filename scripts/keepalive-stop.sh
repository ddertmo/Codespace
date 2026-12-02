#!/usr/bin/env bash
# Stop the keep-awake SSH session without forgetting the user's preference.
# The next Codespace boot will start it again.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT/.data/keepalive.pid"

if [[ ! -f "$PID_FILE" ]]; then
  echo "Keep awake is not running."
  exit 0
fi

PID="$(cat "$PID_FILE" 2>/dev/null || true)"
if [[ -z "${PID:-}" ]] || ! kill -0 "$PID" 2>/dev/null; then
  rm -f "$PID_FILE"
  echo "Keep awake is not running."
  exit 0
fi

if ! grep -aq 'keepalive-bg.sh' "/proc/$PID/cmdline" 2>/dev/null; then
  rm -f "$PID_FILE"
  echo "Keep awake is not running."
  exit 0
fi

echo "Stopping keep awake (pid $PID)..."
# The process is started with setsid, so its pid is also its process-group id.
# Kill the group so the ssh child goes too.
if [[ "$(ps -o sid= -p "$PID" 2>/dev/null | tr -d ' ')" == "$PID" ]]; then
  kill -TERM -- "-$PID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null || true
else
  kill -TERM "$PID" 2>/dev/null || true
fi

for _ in $(seq 1 20); do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "Keep awake stopped."
    exit 0
  fi
  sleep 0.5
done

kill -KILL -- "-$PID" 2>/dev/null || kill -KILL "$PID" 2>/dev/null || true
rm -f "$PID_FILE"
echo "Keep awake stopped."
