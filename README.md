# MOD — private Codespace control bot

A Discord bot that lets authorized users check a GitHub Codespace, run guarded terminal commands, and send coding tasks to the **existing** local OpenCode installation.

It is designed for a personal server: every command is restricted to an allowlist and every slash command is registered in one guild.

## What it does

| Command | Purpose |
| --- | --- |
| `/ping` | Check that the bot is online and show gateway latency and uptime. |
| `/status` | Show CPU, memory, disk, uptime, Codespace detection, and local OpenCode health. |
| `/terminal command:<cmd>` | Run a command in a fixed working directory. Dangerous commands are blocked; sensitive ones require a confirmation button. |
| `/code task:<request>` | Send a coding task to the local OpenCode service in `CODE_CWD` (currently `/home/codespace`) and report progress/results asynchronously. |
| `/restart` | Restart the local OpenCode service and show its URL, username, and password (authorized users only, ephemeral). |
| `/opencode status` | Show whether local OpenCode is live, its version/PID, and whether the remote tunnel is connected. No secrets. |

All replies are ephemeral except the task update message, which is sent to the task initiator's DM when possible.

## Using commands in Discord

Discord slash commands **always start with `/`**; there is no way to use a slash command without it. Type `/opencode status`, not `opencode status`. Discord’s autocomplete will fill in the command name and any required option.

- `/terminal command:<cmd>` runs a command in a fixed working directory. You type `/terminal`, then Discord asks for `command`; do **not** type `bash` first. Example: `/terminal command:"echo hi"`. Dangerous commands are blocked; sensitive ones need a confirmation button.
- `/opencode status` is separate from `/restart`. `/opencode status` checks; `/restart` restarts.
- Plain text in the channel is not currently a trigger. The bot only answers slash commands (and buttons). If you want `opencode status` without a `/`, that would require enabling Discord’s Message Content intent and adding a text listener; it is not enabled.
- The `/` before `terminal` is required by Discord; the `command:` inside `/terminal` is required by this bot.

## How it connects to OpenCode

The bot does **not** install or configure a second OpenCode instance. At runtime it:

1. Asks `opencode service status` for the local loopback URL (fallback: `http://127.0.0.1:49374`).
2. Reads the existing service password from `~/.config/opencode/service.json`.
3. Authenticates with HTTP Basic auth and uses the local V2 API to create a session, send the prompt, read messages, and forward permission requests.
4. Refuses any non-loopback URL. The bot never uses the public tunnel URL.

It does not modify `~/.config/opencode/opencode.json`, sessions, credentials, or the OpenCode database.

Relevant overrides (all optional):

- `DISCORD_ALLOWED_USER_IDS` — comma-separated Discord user IDs that may also use the bot. They get the same commands as the primary owner, including `/restart`. They must be members of `DISCORD_GUILD_ID`.
- `OPENCODE_URL` — must be a loopback HTTP URL.
- `OPENCODE_SERVICE_FILE` — defaults to `~/.config/opencode/service.json`.
- `OPENCODE_PASSWORD` — only needed if the service file is unavailable.
- `OPENCODE_AGENT` — defaults to `build`.
- `OPENCODE_MODEL` — e.g. `opencode/deepseek-v4.1-flash-free#low`. If set, the bot checks the local `/api/model` list and refuses a model that is missing, not active, cannot use tools, or is rate-limited. If unset, it picks a small, free, active, not-rate-limited chat model. **Note:** OpenCode's current model list does not expose a per-model remaining-rate-limit number; `active` + not rate-limited is the strongest check the API provides.
- `CODE_CWD` — working directory for `/code`; currently `/home/codespace`.
- The `/code` prompt asks OpenCode to use the **`caveman`** skill when available and keep output terse to save tokens.

## Security model

- **Allowlist:** `DISCORD_OWNER_ID` is the primary owner. Additional users can be granted the same access with `DISCORD_ALLOWED_USER_IDS` (comma-separated Discord user IDs). Every command and permission button is checked against this allowlist.
- **One guild:** commands are registered with `DISCORD_GUILD_ID` only. Commands from other guilds/DMs are rejected.
- **No Administrator permission:** the bot only needs the `applications.commands` scope and normal channel access.
- **No secret logging:** the logger and every Discord reply pass through a redaction layer. The bot token, service password, API keys, and token-shaped strings are scrubbed.
- **Terminal child process:** `DISCORD_*`, `OPENCODE_*`, and credential-like environment variables are removed before the command runs. The bot token is never passed to a child process.
- **Terminal validation:** hard blocks include recursive deletion of root/home/system/wildcard paths, `--no-preserve-root`, disk formatting, raw writes to block devices, shutdown/reboot, `sudo`/`su`, fork bombs, remote scripts piped to a shell, reading `.env`/credential files, dumping the environment, and printing stored credentials.
- **Confirmation:** destructive or state-changing commands (`rm`, `mv`, package installs, `git reset --hard`, permissions changes, process kills, output redirection, etc.) need an explicit confirmation button press from the command author and expire after 60 seconds.
- **Limits:** 30-second default command timeout, 250 KB output cap, 1,500-character command cap, and a fixed working directory.
- **OpenCode permissions:** if OpenCode asks for permission, the request is sent to the task initiator with **Allow once / Always allow / Deny** buttons. Any authorized user can answer. Requests expire after 5 minutes and default to deny.
- **`/restart` credentials:** this command is available to every authorized user and its reply is ephemeral, but it does show the local OpenCode username/password. Treat that message as sensitive: do not screenshot or forward it, and dismiss it when done.
- **Loopback only:** the OpenCode HTTP API is never exposed by this bot. Do not make port `49374` public.

