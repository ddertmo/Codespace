'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { hasRequiredDiscordEnv, loadCodespaceEnv, REQUIRED_DISCORD_ENV } = require('./lib/codespace-env');
const { openCodespaceComponents } = require('./lib/codespace');
const keepalive = require('./lib/keepalive');
const { WebhookNotifier } = require('./lib/webhook');
const { OpenCodeClient } = require('./opencode/client');

// The watchdog is independent of the bot. It runs in its own process so it can
// notice when the bot is not running, restart it, and post an alert with a
// button that opens the Codespace.
loadCodespaceEnv();

require('dotenv').config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true,
});

const ROOT = path.resolve(__dirname, '..');
const PID_FILE = path.join(ROOT, 'bot.pid');
const WATCHDOG_PID_FILE = path.join(ROOT, '.data', 'watchdog.pid');
const STATE_FILE = path.join(ROOT, '.data', 'watchdog-state.json');
const LOG_PREFIX = '[watchdog]';

function integerEnv(name, fallback, { min = 1, max = 86_400 } = {}) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

const intervalMs = integerEnv('WATCHDOG_INTERVAL_SECONDS', 60) * 1_000;
const alertCooldownMs = integerEnv('WATCHDOG_ALERT_COOLDOWN_MINUTES', 10) * 60_000;
const restartCooldownMs = 20_000;
const startupGraceMs = integerEnv('WATCHDOG_STARTUP_GRACE_SECONDS', 20) * 1_000;

const webhook = new WebhookNotifier({
  // WATCHDOG_WEBHOOK_URL lets the watchdog alert a different channel without
  // changing the bot's own DISCORD_WEBHOOK_URL (which is inherited by the bot).
  url: process.env.WATCHDOG_WEBHOOK_URL || process.env.DISCORD_WEBHOOK_URL || null,
  logger: null,
});

const opencode = new OpenCodeClient({
  url: process.env.OPENCODE_URL || null,
  password: process.env.OPENCODE_PASSWORD || null,
  serviceFile:
    process.env.OPENCODE_SERVICE_FILE ||
    path.join(os.homedir(), '.config', 'opencode', 'service.json'),
});

function log(message) {
  const time = new Date().toISOString();
  console.log(`${time} ${LOG_PREFIX} ${message}`);
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...state }), { mode: 0o600 });
  } catch {
    // Non-fatal.
  }
}

