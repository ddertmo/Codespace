#!/usr/bin/env bash
# Runs automatically when the Codespace container starts (via
# /usr/local/share/ssh-init.sh) and as a fallback when an interactive shell
# opens (via ~/.bashrc). It starts the local OpenCode server once per container
# and starts the Discord bot if it is not already running.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$ROOT/logs"
DATA_DIR="$ROOT/.data"
BOOT_LOG="$LOG_DIR/boot.log"

# The container-start hook runs through `su`, which does not load .bashrc, and
# a manual root run would otherwise look in /root. This project is tied to the
# codespace user, so set HOME and PATH explicitly.
export HOME="/home/codespace"
export PATH="/home/codespace/.opencode/bin:/home/codespace/nvm/current/bin:$PATH"

mkdir -p "$LOG_DIR" "$DATA_DIR"

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$BOOT_LOG"
}

# If several triggers fire at once, only one of them does the work.
exec 9>"$DATA_DIR/boot.lock"
if ! flock -n 9; then
  exit 0
fi

# The container-start hook does not have an SSH connection, so the normal
# /etc/profile.d/codespaces.sh path does not load the user's secrets. Read the
# same file it uses and export the values without ever printing them.
# shellcheck source=load-codespace-env.sh
source "$ROOT/scripts/load-codespace-env.sh"
secrets_logged=0

wait_for_codespace_secrets() {
  # Outside Codespaces there is no secret file; `.env` is loaded by Node instead.
  if [[ ! -r "$CODESPACE_SECRETS_FILE" ]]; then
    return 0
  fi

  if discord_env_ready; then
    load_codespace_secrets || true
    if (( CODESPACE_SECRETS_LOADED > 0 && secrets_logged == 0 )); then
      log "Loaded Codespaces environment ($CODESPACE_SECRETS_LOADED keys)"
      secrets_logged=1
    fi
    return 0
  fi

  log "Waiting for Codespaces secrets"
  local waited=0
  while (( waited < 180 )); do
    load_codespace_secrets || true
    if discord_env_ready; then
      if (( CODESPACE_SECRETS_LOADED > 0 && secrets_logged == 0 )); then
        log "Loaded Codespaces environment ($CODESPACE_SECRETS_LOADED keys)"
        secrets_logged=1
      fi
      log "Codespaces secrets ready"
      return 0
    fi
    sleep 3
    waited=$((waited + 3))
  done

  log "Codespaces secrets still incomplete after 3 minutes; starting anyway"
  return 1
}

wait_for_codespace_secrets || true

start_watchdog() {
  if [[ ! -x "$ROOT/scripts/watchdog-bg.sh" ]]; then
    return 0
  fi

  local existing=""
  if [[ -f "$DATA_DIR/watchdog.pid" ]]; then
    existing="$(cat "$DATA_DIR/watchdog.pid" 2>/dev/null || true)"
  fi
  if [[ -n "$existing" ]] && kill -0 "$existing" 2>/dev/null \
    && grep -aq 'src/watchdog.js' "/proc/$existing/cmdline" 2>/dev/null; then
    log "Watchdog already running (pid $existing)"
    return 0
  fi

  nohup bash "$ROOT/scripts/watchdog-bg.sh" >/dev/null 2>&1 &
  log "Watchdog started"
}

# Keep awake is a saved preference. If the user turned it on, restore it after
# every boot, including after GitHub stops the Codespace at its 12-hour limit.
start_keepalive() {
  if [[ ! -f "$DATA_DIR/keepalive.enabled" ]]; then
    return 0
  fi

  if bash "$ROOT/scripts/keepalive-start.sh" >>"$BOOT_LOG" 2>&1; then
    log "Keep awake is on"
  else
    log "Keep awake could not start; see $LOG_DIR/keepalive.log"
  fi
}

