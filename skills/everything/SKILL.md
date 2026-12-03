---
name: everything
description: Codespace VM + Discord + OpenCode setup, safe MOD preferences, caveman low-token mode.
---

# Everything

## Caveman

---
name: Caveman
description: Low-token output mode. Use for terse code answers and short task summaries.
---

# Caveman

Use minimal words. Save tokens.

- No fluff. No repeating the task. No long explanations unless asked.
- Keep summaries to 1-3 short lines.
- Show only changed/verified facts.
- Code first when code is requested; no wrapper text.
- No secrets.

## Moderate Bot Ops

---
name: Moderate Bot Ops
description: Maintain the moderate-bot Discord controller in ~/moderate-bot. Use when working on the bot, its commands, notifications, live dashboard, interactive buttons, Keep awake, timers, or its OpenCode integration; also use when the user asks to restart, check, share, or debug the bot. Contains the user's plain-English and secret-safe preferences.
---

# Moderate Bot Ops

## What this project is

`~/moderate-bot` is a private Discord bot that controls a GitHub Codespace and the local OpenCode installation. It runs as a normal background Node process, independent of any OpenCode coding session.

Commands:

- `/ping` — is the bot online?
- `/status` — CPU, memory, disk, uptime, OpenCode health
- `/terminal` — run a validated shell command in a fixed directory
- `/code` — send a coding task to the existing local OpenCode service in `CODE_CWD`. Current `CODE_CWD=/home/codespace`. Uses `OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free#low` if set; the bot checks the local model list for an active, not-rate-limited, tool-capable model and otherwise picks a small/free one. Asks OpenCode to use the `caveman` skill for terse, low-token output.
- `/restart` — restart the local OpenCode service and show its connection details
- `/opencode status` — show whether local OpenCode is live, its version/PID, and whether the remote tunnel is connected. No secrets.

Discord slash commands always start with `/`. Plain text in the channel is not a trigger. `/terminal command:<cmd>` runs a command in a fixed directory; do not type `bash` first. `/terminal` needs the `command:` option. Example: `/terminal command:"echo hi"`.

The bot also owns a **live dashboard message** and an idle warning with buttons. The buttons are: **🔄 Refresh**, **🔧 Restart OpenCode**, **🔁 Restart bot**, **☕ Keep awake**, and **⏹️ Stop Codespace** (idle warning). They work inside Discord without opening a browser.

The bot responds only in `DISCORD_GUILD_ID`. Multi-guild support is not enabled.

## The user's preferences

- The user is **not a tech person**. Explain in plain English. When a setting has a number (minutes, seconds), state the number and what it means, not just the variable name.
- Prefer short, concrete steps. Avoid unexplained jargon; if a technical term is needed, define it in one line.
- **Confirm before anything destructive or irreversible** (deleting files, force-stopping, rotating secrets, interrupting a running task).
- **Never print, echo, log, or repeat secrets.** This includes `DISCORD_BOT_TOKEN`, the OpenCode password, `DISCORD_WEBHOOK_URL`, `HEARTBEAT_URL`, and the contents of `.env` or `~/.config/opencode/service.json`.
- Keep the bot running independently of the coding session. Do not require an OpenCode session to stay open.
- Do **not** replace `DISCORD_OWNER_ID` to share access. Add extra users with `DISCORD_ALLOWED_USER_IDS` (comma-separated Discord user IDs).
- Authorized users currently have the **same commands as the owner**, including `/restart`. If the user asks to make `/restart` owner-only again, change it deliberately and say so.
- Use the **existing local OpenCode** installation. Do not install another OpenCode, overwrite its config, or expose its API publicly.
- Make small, targeted edits that preserve the existing style. This is not a git repository.
- After changing code: run `npm run check && npm test`. Restart the bot only if runtime behavior changed. Run `npm run deploy` only when slash-command definitions/descriptions changed.

## Current timer settings

These are the live defaults. `.env` may override some of them.

