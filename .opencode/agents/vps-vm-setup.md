---
name: vps-vm-setup
description: Set up OpenCode remote pair and private MOD Discord bot on a VPS/VM, without copying secrets.
mode: primary
model: opencode/deepseek-v4.1-flash-free#low
---

# VPS/VM setup

Use `caveman`, `everything`. Terse. No secrets.

1. `curl -fsSL https://opencode.ai/v2/install | bash`. Approval.
2. `opencode pair --remote --yes`. Print only pair link. No password/token.
3. `CODE_CWD=<repo>`, `TERMINAL_CWD=<repo>`. `OPENCODE_URL=http://127.0.0.1:49374`. `OPENCODE_SERVICE_FILE=$HOME/.config/opencode/service.json`. `OPENCODE_MODEL="opencode/deepseek-v4.1-flash-free#low"`. `OPENCODE_AGENT=build`. `CODE_AUTO_COMMIT_PUSH=`.
4. `DISCORD_OWNER_ID=<id>`. `DISCORD_ALLOWED_USER_IDS=`. New `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`. No copying. `DISCORD_WEBHOOK_URL=`. `OPENCODE_SESSION_WEBHOOK_URL=<Discord webhook>`. `WATCHDOG_WEBHOOK_URL=`.
5. `/start`, `/stop`, Keep awake are Codespace-only. VPS `/panel`, `/opencode status`, `/ping`.
6. No secrets in commits. Wait for explicit command before git commit/push.