# Do not let the bot or watchdog inherit the boot lock. Otherwise the bot holds
# it for its whole lifetime and every later boot attempt exits immediately.
release_boot_lock() {
  exec 9>&- 2>/dev/null || true
}

opencode_bin="$(command -v opencode 2>/dev/null || true)"
if [[ -z "$opencode_bin" && -x /home/codespace/.opencode/bin/opencode ]]; then
  opencode_bin=/home/codespace/.opencode/bin/opencode
fi

opencode_healthy() {
  [[ -n "$opencode_bin" ]] && timeout 15 "$opencode_bin" api get /api/info >/dev/null 2>&1
}

# PID 1's start time changes when the Codespace container starts. This lets us
# do the OpenCode work once per Codespace boot, not on every new terminal.
container_start="$(awk '{print $22}' /proc/1/stat 2>/dev/null || echo unknown)"
marker_file="$DATA_DIR/container-start"
last_start="$(cat "$marker_file" 2>/dev/null || true)"

new_container=0
if [[ "$container_start" != "$last_start" ]]; then
  new_container=1
  if [[ "${BOOT_SKIP_OPENCODE_RESTART:-0}" == "1" ]]; then
    log "New container detected; OpenCode check skipped by request"
  elif [[ -z "$opencode_bin" ]]; then
    log "opencode command not found; skipping service check"
  elif opencode_healthy; then
    log "OpenCode service already healthy; restart not needed"
  elif opencode_healthy; then
    # Do not restart for a single slow response; that would interrupt work.
    log "OpenCode service healthy on second check; restart not needed"
  else
    log "OpenCode service is not answering; starting it"

    # `start` is the gentle option. If it does not come up, try `restart`.
    timeout 60 "$opencode_bin" service start >/dev/null 2>&1 || true
    for _ in $(seq 1 10); do
      if opencode_healthy; then break; fi
      sleep 2
    done

    if ! opencode_healthy; then
      log "OpenCode still not answering; restarting it"
      timeout 60 "$opencode_bin" service restart >/dev/null 2>&1 || true
      for _ in $(seq 1 10); do
        if opencode_healthy; then break; fi
        sleep 2
      done
    fi

    if opencode_healthy; then
      log "OpenCode service is up"
    else
      log "OpenCode service could not be started; will retry next boot"
    fi
  fi
  printf '%s\n' "$container_start" >"$marker_file"
else
  log "Same container; OpenCode check not needed"
fi

# On a new container every old process is gone. Remove any leftover pid file so
# a reused process ID cannot make us think the bot is already running.
if [[ "$new_container" == "1" ]]; then
  if [[ -f "$ROOT/bot.pid" ]]; then
    rm -f "$ROOT/bot.pid"
    log "New container: removed old bot pid file"
  fi
  rm -f "$DATA_DIR/keepalive.pid"
fi

if [[ -f "$ROOT/bot.pid" ]]; then
  pid="$(cat "$ROOT/bot.pid" 2>/dev/null || true)"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    log "Bot already running (pid $pid)"
    release_boot_lock
    start_keepalive
    start_watchdog
    exit 0
  fi
  rm -f "$ROOT/bot.pid"
  log "Removed stale bot pid file"
fi

release_boot_lock
log "Starting bot"

# The container network may take a moment to come up. Wait briefly so the
# Discord login does not fail on a fresh start.
for _ in $(seq 1 5); do
  if timeout 3 bash -c 'exec 3<>/dev/tcp/discord.com/443' 2>/dev/null; then
    break
  fi
  sleep 2
done

started=0
for attempt in 1 2 3; do
  if bash "$ROOT/scripts/start-bg.sh" >>"$BOOT_LOG" 2>&1; then
    started=1
    break
  fi
  log "Bot start attempt $attempt failed; retrying in 5s"
  sleep 5
done

if [[ "$started" == "1" ]]; then
  log "Bot start command completed"
else
  log "Bot start command failed after 3 attempts; see $BOOT_LOG"
fi

start_keepalive
start_watchdog