| What it controls | Current value | Setting |
| --- | --- | --- |
| Live dashboard refresh | **every 2 minutes** | `DASHBOARD_INTERVAL_MINUTES=2` in `.env` (default is 5) |
| Keep awake heartbeat | SSH line every **4 minutes**, reconnect after 10 seconds | hardcoded in `scripts/keepalive-bg.sh` |
| Idle alert | **after 20 minutes with no bot activity** | `IDLE_NOTIFY_MINUTES=20` |
| Idle check frequency | once per minute | hardcoded in `src/index.js` |
| `/code` task maximum runtime | **20 minutes** | `CODE_TASK_TIMEOUT_MS=1200000` |
| `/code` progress message refresh | every 15 seconds | `CODE_PROGRESS_INTERVAL_MS=15000` |
| `/code` poll interval | every 4 seconds | `CODE_POLL_INTERVAL_MS=4000` |
| `/code` concurrent task limit | 2 tasks | `CODE_MAX_CONCURRENT=2` |
| `/terminal` command timeout | 30 seconds | `TERMINAL_TIMEOUT_MS=30000` |
| `/terminal` confirmation window | 60 seconds | `TERMINAL_CONFIRM_TIMEOUT_MS=60000` |
| Heartbeat ping (optional, currently off) | every 5 minutes | `HEARTBEAT_INTERVAL_MINUTES=5` |
| Webhook disconnect/reconnect cooldown | 30 seconds | hardcoded |
| Webhook error cooldown | 60 seconds | hardcoded |
| Watchdog bot check | every 60 seconds | `WATCHDOG_INTERVAL_SECONDS=60` |
| Watchdog offline alert repeat | at most once every 10 minutes | `WATCHDOG_ALERT_COOLDOWN_MINUTES=10` |
| Watchdog startup grace | 20 seconds | `WATCHDOG_STARTUP_GRACE_SECONDS=20` |

### Idle alert vs. code timeout

These are **two different 20-minute timers**:

- **Idle alert** — no `/` command, button press, or active coding task for 20 minutes. The bot posts one warning to the webhook, then stays quiet until there is activity again. This is about **the bot being unused**, not a task running.
- **`/code` task timeout** — a single OpenCode coding task is allowed to run for at most 20 minutes. At 20 minutes the bot interrupts that OpenCode session and reports that it timed out. A running task counts as activity, so it does **not** trigger the idle alert.

`/code` progress updates every 15 seconds while the task is active. The bot checks OpenCode every 4 seconds for completion or permission requests.

## Notifications

`DISCORD_WEBHOOK_URL` is set in `~/moderate-bot/.env` (gitignored, file mode `600`). The bot posts to that Discord webhook:

- Bot online / graceful shutdown
- Discord gateway disconnected, reconnecting, restored, error
- Unhandled exception / login failure
- Idle warning after 20 minutes
- A **single live dashboard message** that is edited every 2 minutes with uptime, host, CPU, memory, disk, active tasks, working directory, **OpenCode local status**, **OpenCode remote tunnel status**, and whether **Keep awake** is on

The dashboard and idle warning are posted by the **bot**, not by the incoming webhook. Incoming webhooks cannot receive button clicks, so the bot takes over the dashboard message to make its buttons work. The old webhook-owned dashboard is deleted on the first adopt. The message ID is stored in `.data/webhook-dashboard.json` with `source: "bot"`.

Interactive dashboard buttons:

- **🔄 Refresh** — edit the dashboard immediately
- **🔧 Restart OpenCode** — restart the local OpenCode service; interrupts active `/code` tasks
- **🔁 Restart bot** — restart the bot via `scripts/restart-bg.sh` after the reply is delivered
- **☕ Keep awake** — start the persistent SSH keepalive
- **⏹️ Stop Codespace** — disable Keep awake, post a notice, then stop the VM

Every offline/disconnect alert and the dashboard also include a **▶ Start / Open Codespace** link button. Link buttons do not call the bot, so they keep working even while it is offline. Clicking one opens (and starts) the Codespace; the container-start hook then runs the normal boot steps. Because the dashboard message stays in the channel, the link is still there after the Codespace stops.

An **independent watchdog** (`src/watchdog.js`) checks the bot every 60 seconds. It logs OpenCode online/offline and remote-tunnel changes, restarts the bot if the process disappears, restores Keep awake if enabled, and posts an offline alert (with the link button). The alert repeats at most once every 10 minutes. `npm run stop` stops the watchdog and Keep awake first, so an intentional stop is not treated as an outage.

