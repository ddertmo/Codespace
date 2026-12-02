'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { addSecret, addSecretsFromEnv } = require('./lib/redaction');
const { parseIdList } = require('./lib/ids');
const { isDiscordWebhookUrl } = require('./lib/webhook');

require('dotenv').config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true,
});

const ROOT = path.resolve(__dirname, '..');

function fail(message) {
  throw new Error(message);
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    fail(
      `Missing required environment variable ${name}. ` +
        'Set it as a GitHub Codespaces secret (or in a local .env file) and restart the bot.',
    );
  }
  return value.trim();
}

function requireSnowflake(name) {
  const value = requiredEnv(name);
  if (!/^\d{17,20}$/.test(value)) {
    fail(`${name} must be a Discord snowflake (17-20 digits).`);
  }
  return value;
}

function optionalIdList(name) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return [];
  const { valid, invalid } = parseIdList(raw);
  if (invalid.length > 0) {
    fail(`${name} contains invalid Discord IDs: ${invalid.join(', ')}`);
  }
  return valid;
}

function optionalUrl(name, validate, message) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return null;
  const value = raw.trim();
  if (!validate(value)) fail(`${name} ${message}`);
  return value;
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function integerEnv(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function resolveDirectory(name, fallback) {
  const candidate = process.env[name] || fallback;
  const resolved = path.resolve(candidate);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    fail(`${name} does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) fail(`${name} is not a directory: ${resolved}`);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

const primaryOwnerId = requireSnowflake('DISCORD_OWNER_ID');
const additionalAllowedUserIds = optionalIdList('DISCORD_ALLOWED_USER_IDS');
const allowedUserIdSet = new Set([primaryOwnerId, ...additionalAllowedUserIds]);

const config = {
  discord: {
    token: requiredEnv('DISCORD_BOT_TOKEN'),
    clientId: requireSnowflake('DISCORD_CLIENT_ID'),
    guildId: requireSnowflake('DISCORD_GUILD_ID'),
    ownerId: primaryOwnerId,
    allowedUserIds: [...allowedUserIdSet],
    isAllowed(userId) {
      return allowedUserIdSet.has(String(userId));
    },
    isPrimaryOwner(userId) {
      return String(userId) === primaryOwnerId;
    },
  },
  paths: {
    root: ROOT,
    logs: path.join(ROOT, 'logs'),
    terminalCwd: resolveDirectory('TERMINAL_CWD', ROOT),
    codeCwd: resolveDirectory('CODE_CWD', ROOT),
  },
  terminal: {
    timeoutMs: integerEnv('TERMINAL_TIMEOUT_MS', 30_000, { min: 1_000, max: 600_000 }),
    confirmTimeoutMs: integerEnv('TERMINAL_CONFIRM_TIMEOUT_MS', 60_000, { min: 5_000, max: 600_000 }),
    maxOutputBytes: integerEnv('TERMINAL_MAX_OUTPUT_BYTES', 250_000, {
      min: 1_000,
      max: 5_000_000,
    }),
    maxCommandLength: integerEnv('TERMINAL_MAX_COMMAND_LENGTH', 1_500, {
      min: 1,
      max: 4_000,
    }),
  },
  code: {
    cwd: resolveDirectory('CODE_CWD', ROOT),
    timeoutMs: integerEnv('CODE_TASK_TIMEOUT_MS', 20 * 60_000, {
      min: 30_000,
      max: 60 * 60_000,
    }),
    pollIntervalMs: integerEnv('CODE_POLL_INTERVAL_MS', 4_000, { min: 1_000, max: 30_000 }),
    progressIntervalMs: integerEnv('CODE_PROGRESS_INTERVAL_MS', 15_000, {
      min: 5_000,
      max: 120_000,
    }),
    maxConcurrent: integerEnv('CODE_MAX_CONCURRENT', 2, { min: 1, max: 5 }),
    autoCommitPush: String(process.env.CODE_AUTO_COMMIT_PUSH || '').toLowerCase() === 'true',
    gitRemote: (process.env.CODE_GIT_REMOTE || 'origin').trim() || 'origin',
    gitBranch: (process.env.CODE_GIT_BRANCH || '').trim() || null,
    gitCommitMessage: (process.env.CODE_GIT_COMMIT_MESSAGE || 'MOD /code task').trim() || 'MOD /code task',
    agent: (process.env.OPENCODE_AGENT || 'build').trim(),
    model: (process.env.OPENCODE_MODEL || '').trim() || null,
    serviceFile:
      process.env.OPENCODE_SERVICE_FILE ||
      path.join(os.homedir(), '.config', 'opencode', 'service.json'),
    url: (process.env.OPENCODE_URL || '').trim() || null,
    password: (process.env.OPENCODE_PASSWORD || '').trim() || null,
  },
  notifications: {
    webhookUrl: optionalUrl(
      'DISCORD_WEBHOOK_URL',
      isDiscordWebhookUrl,
      'must be a Discord webhook URL (https://discord.com/api/webhooks/...).',
    ),
    idleNotifyMs: integerEnv('IDLE_NOTIFY_MINUTES', 20, { min: 0, max: 1_440 }) * 60_000,
    dashboardIntervalMs:
      integerEnv('DASHBOARD_INTERVAL_MINUTES', 5, { min: 1, max: 1_440 }) * 60_000,
    heartbeatUrl: optionalUrl(
      'HEARTBEAT_URL',
      isHttpUrl,
      'must be an http(s) URL (for example a healthchecks.io ping URL).',
    ),
    heartbeatIntervalMs:
      integerEnv('HEARTBEAT_INTERVAL_MINUTES', 5, { min: 1, max: 60 }) * 60_000,
  },
  logLevel: (process.env.LOG_LEVEL || 'info').toLowerCase(),
};

// Register every secret we know about before the first log line or Discord
// reply is produced.
addSecretsFromEnv(process.env);
addSecret(config.discord.token);
addSecret(config.code.password);
addSecret(config.notifications.webhookUrl);
addSecret(config.notifications.heartbeatUrl);

module.exports = { config };