## Setup

### 1. Prerequisites

Already provided in this Codespace:

- Node.js 20+ (this project was tested with Node 24)
- `discord.js` and `dotenv`
- OpenCode running as the local background service
- Codespaces secrets: `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, `DISCORD_OWNER_ID`

### 2. Install / verify

```bash
cd ~/moderate-bot
npm install
npm run check
npm test
```

### 3. Register slash commands

The bot also registers commands automatically when it connects, but you can deploy manually:

```bash
npm run deploy
```

Only guild commands are registered. No global commands are created.

> Note: if `DISCORD_CLIENT_ID` does not match the application that owns the bot token, the deploy step reads the correct application ID from Discord using the token and continues. Fix the secret when convenient.

### 4. Start the bot

Foreground:

```bash
npm start
```

Background (independent of the OpenCode coding session):

```bash
npm run start:bg
npm run boot
npm run watchdog:bg
npm run status
```

The background process is started with `nohup`; its PID is written to `bot.pid` and its log to `logs/bot.log`. The watchdog writes its PID to `.data/watchdog.pid` and its log to `logs/watchdog.log`.

Stop it with:

```bash
npm run stop
```

### 5. Optional local `.env`

Codespaces secrets are used automatically. If you run outside Codespaces, copy `.env.example` to `.env` and fill it in. `.env` is gitignored.

## Auto-start when the Codespace starts

The local OpenCode server, the bot, and its watchdog now start **without opening a terminal**.

A hook in `/usr/local/share/ssh-init.sh` runs at container start (it is the same script the Codespace uses to start SSH). It calls `~/moderate-bot/scripts/container-boot.sh`, which drops to the `codespace` user and runs `~/moderate-bot/scripts/codespace-boot.sh`. The script:

- Loads the Codespaces secrets itself (the container hook has no SSH connection, so the normal shell hook does not load them) and waits up to 3 minutes for the Discord credentials.
- Detects whether this is a new Codespace container (using the container's start time).
- On a new container, checks the local OpenCode API at `http://127.0.0.1:49374`.
  - If it answers, it leaves the service alone so active work is not interrupted.
  - If it does not answer, it starts the service, waits for it to come up, and only then tries a restart if needed.
- Starts the bot if `bot.pid` is not already running.
- Starts the independent watchdog, which keeps checking the bot every 60 seconds.
- Restores **Keep awake** if it was enabled before the stop.
- Writes a small log to `logs/boot.log`; the hook's output goes to `logs/container-boot.log`.

`~/.bashrc` still calls the same script when an interactive shell opens, as a fallback. A lock file and the container marker prevent duplicate starts and restarts. The lock is released before the bot starts, so the bot does not hold it open.

The OpenCode remote uses a fixed route stored in `service.json`, so restarting the service brings back the same remote address.

### If you ever rebuild the container

The hook lives in the container's filesystem, so it survives a normal Codespaces stop/start. A **rebuild** resets files outside `/workspaces`, including this hook, `~/moderate-bot`, and `~/.opencode`. Do not rebuild without moving the bot into `/workspaces` and reinstalling OpenCode. For a fully rebuild-proof setup, add a `.devcontainer/devcontainer.json` with a `postStartCommand`; that is a separate change.

### Important: Codespaces still stops when idle

GitHub Codespaces stops a codespace after its idle timeout (default 30 minutes). GitHub's public API cannot change the timeout of an existing codespace, so the bot uses a different approach for **Keep awake**:

- It opens an SSH session back into this Codespace through `gh codespace ssh` and prints a short line every 4 minutes.
- GitHub treats activity on that session as use, so the idle timer is reset.
- The session is restarted automatically if it drops.
- The preference is saved in `.data/keepalive.enabled`, so it comes back after every boot.

There is still a hard limit: **Codespaces stop after 12 hours of total runtime**, no matter how active they are. When that happens, click **▶ Start / Open Codespace** (or open it normally) and the boot hook starts OpenCode, the bot, the watchdog, and Keep awake again.

