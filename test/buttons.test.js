'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BUTTONS,
  dashboardComponents,
  idleComponents,
  idleFallbackComponents,
} = require('../src/lib/buttons');

function customIds(components) {
  return components.flatMap((row) =>
    row.toJSON().components
      .filter((component) => component.type === 2 && component.custom_id)
      .map((component) => component.custom_id),
  );
}

function links(components) {
  return components.flatMap((row) =>
    row.toJSON().components
      .filter((component) => component.type === 2 && component.style === 5)
      .map((component) => component.url),
  );
}

test('dashboard buttons include the live controls and a Codespace fallback link', () => {
  const components = dashboardComponents();
  assert.deepEqual(customIds(components), [
    BUTTONS.refresh,
    BUTTONS.restartOpenCode,
    BUTTONS.restartBot,
    BUTTONS.keepAwake,
  ]);
  assert.equal(links(components).length, 1);
  assert.match(links(components)[0], /^https:\/\/github\.com\/codespaces/);
});

test('idle buttons offer Keep awake and Stop Codespace', () => {
  const components = idleComponents();
  assert.deepEqual(customIds(components), [BUTTONS.keepAwake, BUTTONS.stopCodespace]);
  assert.equal(links(components).length, 0);
});

test('the idle webhook fallback only has the link button', () => {
  const components = idleFallbackComponents();
  assert.deepEqual(customIds(components), []);
  assert.equal(links(components).length, 1);
});