The dashboard message ID is stored in `.data/webhook-dashboard.json` (gitignored), so restarts edit the same message instead of posting a new one. If the message is deleted, the bot posts a fresh one.

Optional watchdog settings: `WATCHDOG_INTERVAL_SECONDS` (default 60), `WATCHDOG_ALERT_COOLDOWN_MINUTES` (default 10), `WATCHDOG_STARTUP_GRACE_SECONDS` (default 20), and `WATCHDOG_WEBHOOK_URL` to send alerts to a different channel than the bot.

**Hard-stop limitation:** if the whole Codespace is force-stopped, every local process dies, so no new local alert can be sent. The last dashboard message still has the **Start / Open Codespace** button. An optional heartbeat (`HEARTBEAT_URL`, e.g. healthchecks.io) is the only way to get an active alert on a hard stop. It is currently off.

## Keep awake

GitHub's public API **cannot** change the idle timeout of an existing Codespace. The older idea of PATCHing `idle_timeout_minutes` silently does nothing. The working approach is an SSH session:

- `scripts/keepalive-bg.sh` runs `gh codespace ssh` back into this Codespace and prints a line every 4 minutes. GitHub treats that session activity as use and resets the idle timer.
- It reconnects 10 seconds after a drop and is supervised by the watchdog.
- The preference lives in `.data/keepalive.enabled`, so the boot script restores it after every stop/start.
- `npm run keepalive:start` turns it on and saves the preference; `keepalive:stop` stops the process but keeps the preference; `keepalive:disable` stops it and removes the preference.
- The **Stop Codespace** button disables Keep awake before stopping the VM.
- **Codespaces still stop after 12 hours of total runtime.** No API or keepalive bypasses that. For 24/7 uptime, use an always-on host.

Requires `gh` and the Codespaces-provided `GITHUB_TOKEN` / `CODESPACE_NAME`. Never print the token.

## Operations cheat sheet

```bash
cd ~/moderate-bot
npm run start:bg    # start in background
npm run boot        # run the Codespace auto-start check manually
npm run watchdog:bg # start the independent watchdog
npm run keepalive:start   # turn Keep awake on (saved for next boot)
npm run keepalive:stop    # stop Keep awake, keep the preference
npm run keepalive:disable # stop Keep awake and forget the preference
npm run stop        # graceful stop (stops watchdog, Keep awake, and bot)
npm run status      # show bot, watchdog, and Keep awake status
npm run check       # syntax-check all JS
npm test            # unit tests (live integration skipped)
npm run deploy      # re-register slash commands (only when command metadata changes)
bash scripts/codespace-boot.sh   # manual auto-start check
```

### Auto-start on Codespace start

A hook in `/usr/local/share/ssh-init.sh` runs at container start and calls `~/moderate-bot/scripts/container-boot.sh`, which runs `scripts/codespace-boot.sh` as the `codespace` user. No terminal is needed. `~/.bashrc` calls the same script when an interactive shell opens, as a fallback. On a new Codespace container it:

1. Loads the Codespaces secrets from `/workspaces/.codespaces/shared/.env-secrets` itself (the container hook has no SSH connection, so `/etc/profile.d/codespaces.sh` does not load them) and waits up to 3 minutes for the Discord credentials. `scripts/load-codespace-env.sh` is shared with `start-bg.sh`.
2. Checks the local OpenCode API (`opencode api get /api/info`), twice.
3. Starts the OpenCode service if it is not answering, waits for it, and only then tries a restart. A healthy service is left alone so active tasks are not interrupted.
4. Starts the bot if `bot.pid` is not running.
5. Starts the independent watchdog.
6. Restores **Keep awake** if the preference is enabled.
7. Releases the boot lock before starting long-lived processes, so the bot does not inherit and hold it.

A lock file and a container-start marker prevent duplicate work when several triggers fire. The script logs to `~/moderate-bot/logs/boot.log`; the root hook logs to `~/moderate-bot/logs/container-boot.log`; the watchdog logs to `~/moderate-bot/logs/watchdog.log`; Keep awake logs to `~/moderate-bot/logs/keepalive.log`. The OpenCode remote route is fixed in `service.json`, so restarting the service restores the same remote address.

The hook survives a normal stop/start. A **rebuild** resets files outside `/workspaces`, including the hook, `~/moderate-bot`, and `~/.opencode`; do not rebuild without moving the bot into `/workspaces` and reinstalling OpenCode.