For a true 24/7 bot, use an always-on host (a small VPS, Raspberry Pi, Railway, Fly.io, etc.). Codespaces is designed for interactive development, not permanent hosting.

Turn Keep awake on or off with:

```bash
npm run keepalive:start    # turn it on now and save the preference
npm run keepalive:stop     # stop it, but start it again next boot
npm run keepalive:disable  # stop it and forget the preference
```

The Discord **Keep awake** and **Stop Codespace** buttons do the same thing without a terminal. **Stop Codespace** disables Keep awake before stopping the VM.

## Terminal working directory

By default commands run in the project root (`~/moderate-bot`). Set `TERMINAL_CWD` to change it:

```bash
TERMINAL_CWD=/home/codespace/moderate-bot npm start
```

Other useful settings:

```bash
TERMINAL_TIMEOUT_MS=30000
TERMINAL_MAX_OUTPUT_BYTES=250000
CODE_TASK_TIMEOUT_MS=1200000
CODE_MAX_CONCURRENT=2
CODE_PROGRESS_INTERVAL_MS=15000
LOG_LEVEL=info
```

## Sharing with an alt account or another user

The bot supports multiple authorized users with the same command access. **Do not replace `DISCORD_OWNER_ID`** unless you intend to transfer primary ownership.

1. Get the other account's Discord **user ID**:
   - Desktop: enable **Settings → Advanced → Developer Mode**, then right-click the profile → **Copy User ID**.
   - Mobile: enable Developer Mode, then long-press the profile → **Copy User ID**.
2. Add a Codespaces secret named `DISCORD_ALLOWED_USER_IDS` with that user ID. For multiple users, separate IDs with commas: `111111111111111111,222222222222222222`.
3. Restart the Codespace or the bot so the new environment variable is loaded.
4. Make sure the other account is a member of the same server as `DISCORD_GUILD_ID`.
5. No channel ID is needed. Once authorized, they can use the commands in any channel where the bot can read and send messages.

Shared users can use every command, including `/restart`, so they can see the OpenCode credentials. Their `/code` progress and permission prompts go to their own DM (or the channel if DMs are closed).

> The bot currently responds in **one** guild only. If your alt account is in a different server, invite the bot there too and we would need to add multi-guild support first.

## Notifications (webhook + heartbeat)

Set `DISCORD_WEBHOOK_URL` to a Discord channel webhook and the bot will post lifecycle events there:

- Bot online
- Graceful shutdown (`SIGINT` / `SIGTERM`)
- Discord gateway disconnected, reconnecting, restored, or gateway error
- Unhandled promise rejection / uncaught exception
- Discord login failure
- Idle warning after `IDLE_NOTIFY_MINUTES` without bot activity

Every offline/disconnect alert includes a **▶ Start / Open Codespace** link button. Link buttons do not call the bot, so they keep working even while the bot is offline. Clicking the button opens (and starts) the Codespace; the normal startup hook then runs automatically.

An **independent watchdog** (`src/watchdog.js`) also runs alongside the bot. It checks every 60 seconds, restarts the bot if the process disappears, and posts an offline alert with the same button. It is stopped by `npm run stop` and started again on Codespace boot.

It also keeps a **live dashboard** message in the webhook channel. The dashboard is posted by the bot, not by the webhook, so its buttons work. The same message is edited every `DASHBOARD_INTERVAL_MINUTES` (default 5) with:

- Uptime, using a Discord relative timestamp that ticks in real time
- Host, PID, CPU, memory, disk, active tasks, and working directory
- **OpenCode local**: whether the local API answers, and its version
- **OpenCode remote**: whether the remote tunnel is connected, and its route name
- **Keep awake**: on or off
- Interactive buttons: **🔄 Refresh**, **🔧 Restart OpenCode**, **🔁 Restart bot**, **☕ Keep awake**
- The **▶ Start / Open Codespace** link as an offline fallback

The buttons run inside Discord; no browser is needed. Only authorized users in the configured server can use them. The **Start / Open Codespace** link is a normal link button, so it still works after the Codespace has stopped.

The dashboard is one message, not a stream of new messages. Its message ID is stored in `.data/webhook-dashboard.json` so it survives bot restarts. The old webhook-owned dashboard is deleted the first time the bot takes over.

The idle warning also uses the bot channel when possible, with **☕ Keep awake** and **⏹️ Stop Codespace** buttons. If the bot cannot post there, it falls back to the webhook with only the link button (incoming webhooks cannot receive button clicks).

To create the webhook: Discord channel settings → **Integrations → Webhooks → New Webhook** → copy the URL. Treat that URL as a secret; the bot redacts it from logs and replies.

Example settings:

