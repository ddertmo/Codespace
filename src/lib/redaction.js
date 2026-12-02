'use strict';

/**
 * Central place for scrubbing secrets out of anything we log or send to
 * Discord. Values are registered at startup from environment variables and
 * later from the OpenCode service file; raw values are never written anywhere.
 */

const secrets = new Set();

function addSecret(value) {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  if (trimmed.length < 6) return;
  secrets.add(trimmed);
}

function addSecretsFromEnv(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (isSensitiveName(key)) addSecret(value);
  }
}

function isSensitiveName(name) {
  return /(TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIAL|CLIENT[_-]?SECRET|WEBHOOK[_-]?URL|HEARTBEAT[_-]?URL)/i.test(
    name,
  );
}

function redact(text) {
  if (typeof text !== 'string' || text.length === 0) return text;

  let result = text;

  // Exact values from the environment / service file.
  for (const secret of secrets) {
    if (secret.length >= 6) {
      result = result.split(secret).join('[REDACTED]');
    }
  }

  // Generic credential shapes. These catch secrets that were not in our
  // registry (for example one printed by a command run inside the Codespace).
  result = result
    .replace(/\b(?:Bot\s+)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[REDACTED_KEY]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(
      /((?:authorization|proxy-authorization)\s*:\s*)(?:basic|bearer)\s+[^\s'"\\]+/gi,
      '$1[REDACTED]',
    )
    .replace(
      /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|CREDENTIAL)[A-Z0-9_]*)\s*=\s*([^\s'"]+)/g,
      '$1=[REDACTED]',
    );

  return result;
}

function redactObject(value) {
  if (typeof value === 'string') return redact(value);
  if (value instanceof Error) {
    return redact(value.stack || value.message || String(value));
  }
  if (Array.isArray(value)) return value.map(redactObject);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = isSensitiveName(key) ? '[REDACTED]' : redactObject(item);
    }
    return out;
  }
  return value;
}

module.exports = { addSecret, addSecretsFromEnv, isSensitiveName, redact, redactObject };
