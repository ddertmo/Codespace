'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { parseUrl, readServiceFile } = require('../src/commands/restart');

test('parseUrl finds the local service URL and trims punctuation', () => {
  assert.equal(parseUrl('OpenCode is running at http://127.0.0.1:49374.'), 'http://127.0.0.1:49374');
  assert.equal(parseUrl('http://localhost:49374'), 'http://localhost:49374');
  assert.equal(parseUrl('no url here'), null);
});

test('readServiceFile returns username/remote without exposing the password', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restart-command-'));
  const file = path.join(dir, 'service.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ remoteAccepted: false, password: 'test-password', remote: { enabled: false } }),
  );

  const result = readServiceFile(file);
  assert.equal(result.username, 'opencode');
  assert.equal('password' in result, false);
  assert.equal(result.remote, null);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('readServiceFile handles a missing or malformed file', () => {
  assert.deepEqual(readServiceFile('/does/not/exist/service.json'), {
    username: 'opencode',
    remote: null,
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restart-command-'));
  const file = path.join(dir, 'service.json');
  fs.writeFileSync(file, 'not json');

  assert.deepEqual(readServiceFile(file), {
    username: 'opencode',
    remote: null,
  });

  fs.rmSync(dir, { recursive: true, force: true });
});
