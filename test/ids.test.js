'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { isSnowflake, parseIdList } = require('../src/lib/ids');

test('isSnowflake accepts Discord user IDs', () => {
  assert.equal(isSnowflake('1477553711218688033'), true);
  assert.equal(isSnowflake(' 1477553711218688033 '), true);
  assert.equal(isSnowflake('123'), false);
  assert.equal(isSnowflake('not-an-id'), false);
});

test('parseIdList supports comma and whitespace separators', () => {
  const result = parseIdList('111111111111111111, 222222222222222222 111111111111111111');
  assert.deepEqual(result.valid, ['111111111111111111', '222222222222222222']);
  assert.deepEqual(result.invalid, []);
});

test('parseIdList reports invalid entries', () => {
  const result = parseIdList('111111111111111111, nope');
  assert.deepEqual(result.valid, ['111111111111111111']);
  assert.deepEqual(result.invalid, ['nope']);
});

test('parseIdList handles empty input', () => {
  assert.deepEqual(parseIdList(''), { valid: [], invalid: [] });
  assert.deepEqual(parseIdList(undefined), { valid: [], invalid: [] });
});
