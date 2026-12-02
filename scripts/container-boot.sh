#!/usr/bin/env bash
# Run at container start by /usr/local/share/ssh-init.sh.
# Drops to the codespace user and runs the normal boot check so the OpenCode
# server and Discord bot come back without anyone opening a terminal.
set -euo pipefail

ROOT=/home/codespace/moderate-bot
LOG_DIR="$ROOT/logs"
LOG="$LOG_DIR/container-boot.log"

if [[ "$(id -u)" -eq 0 ]]; then
  install -d -o codespace -g codespace "$LOG_DIR"
  exec su -l codespace -c "cd '$ROOT' && exec './scripts/codespace-boot.sh' >>'$LOG' 2>&1"
fi

mkdir -p "$LOG_DIR"
cd "$ROOT"
exec ./scripts/codespace-boot.sh >>"$LOG" 2>&1
