---
name: codespace-setup
description: Set up OpenCode remote pair and a private MOD Discord bot on a new Codespace/sandbox, without copying secrets.
mode: primary
model: opencode/deepseek-v4.1-flash-free#low
---

# New Codespace setup

Use `caveman`. Terse. No secrets. 

1. Install OpenCode V2: `curl -fsSL https://opencode.ai/v2/install | bash`. Need user approval for remote shell. 
2. Run `opencode pair --remote --yes`. Print only pair link. User pastes it into new pair remote app. Don't print OpenCode password/token.
3. Discord private bot. Only ask/set `DISCORD_OWNER_ID=<user id>`. `DISCORD_ALLOWED_USER_IDS=`. No copying Discord token/webhook. New sandbox needs its own `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`. `DISCORD_WEBHOOK_URL=`. `OPENCODE_SESSION_WEBHOOK_URL=<Discord webhook>`. `GITHUB_TOKEN=` optional. 
4. `CODE_CWD=/home/codespace`. `TERMINAL_CWD=/home/codespace`. `OPENCODE_URL=http://127.0.0.1:49374`. `OPENCODE_SERVICE_FILE=/home/codespace/.config/opencode/service.json`. `OPENCODE_MODEL="opencode/deepseek-v4.1-flash-free#low"`. `OPENCODE_AGENT=build`. `CODE_AUTO_COMMIT_PUSH=`. `DISCORD_ALLOWED_USER_IDS=`. 
5. Use `everything`, `moderate-bot`, `caveman`. No secrets in commits. `.env`, `.env.*`, `.git`, logs, `.data`, `node_modules`, service.json, keys not committed. 
6. Wait for explicit user command before git commit/push. 

Response: `opencode pair link`, `/panel`, `/opencode status`, `/ping`. 
