'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSafeEnvironment, runTerminalCommand } = require('../src/terminal/runner');

test('child environment strips bot and credential variables', () => {
  const safe = buildSafeEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/codespace',
    DISCORD_BOT_TOKEN: 'do-not-pass',
    OPENCODE_PASSWORD: 'do-not-pass',
    GITHUB_TOKEN: 'do-not-pass',
    MY_API_KEY: 'do-not-pass',
    NORMAL_VALUE: 'keep-me',
  });

  assert.equal(safe.PATH, '/usr/bin');
  assert.equal(safe.NORMAL_VALUE, 'keep-me');
  assert.equal(safe.DISCORD_BOT_TOKEN, undefined);
  assert.equal(safe.OPENCODE_PASSWORD, undefined);
  assert.equal(safe.GITHUB_TOKEN, undefined);
  assert.equal(safe.MY_API_KEY, undefined);
  assert.equal(safe.TERM, 'dumb');
});

test('runs a command and captures output', async () => {
  const result = await runTerminalCommand("printf 'hello from the runner'", {
    cwd: process.cwd(),
    timeoutMs: 5_000,
    maxOutputBytes: 10_000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /hello from the runner/);
});

test('times out long-running commands', async () => {
  const result = await runTerminalCommand('sleep 5', {
    cwd: process.cwd(),
    timeoutMs: 300,
    maxOutputBytes: 10_000,
  });

  assert.equal(result.timedOut, true);
  assert.equal(result.ok, false);
});
