'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { OpenCodeClient, isLoopbackUrl, parseModelRef } = require('../src/opencode/client');

test('accepts loopback OpenCode URLs only', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:49374'), true);
  assert.equal(isLoopbackUrl('http://localhost:49374'), true);
  assert.equal(isLoopbackUrl('https://127.0.0.1:49374'), false);
  assert.equal(isLoopbackUrl('http://example.com:49374'), false);
  assert.equal(isLoopbackUrl('https://public-tunnel.example.com'), false);
});

test('parses provider/model references', () => {
  assert.deepEqual(parseModelRef('opencode/big-pickle'), {
    providerID: 'opencode',
    id: 'big-pickle',
  });
  assert.deepEqual(parseModelRef('opencode/big-pickle#fast'), {
    providerID: 'opencode',
    id: 'big-pickle',
    variant: 'fast',
  });
  assert.equal(parseModelRef('nonsense'), null);
});

test('refuses to connect to a public OpenCode URL', async () => {
  const client = new OpenCodeClient({
    url: 'https://public-tunnel.example.com',
    password: 'test-password',
    serviceFile: '/does/not/exist',
    model: null,
  });

  await assert.rejects(() => client.getService(), /non-loopback/i);
});