**Keep awake keeps the Codespace active, but Codespaces still stop after 12 hours of total runtime.** Background processes alone do not reset the idle timer; the `gh codespace ssh` session does. For 24/7 uptime, use an always-on host instead of Codespaces.

- Logs: `~/moderate-bot/logs/bot.log`, `~/moderate-bot/logs/watchdog.log`, `~/moderate-bot/logs/keepalive.log`, `~/moderate-bot/logs/boot.log`, and `~/moderate-bot/logs/container-boot.log`
- Dashboard state: `~/moderate-bot/.data/webhook-dashboard.json`
- Keep awake preference: `~/moderate-bot/.data/keepalive.enabled`; process id: `.data/keepalive.pid`
- Watchdog state: `~/moderate-bot/.data/watchdog.pid` and `.data/watchdog-state.json`
- Do not start a second bot instance; the scripts use `bot.pid`.
- Restarting OpenCode interrupts active `/code` tasks and the OpenCode session that may be hosting the agent. Do not run a real restart just to test it.

## Local OpenCode integration

- Local API: `http://127.0.0.1:49374` (loopback only; never use the public tunnel URL).
- Auth: HTTP Basic `opencode:<password>` from `~/.config/opencode/service.json`. Never print the password.
- Fallback model: `opencode/deepseek-v4.1-flash-free#low` when no `OPENCODE_MODEL` is configured; the current `.env` sets `OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free#low`. The bot checks `/api/model` for active, tool-capable, not-rate-limited models. OpenCode's model list does not expose remaining rate-limit numbers.
- `/code` working directory: `CODE_CWD`, currently `/home/codespace`.
- Prompt endpoint: `POST /api/session/{id}/prompt`; completion is detected from a `type: "idle"` message.
- Permissions: `GET /api/session/{id}/permission`, reply at `POST /api/session/{id}/permission/{requestID}/reply` with `{ "decision": "once" | "always" | "reject" }`.
- Do not install a second OpenCode or overwrite the user's config.

## Editing map

```text
src/index.js                 startup, routing, allowlist/guild checks, notifications, dashboard
src/watchdog.js              independent bot monitor, restart, offline alert with button
src/config.js                environment validation and all timers
src/commands/                ping, status, terminal, code, restart
src/terminal/                command validation and sandboxed runner
src/opencode/                local API client, task monitor, permission broker
src/lib/                     logging, redaction, formatting, webhook, dashboard, buttons, keepalive, system stats, codespace links/secrets/api
scripts/                     background start/stop/status helpers, boot, secret loading, watchdog, keepalive
test/                        unit tests + optional live OpenCode test
```

## Troubleshooting the alert button

- **The button opens the Codespaces list, not the specific Codespace:** `CODESPACE_NAME` was missing when the message was created. Run `npm run boot` so the boot script reloads the Codespaces secrets, then the next dashboard edit fixes the link.
- **The alert did not arrive after a hard stop:** every local process died, so it could not send a new alert. Click the button on the last dashboard message, or enable `HEARTBEAT_URL` for an active external alert.
- **The watchdog is not running:** `npm run watchdog:bg`, then check `logs/watchdog.log`.
- **You want to stop everything without the watchdog restarting it:** use `npm run stop`; it stops the watchdog and Keep awake first.
- **You want watchdog alerts in a different channel:** set `WATCHDOG_WEBHOOK_URL` to that channel's webhook. The bot keeps using `DISCORD_WEBHOOK_URL`.
- **Dashboard buttons do nothing or say "Not authorized":** the message must be bot-owned, the user must be in `DISCORD_ALLOWED_USER_IDS`, and the server must match `DISCORD_GUILD_ID`. If the bot had to fall back to the webhook, only link buttons work.
- **Keep awake does not start:** check `logs/keepalive.log`; `gh` and `GITHUB_TOKEN` must be available. `npm run status` shows whether it is running.
- **Keep awake was on but the Codespace stopped:** Codespaces have a 12-hour maximum runtime. Reopen it; the boot hook restores Keep awake.

## Known warnings

