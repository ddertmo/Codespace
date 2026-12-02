'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { codespaceName, codespaceUrl, openCodespaceComponents } = require('../src/lib/codespace');

test('codespaceUrl builds the permanent Codespace link', () => {
  assert.equal(
    codespaceUrl('literate-spork-4qq55x666565f7xr'),
    'https://github.com/codespaces/literate-spork-4qq55x666565f7xr',
  );
});

test('codespaceUrl falls back to the Codespaces list without a name', () => {
  assert.equal(codespaceUrl(''), 'https://github.com/codespaces');
  assert.equal(codespaceUrl(null), 'https://github.com/codespaces');
});

test('codespaceName trims the environment value', () => {
  assert.equal(codespaceName('  my-codespace  '), 'my-codespace');

  const saved = process.env.CODESPACE_NAME;
  delete process.env.CODESPACE_NAME;
  try {
    assert.equal(codespaceName(undefined), '');
  } finally {
    if (saved !== undefined) process.env.CODESPACE_NAME = saved;
  }
});

test('openCodespaceComponents creates a link button that works while offline', () => {
  const [row] = openCodespaceComponents('my-codespace');
  const json = row.toJSON();

  assert.equal(json.type, 1);
  assert.equal(json.components.length, 1);
  assert.equal(json.components[0].type, 2);
  assert.equal(json.components[0].style, 5);
  assert.equal(json.components[0].url, 'https://github.com/codespaces/my-codespace');
  assert.match(json.components[0].label, /Codespace/);
});