function readPid(file) {
  try {
    const value = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function processCwd(pid) {
  try {
    return fs.realpathSync(`/proc/${pid}/cwd`);
  } catch {
    return null;
  }
}

function cmdline(pid) {
  try {
    return fs
      .readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      .split('\0')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function isBotProcess(pid) {
  if (!isAlive(pid)) return false;
  const parts = cmdline(pid);
  if (!parts.some((part) => part.endsWith('src/index.js'))) return false;
  const cwd = processCwd(pid);
  return cwd === null || path.resolve(cwd) === ROOT;
}

function findBotPid() {
  let entries;
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return null;
  }

  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    if (isBotProcess(pid)) return pid;
  }
  return null;
}

function writeBotPid(pid) {
  try {
    fs.writeFileSync(PID_FILE, `${pid}\n`, { mode: 0o644 });
  } catch {
    // Non-fatal.
  }
}

function currentBotPid() {
  const recorded = readPid(PID_FILE);
  if (isBotProcess(recorded)) return recorded;

  // The pid file can be lost or stale. Find the real process so we do not start
  // a second copy connected to Discord.
  const found = findBotPid();
  if (found) {
    writeBotPid(found);
    return found;
  }
  return null;
}

function startBot() {
  log('Bot is not running; starting it');
  const result = spawnSync('bash', [path.join(ROOT, 'scripts', 'start-bg.sh')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    env: process.env,
  });

  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (output) log(output.split('\n').slice(-4).join(' | '));
  if (result.error) log(`Start command error: ${result.error.message}`);
  return result.status === 0;
}

async function alertOffline({ host, reason, cooldownMs }) {
  if (!webhook.enabled) return false;

  const sent = await webhook.send({
    key: 'watchdog-bot-offline',
    cooldownMs,
    components: openCodespaceComponents(),
    content: [
      '🔴 **MOD is offline**',
      `Reason: ${reason}`,
      `Host: ${host}`,
      'The watchdog keeps trying to restart it.',
      'Click **Start / Open Codespace** to start the Codespace. The normal startup steps then run automatically.',
      `Time: <t:${Math.floor(Date.now() / 1_000)}:F>`,
    ].join('\n'),
  });

  if (sent) {
    writeState({ lastAlertAt: Date.now() });
    log('Offline alert sent');
  }
  return sent;
}

async function checkOpenCode() {
  try {
    const info = await opencode.health();
    const urls = Array.isArray(info?.urls) ? info.urls : [];
    const remoteUrl = urls.find((value) => /^https:\/\//i.test(String(value))) || null;
    let route = null;
    if (remoteUrl) {
      try {
        route = new URL(remoteUrl).hostname.split('.')[0];
      } catch {
        route = null;
      }
    }

    const state = readState();
    if (state.openCodeOnline !== true) {
      log(
        `OpenCode online (v${info?.version || 'unknown'})` +
          (route ? `; remote tunnel ${route}` : '; remote tunnel not connected'),
      );
    } else if (state.openCodeRemote !== route) {
      log(route ? `OpenCode remote tunnel connected (${route})` : 'OpenCode remote tunnel disconnected');
    }

    writeState({
      openCodeOnline: true,
      openCodeRemote: route,
      openCodeError: null,
      openCodeCheckedAt: Date.now(),
    });
    return true;
  } catch (error) {
    const state = readState();
    if (state.openCodeOnline !== false) {
      log(`OpenCode offline: ${error.message}`);
    }
    writeState({
      openCodeOnline: false,
      openCodeRemote: null,
      openCodeError: error.message,
      openCodeCheckedAt: Date.now(),
    });
    return false;
  }
}

async function ensureKeepAwake() {
  if (!keepalive.isEnabled() || keepalive.isRunning()) return;

  // Do not hammer the start script (or the log) if it keeps failing.
  const state = readState();
  if (Date.now() - (state.lastKeepAwakeAttemptAt || 0) < 5 * 60_000) return;
  writeState({ lastKeepAwakeAttemptAt: Date.now() });

  log('Keep awake is enabled but not running; starting it');
  try {
    await keepalive.ensure();
  } catch (error) {
    log(`Could not restart keep awake: ${error.message}`);
  }
}

async function runTick() {
  const host = process.env.CODESPACE_NAME || os.hostname();
  await ensureKeepAwake();
  await checkOpenCode();
  const pid = currentBotPid();
  const state = readState();

  if (pid) {
    if (state.wasOffline) {
      log(`Bot recovered (pid ${pid})`);
      writeState({ wasOffline: false, downSince: null });
    }
    return;
  }

  const downSince = state.downSince || Date.now();
  if (!state.wasOffline) {
    log('Bot is offline');
    writeState({ wasOffline: true, downSince });
  }

  const lastAlert = state.lastAlertAt || 0;
  if (Date.now() - lastAlert >= alertCooldownMs) {
    await alertOffline({
      host,
      reason: 'The bot process is not running.',
      cooldownMs: alertCooldownMs,
    });
  }

  const lastRestart = state.lastRestartAt || 0;
  if (Date.now() - lastRestart >= restartCooldownMs) {
    writeState({ lastRestartAt: Date.now() });
    startBot();
  }

  // Give the start command a moment, then check again.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  const afterStart = currentBotPid();
  if (afterStart) {
    log(`Bot started (pid ${afterStart})`);
    writeState({ wasOffline: false, downSince: null });
    return;
  }

  log('Bot is still offline after the automatic restart attempt');
}

let tickRunning = false;

async function tick() {
  if (tickRunning) return;
  tickRunning = true;
  try {
    await runTick();
  } finally {
    tickRunning = false;
  }
}

function main() {
  fs.mkdirSync(path.join(ROOT, '.data'), { recursive: true });
  fs.writeFileSync(WATCHDOG_PID_FILE, `${process.pid}\n`, { mode: 0o644 });

  if (!webhook.enabled) {
    log('No DISCORD_WEBHOOK_URL; alerts are disabled, but restarts still work');
  }
  if (!hasRequiredDiscordEnv()) {
    log(`Discord environment is incomplete (missing: ${REQUIRED_DISCORD_ENV.filter((name) => !process.env[name]).join(', ') || 'none'})`);
  }

  log(`Started (pid ${process.pid}); checking every ${intervalMs / 1_000}s`);

  const cleanup = () => {
    try {
      if (readPid(WATCHDOG_PID_FILE) === process.pid) fs.rmSync(WATCHDOG_PID_FILE, { force: true });
    } catch {
      // Ignore.
    }
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  setTimeout(() => void tick(), startupGraceMs);
  setInterval(() => void tick(), intervalMs);
}

main();
