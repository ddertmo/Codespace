'use strict';

const fs = require('node:fs');

// GitHub Codespaces writes the environment secrets here, one base64-encoded
// KEY=VALUE per line. SSH shells load this through /etc/profile.d/codespaces.sh,
// but the container-start hook runs without an SSH connection, so it must load
// the file itself or the bot starts without its Discord credentials.
const SECRETS_FILE = '/workspaces/.codespaces/shared/.env-secrets';
const PLAIN_ENV_FILE = '/workspaces/.codespaces/shared/.env';

const REQUIRED_DISCORD_ENV = [
  'DISCORD_BOT_TOKEN',
  'DISCORD_CLIENT_ID',
  'DISCORD_GUILD_ID',
  'DISCORD_OWNER_ID',
];

function isValidKey(key) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key);
}

/**
 * Parse the base64 environment file without ever logging its values.
 *
 * @param {string} text
 * @returns {Array<[string, string]>}
 */
function parseEncodedEnv(text) {
  const entries = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim();
    const encoded = line.slice(separator + 1).trim();
    if (!isValidKey(key) || !encoded) continue;

    let value;
    try {
      value = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
      continue;
    }
    if (!value) continue;
    entries.push([key, value]);
  }
  return entries;
}

/**
 * Parse a plain KEY=VALUE file. Only the first `=` separates the key, so
 * tokens that contain `=` survive intact.
 *
 * @param {string} text
 * @returns {Array<[string, string]>}
 */
function parsePlainEnv(text) {
  const entries = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!isValidKey(key) || !value) continue;
    entries.push([key, value]);
  }
  return entries;
}

function applyEntries(entries) {
  let count = 0;
  for (const [key, value] of entries) {
    process.env[key] = value;
    count += 1;
  }
  return count;
}

/**
 * Load Codespaces secrets into process.env. Values are never returned, logged,
 * or printed. Returns the number of keys loaded (0 when the file is absent).
 *
 * @param {{ file?: string, plainFile?: string }} [options]
 */
function loadCodespaceEnv({ file = SECRETS_FILE, plainFile = PLAIN_ENV_FILE } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = null;
  }

  if (text && text.trim()) {
    const count = applyEntries(parseEncodedEnv(text));
    if (count > 0) return count;
  }

  try {
    text = fs.readFileSync(plainFile, 'utf8');
  } catch {
    return 0;
  }

  return text && text.trim() ? applyEntries(parsePlainEnv(text)) : 0;
}

function hasRequiredDiscordEnv(env = process.env) {
  return REQUIRED_DISCORD_ENV.every((name) => Boolean(String(env[name] ?? '').trim()));
}

module.exports = {
  PLAIN_ENV_FILE,
  REQUIRED_DISCORD_ENV,
  SECRETS_FILE,
  hasRequiredDiscordEnv,
  loadCodespaceEnv,
  parseEncodedEnv,
  parsePlainEnv,
};
