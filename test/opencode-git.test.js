'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isSecretPath } = require('../src/opencode/git');

test('secret paths are not auto-committed', () => {
  assert.equal(isSecretPath('.env'), true);
  assert.equal(isSecretPath('.env.local'), true);
  assert.equal(isSecretPath('nested/.env'), true);
  assert.equal(isSecretPath('nested/service.json'), false);
  assert.equal(isSecretPath('/home/x/.config/opencode/service.json'), true);
  assert.equal(isSecretPath('.git-credentials'), true);
  assert.equal(isSecretPath('id_rsa'), true);
  assert.equal(isSecretPath('.env.example'), false);
  assert.equal(isSecretPath('src/index.js'), false);
});