```bash
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...
IDLE_NOTIFY_MINUTES=20
DASHBOARD_INTERVAL_MINUTES=5

# Optional watchdog tuning
WATCHDOG_INTERVAL_SECONDS=60
WATCHDOG_ALERT_COOLDOWN_MINUTES=10
WATCHDOG_STARTUP_GRACE_SECONDS=20
# WATCHDOG_WEBHOOK_URL=https://discord.com/api/webhooks/...  # separate alert channel
```

### What the bot cannot do by itself

The local watchdog covers a crashed bot or a failed restart while the container is running. If the whole Codespace is **force-stopped**, every process dies, so nothing local can send a new alert. The last dashboard message still has the **Start / Open Codespace** button, so you can click that to reopen it.

For an active alert on a hard VM stop, also use a heartbeat service such as [healthchecks.io](https://healthchecks.io):

```bash
HEARTBEAT_URL=https://hc-ping.com/your-uuid
HEARTBEAT_INTERVAL_MINUTES=5
```

The bot pings that URL every 5 minutes. If the Codespace stops, the pings stop, and the external service sends you its own Discord alert. This is the only reliable way to detect a hard VM stop.

> `IDLE_NOTIFY_MINUTES` is based on **bot activity** (commands and coding tasks), not all VS Code or terminal activity. Set it below your Codespaces idle timeout. Use `0` to disable idle warnings.

## Discord mobile usage

1. Open the server named **bot**.
2. In a channel where **MOD** can read/send messages, type `/ping` and choose the command.
3. `/status` shows the Codespace health.
4. `/terminal command:"git status"` runs a safe command. For something like `rm -rf node_modules`, a confirmation card appears; tap **Run command** only if you intend it.
5. `/code task:"Add a health check endpoint and run the tests"` starts an OpenCode task. The bot replies that the task started, then sends updates and the final summary to your DM (or the channel if DMs are closed).
6. `/restart` restarts the local OpenCode service and replies privately with the local URL, username, and password. This is available to every authorized user. If a `/code` task is running, it will be interrupted.
7. If OpenCode asks for permission, tap **Allow once**, **Always allow**, or **Deny** in the DM/channel. Any authorized user can use those buttons.

## Project layout

```text
src/
  index.js                 bot startup, interaction routing, allowlist/guild checks
  config.js                environment validation
  register.js              guild slash-command registration
  commands/                ping, status, terminal, code, restart
  terminal/                command validation and sandboxed runner
  opencode/                local API client, task monitor, permission broker
  lib/                     logging, redaction, formatting, webhook, heartbeat, codespace links, buttons, keep awake
  watchdog.js              independent process that restarts the bot, logs OpenCode status, and sends offline alerts
scripts/                   background start/stop/status helpers, boot and secret loading
test/                      unit tests + optional live OpenCode test
```

## Testing

```bash
npm run check          # syntax-check every JS file
npm test               # unit tests (live OpenCode test skipped)
OPENCODE_INTEGRATION=1 node --test test/opencode.integration.test.js
```

The integration test talks to the existing local service, creates a temporary session, asks for the single word `PONG`, and verifies the reply. It does not touch your config.

## Troubleshooting

- **Bot online but commands missing:** run `npm run deploy`, then reopen Discord (mobile can cache command lists).
- **`Unknown Application`:** `DISCORD_CLIENT_ID` is wrong or belongs to another app. The bot falls back to the token's application ID; update the secret to remove the warning.
- **OpenCode unreachable:** run `opencode service status`, then `opencode service restart` if needed. The bot only connects to `127.0.0.1`.
- **DM updates not arriving:** enable DMs from server members for the bot's server; otherwise updates go to the command channel.
- **Codespace stopped:** GitHub Codespaces sleeps when idle. Reopen the Codespace; the container hook starts OpenCode, the bot, the watchdog, and Keep awake (if enabled) without a terminal. If it did not, run `npm run boot` or `npm run start:bg`. You can also click **▶ Start / Open Codespace** on the last dashboard or alert message.
- **Keep awake is not keeping it awake:** run `npm run status` and check `logs/keepalive.log`. Keep awake uses `gh codespace ssh`; if `gh` or `GITHUB_TOKEN` is missing it cannot connect. Remember the 12-hour maximum runtime.
- **Dashboard buttons say "Not authorized":** only `DISCORD_OWNER_ID` and `DISCORD_ALLOWED_USER_IDS` may press them, and only in `DISCORD_GUILD_ID`.
- **MOD offline alert:** the watchdog posts this when the bot process disappears. It also tries to restart the bot and repeats the alert at most once every 10 minutes.
- **Watchdog not running:** run `npm run watchdog:bg` and check `logs/watchdog.log`. `npm run stop` stops the watchdog and the bot together.
- **Button opens the Codespaces list:** the Codespace name was missing from the environment. Run `npm run boot` so the bot reloads the Codespaces secrets.
- **Permission prompt not answered:** it is denied automatically after 5 minutes. Re-run the task if needed.
