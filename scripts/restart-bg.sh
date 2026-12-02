#!/usr/bin/env bash
# Restart the bot and watchdog in the background. Used by the Discord
# "Restart bot" button so the interaction reply is delivered before the bot
# stops.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$ROOT/logs"
LOG="$LOG_DIR/restart.log"

mkdir -p "$LOG_DIR"

# Give Discord time to deliver the ephemeral "restarting" reply.
sleep 2

{
  printf '%s [restart] stopping bot and watchdog\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  bash "$ROOT/scripts/stop.sh" || true
  printf '%s [restart] starting bot\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  bash "$ROOT/scripts/start-bg.sh"
  bash "$ROOT/scripts/watchdog-start.sh"
  if [[ -f "$ROOT/.data/keepalive.enabled" ]]; then
    bash "$ROOT/scripts/keepalive-start.sh" || true
  fi
  printf '%s [restart] done\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} >>"$LOG" 2>&1
