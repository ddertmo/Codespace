# Freebuff sandbox setup

Use `everything`, `caveman`, `moderate-bot`. Terse. No secrets. Not GitHub Codespace. 

1. `curl -fsSL https://opencode.ai/v2/install | bash`. 
2. `opencode pair --remote --yes`. Print only pair link. 
3. Private Discord bot, not incoming webhook. `DISCORD_OWNER_ID=<id>`. `DISCORD_ALLOWED_USER_IDS=`. `DISCORD_BOT_TOKEN=<new>`. `DISCORD_CLIENT_ID=<app>`. `DISCORD_GUILD_ID=<server>`. No copying. 
4. `CODE_CWD=<sandbox repo>`. `TERMINAL_CWD=<sandbox repo>`. `OPENCODE_URL=http://127.0.0.1:49374`. `OPENCODE_SERVICE_FILE=$HOME/.config/opencode/service.json`. `OPENCODE_PASSWORD` only if needed. `OPENCODE_MODEL="opencode/deepseek-v4.1-flash-free#low"`. `OPENCODE_AGENT=build`. `CODE_AUTO_COMMIT_PUSH=`. 
5. `DISCORD_WEBHOOK_URL=`. `OPENCODE_SESSION_WEBHOOK_URL=<Discord webhook>`. `WATCHDOG_WEBHOOK_URL=`. 
6. `/panel`, `/ping`, `/status`, `/opencode status`. Not Codespace `/start`,`/stop`,Keep awake. 
7. No secrets in commits. `.env`, `.env.*`, `.git`, logs, `.data`, `node_modules`, service.json, keys. 
8. `/code` done/interrupted/error + summary to `OPENCODE_SESSION_WEBHOOK_URL`. 
