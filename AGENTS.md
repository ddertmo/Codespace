# Project preferences — moderate-bot

This file records how the user wants work done in this project. It is not secret.

## Communication

- The user is not a technical person. Explain in plain English.
- Always state concrete numbers and units (for example, "20 minutes", "every 2 minutes") instead of only environment-variable names.
- Use short steps and avoid unexplained jargon.
- Ask before destructive or irreversible actions.

## Safety

- Never print, echo, log, or repeat secrets: `DISCORD_BOT_TOKEN`, the OpenCode password, `DISCORD_WEBHOOK_URL`, `HEARTBEAT_URL`, `.env` contents, or `~/.config/opencode/service.json` contents.
- Do not expose the local OpenCode API publicly.
- Use the existing local OpenCode installation; do not install another or overwrite its config.

## Access model

- The primary owner is `DISCORD_OWNER_ID`.
- Additional users are added with `DISCORD_ALLOWED_USER_IDS` (comma-separated Discord user IDs). Do not replace `DISCORD_OWNER_ID` to share access.
- Authorized users currently have the same commands as the owner, including `/restart`.
- The bot responds only in `DISCORD_GUILD_ID`; multi-guild support is not enabled.

## Workflow

- Make small, targeted edits that match the existing style.
- After code changes: `npm run check && npm test`.
- Restart the bot only when runtime behavior changes: `npm run stop && npm run start:bg`.
- Run `npm run deploy` only when slash-command definitions or descriptions change.
- Keep the bot running independently of any OpenCode coding session.

## Notifications

- Every offline/disconnect alert includes a **▶ Start / Open Codespace** link button. Link buttons do not call the bot, so they work even when the bot is down.
- The live dashboard is a bot-owned message, so it also has interactive buttons: **Refresh**, **Restart OpenCode**, **Restart bot**, and **Keep awake**. It keeps the link button as an offline fallback.
- The dashboard shows OpenCode local status, OpenCode remote tunnel status, and whether Keep awake is on.
- An independent watchdog (`src/watchdog.js`) checks the bot every 60 seconds, logs OpenCode online/offline and remote-tunnel changes, restarts the bot if the process disappeared, and posts an offline alert with the button (at most once every 10 minutes).
- `npm run stop` stops the watchdog and Keep awake first, so an intentional stop does not trigger the watchdog.

## Keep awake

- **Keep awake** opens a persistent `gh codespace ssh` session back into this Codespace and prints a line every 4 minutes. GitHub treats that as activity and resets the idle timeout.
- The preference is stored in `.data/keepalive.enabled`. The boot script and the watchdog restore the session automatically.
- `npm run keepalive:start` turns it on and saves the preference; `npm run keepalive:stop` stops it but keeps the preference; `npm run keepalive:disable` stops it and removes the preference.
- The **Stop Codespace** button disables Keep awake before stopping the VM.
- Codespaces still stop after 12 hours of total runtime. There is no API or keepalive that bypasses that limit.
- GitHub's public API cannot change the idle timeout of an existing Codespace. Do not claim that it can.

## Timers currently in effect

- Live dashboard: edited every 2 minutes (`DASHBOARD_INTERVAL_MINUTES=2` in `.env`; default is 5).
- Keep awake: SSH keepalive line every 4 minutes; reconnect after 10 seconds if it drops.
- Idle alert: after 20 minutes with no bot activity; checked once per minute; one alert until activity resumes.
- `/code` task maximum runtime: 20 minutes. This is separate from the idle alert.
- `/code` progress refresh: every 15 seconds.
- `/code` poll: every 4 seconds.
- `/code` concurrency: 2 tasks.
- `/terminal` timeout: 30 seconds; confirmation window: 60 seconds.
- Optional heartbeat: every 5 minutes if `HEARTBEAT_URL` is set (currently off).
- Watchdog check: every 60 seconds; offline alert at most once every 10 minutes.

## Auto-start

- A hook in `/usr/local/share/ssh-init.sh` runs at container start and calls `~/moderate-bot/scripts/container-boot.sh`, which runs `scripts/codespace-boot.sh` as the `codespace` user. No terminal is needed.
- The container hook has no SSH connection, so `codespace-boot.sh` loads the Codespaces secrets from `/workspaces/.codespaces/shared/.env-secrets` itself and waits up to 3 minutes for the Discord credentials. `scripts/load-codespace-env.sh` is shared with `start-bg.sh`.
- `.bashrc` calls the same script when an interactive shell opens, as a fallback.
- On a new container, the script checks the local OpenCode API and starts/restarts OpenCode only if it is not answering, then starts the bot if it is not running, then starts the watchdog, then restores Keep awake if it was enabled.
- The boot lock is released before starting the bot/watchdog so long-lived processes do not inherit and hold it.
- Logs: `logs/boot.log`, `logs/container-boot.log`, `logs/watchdog.log`, and `logs/keepalive.log`.
- The hook survives a normal stop/start. A rebuild resets it, along with `~/moderate-bot` and `~/.opencode`.
- Keep awake keeps the Codespace active, but Codespaces still stop after 12 hours of total runtime. Background processes alone do not reset the idle timer; the `gh codespace ssh` session does. For 24/7 use, move the bot to an always-on host.

## Operate

```bash
npm run start:bg
npm run boot
npm run watchdog:bg
npm run keepalive:start
npm run keepalive:stop
npm run keepalive:disable
npm run stop
npm run status
npm run check
npm test
npm run deploy
```

Logs: `logs/bot.log`, `logs/watchdog.log`, and `logs/keepalive.log`. Dashboard state: `.data/webhook-dashboard.json`. Keep awake preference: `.data/keepalive.enabled`.

See the global `moderate-bot` skill for the full operational notes.
