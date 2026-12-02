'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { addSecret, redact } = require('../src/lib/redaction');

test('redacts registered secret values', () => {
  addSecret('super-secret-value-123');
  const output = redact('token=super-secret-value-123 done');
  assert.equal(output.includes('super-secret-value-123'), false);
  assert.match(output, /\[REDACTED\]/);
});

test('redacts discord-like tokens and API keys', () => {
  const discordLike = `M${'a'.repeat(24)}.${'b'.repeat(6)}.${'c'.repeat(27)}`;
  const githubLike = `ghp_${'d'.repeat(36)}`;
  const output = redact(`a=${discordLike} b=${githubLike}`);
  assert.equal(output.includes(discordLike), false);
  assert.equal(output.includes(githubLike), false);
});

test('redacts authorization headers', () => {
  const output = redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz');
  assert.match(output, /Authorization: \[REDACTED\]/i);
  assert.equal(output.includes('abcdefghijklmnopqrstuvwxyz'), false);
});

test('redacts environment-style assignments', () => {
  const output = redact('DISCORD_BOT_TOKEN=abc123abc123');
  assert.equal(output.includes('abc123abc123'), false);
  assert.match(output, /DISCORD_BOT_TOKEN=\[REDACTED\]/);
});