The `DISCORD_CLIENT_ID` secret is currently the guild ID, not the application ID that owns the token. The bot warns about this and uses the token's application ID instead. Correcting `DISCORD_CLIENT_ID` to the token application ID removes the warning; it is not required for the bot to work.

The Discord webhook URL was shared in chat earlier and should be treated as exposed. Rotate/regenerate it in Discord (channel → **Integrations → Webhooks**), update `DISCORD_WEBHOOK_URL` in `~/moderate-bot/.env` (or the Codespaces secret), and restart the bot. Do not print the new URL.

## OpenCode summary

OpenCode V2. Global config `~/.config/opencode/opencode.json`. Skills under `~/.config/opencode/skills/*/SKILL.md`. `opencode reload`. `opencode service status`. API `opencode api`. No secrets. See OpenCode docs. `caveman` instruction. `CODE_CWD=/home/codespace`.
## Project preferences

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

## Env template

# Copy to .env only if you are not using Codespaces secrets.
# Never commit the real .env file.
DISCORD_BOT_TOKEN=
DISCORD_CLIENT_ID=
DISCORD_GUILD_ID=
DISCORD_OWNER_ID=
# Optional additional users (comma-separated Discord user IDs)
DISCORD_ALLOWED_USER_IDS=

# Optional notifications
# DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
# IDLE_NOTIFY_MINUTES=20
# DASHBOARD_INTERVAL_MINUTES=5
# HEARTBEAT_URL=https://hc-ping.com/...
# HEARTBEAT_INTERVAL_MINUTES=5

# Optional watchdog (checks the bot and restarts it if it disappears)
# WATCHDOG_INTERVAL_SECONDS=60
# WATCHDOG_ALERT_COOLDOWN_MINUTES=10
# WATCHDOG_STARTUP_GRACE_SECONDS=20
# WATCHDOG_WEBHOOK_URL=https://discord.com/api/webhooks/...

# Keep awake uses the Codespaces-provided GITHUB_TOKEN and CODESPACE_NAME.
# No extra setting is needed inside a Codespace. Turn it on with the
# Discord "Keep awake" button or: npm run keepalive:start

# Optional overrides
# TERMINAL_CWD=/home/codespace/moderate-bot
# CODE_CWD=/home/codespace
# OPENCODE_MODEL="opencode/deepseek-v4.1-flash-free#low"  # small/free, low reasoning; checked against the local model list

# Optional auto-commit/push after successful /code tasks (only if CODE_WD is inside a git repo)
# CODE_AUTO_COMMIT_PUSH=true
# CODE_GIT_REMOTE=origin
# CODE_GIT_BRANCH=main
# CODE_GIT_COMMIT_MESSAGE=MOD /code task
# TERMINAL_TIMEOUT_MS=30000
# CODE_TASK_TIMEOUT_MS=1200000
# CODE_MAX_CONCURRENT=2
# OPENCODE_AGENT=build
# OPENCODE_URL=http://127.0.0.1:49374
# OPENCODE_SERVICE_FILE=/home/codespace/.config/opencode/service.json
# LOG_LEVEL=info

## Current runtime notes

- `/panel`, `/ping`, `/status`, `/terminal`, `/code`, `/restart`, `/opencode status`, `/start codespace`, `/stop`.
- `/panel` buttons; `/terminal` `/code` Discord modals; no plain-text slash replacement.
- `/code` `CODE_CWD=/home/codespace`, `OPENCODE_MODEL=opencode/deepseek-v4.1-flash-free#low`, `caveman`, model fallback, no secrets.
- OpenCode done/interrupted/error alerts `OPENCODE_SESSION_WEBHOOK_URL`; fallback `DISCORD_WEBHOOK_URL`; summary/error; Discord 1900 cap; `/code` no duplicate.
- VM alerts `DISCORD_WEBHOOK_URL`; watchdog `WATCHDOG_WEBHOOK_URL`.
- `CODE_AUTO_COMMIT_PUSH=` blank on other; `DISCORD_ALLOWED_USER_IDS=`; `DISCORD_OWNER_ID=<id>`; no secret copying.
- `.opencode/agents/codespace-setup.md`.

## New OpenCode alert preference

- `OPENCODE_SESSION_WEBHOOK_URL=<Discord webhook>`.
- done/interrupted/error + summary.
- no `/code` duplicate. no secrets.
