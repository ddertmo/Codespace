#!/usr/bin/env bash
# Shared Codespaces environment loader. Source this file; do not execute it.
#
# GitHub Codespaces writes base64-encoded KEY=VALUE secrets to the file below.
# SSH shells load it through /etc/profile.d/codespaces.sh, but the container
# boot hook and non-SSH shells do not, so they use this loader instead.
# Values are exported and never printed.

CODESPACE_SECRETS_FILE="${CODESPACE_SECRETS_FILE:-/workspaces/.codespaces/shared/.env-secrets}"
CODESPACE_SECRETS_LOADED=0

discord_env_ready() {
  local name
  for name in DISCORD_BOT_TOKEN DISCORD_CLIENT_ID DISCORD_GUILD_ID DISCORD_OWNER_ID; do
    [[ -n "${!name:-}" ]] || return 1
  done
  return 0
}

load_codespace_secrets() {
  [[ -r "$CODESPACE_SECRETS_FILE" ]] || return 1

  local line key value decoded
  local loaded=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    key="${line%%=*}"
    value="${line#*=}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    decoded="$(printf '%s' "$value" | base64 -d 2>/dev/null)" || continue
    [[ -n "$decoded" ]] || continue
    export "$key=$decoded"
    loaded=$((loaded + 1))
  done <"$CODESPACE_SECRETS_FILE"

  CODESPACE_SECRETS_LOADED="$loaded"
  (( loaded > 0 ))
}
