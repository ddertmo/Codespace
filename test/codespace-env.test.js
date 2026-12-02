'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  hasRequiredDiscordEnv,
  loadCodespaceEnv,
  parseEncodedEnv,
  parsePlainEnv,
} = require('../src/lib/codespace-env');

function tempFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moderate-bot-env-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

test('parseEncodedEnv decodes base64 values and keeps = inside tokens', () => {
  const token = 'abc=def=ghi';
  const text = [
    `DISCORD_BOT_TOKEN=${Buffer.from(token).toString('base64')}`,
    `DISCORD_OWNER_ID=${Buffer.from('123456789012345678').toString('base64')}`,
    '# comment',
    'not a pair',
  ].join('\n');

  assert.deepEqual(parseEncodedEnv(text), [
    ['DISCORD_BOT_TOKEN', token],
    ['DISCORD_OWNER_ID', '123456789012345678'],
  ]);
});

test('parsePlainEnv splits on the first equals sign only', () => {
  assert.deepEqual(parsePlainEnv('DISCORD_BOT_TOKEN=abc=def\n# skip\nBROKEN\n'), [
    ['DISCORD_BOT_TOKEN', 'abc=def'],
  ]);
});

test('loadCodespaceEnv reads the encoded file without printing values', () => {
  const file = tempFile(
    '.env-secrets',
    [
      `DISCORD_BOT_TOKEN=${Buffer.from('token-value').toString('base64')}`,
      `DISCORD_OWNER_ID=${Buffer.from('123456789012345678').toString('base64')}`,
    ].join('\n'),
  );

  const saved = { ...process.env };
  try {
    delete process.env.DISCORD_BOT_TOKEN;
    delete process.env.DISCORD_OWNER_ID;

    assert.equal(loadCodespaceEnv({ file, plainFile: '/does/not/exist' }), 2);
    assert.equal(process.env.DISCORD_BOT_TOKEN, 'token-value');
    assert.equal(process.env.DISCORD_OWNER_ID, '123456789012345678');
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
});

test('loadCodespaceEnv falls back to the plain file', () => {
  const file = tempFile('.env', 'DISCORD_BOT_TOKEN=plain-token\n');
  const saved = process.env.DISCORD_BOT_TOKEN;
  try {
    delete process.env.DISCORD_BOT_TOKEN;
    assert.equal(loadCodespaceEnv({ file: '/does/not/exist', plainFile: file }), 1);
    assert.equal(process.env.DISCORD_BOT_TOKEN, 'plain-token');
  } finally {
    if (saved === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = saved;
  }
});

test('hasRequiredDiscordEnv checks every required key', () => {
  const env = {
    DISCORD_BOT_TOKEN: 'x',
    DISCORD_CLIENT_ID: '1',
    DISCORD_GUILD_ID: '2',
    DISCORD_OWNER_ID: '3',
  };
  assert.equal(hasRequiredDiscordEnv(env), true);
  assert.equal(hasRequiredDiscordEnv({ ...env, DISCORD_OWNER_ID: '' }), false);
});
