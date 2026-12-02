'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { getCommand, commandData } = require('../src/commands');

test('/opencode status is registered', () => {
  const command = getCommand('opencode');
  assert.ok(command, 'opencode command exists');
  assert.equal(command.data.name, 'opencode');
  assert.equal(command.data.options[0].name, 'status');
  assert.ok(commandData().some((entry) => entry.name === 'opencode'));
});

test('/terminal documents the required command option and not a shell prefix', () => {
  const terminal = getCommand('terminal');
  assert.ok(terminal);
  assert.match(terminal.data.description, /command/i);
  assert.equal(terminal.data.options[0].name, 'command');
  assert.equal(terminal.data.options[0].required, true);
});
