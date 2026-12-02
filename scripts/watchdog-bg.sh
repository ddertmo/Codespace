#!/usr/bin/env bash
# Start the independent watchdog in the background. It survives bot restarts and
# notices when the bot process disappears.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$ROOT/logs"
DATA_DIR="$ROOT/.data"

export HOME="/home/codespace"
export PATH="/home/codespace/.opencode/bin:/home/codespace/nvm/current/bin:$PATH"

mkdir -p "$LOG_DIR" "$DATA_DIR"

# Hold the lock for the lifetime of the Node process so two watchdogs cannot
# run at the same time.
exec 9>"$DATA_DIR/watchdog.lock"
if ! flock -n 9; then
  echo "Watchdog is already running."
  exit 0
fi

exec node "$ROOT/src/watchdog.js" >>"$LOG_DIR/watchdog.log" 2>&1
