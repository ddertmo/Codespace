'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ActivityTracker } = require('../src/lib/activity');
const { addSecret } = require('../src/lib/redaction');
const { isDiscordWebhookUrl, WebhookNotifier } = require('../src/lib/webhook');

test('isDiscordWebhookUrl accepts Discord webhook URLs only', () => {
  assert.equal(isDiscordWebhookUrl('https://discord.com/api/webhooks/123/token'), true);
  assert.equal(isDiscordWebhookUrl('https://discordapp.com/api/webhooks/123/token'), true);
  assert.equal(isDiscordWebhookUrl('http://discord.com/api/webhooks/123/token'), false);
  assert.equal(isDiscordWebhookUrl('https://example.com/api/webhooks/123/token'), false);
  assert.equal(isDiscordWebhookUrl('not a url'), false);
});

test('a disabled webhook does nothing', async () => {
  const notifier = new WebhookNotifier({ url: null, logger: null });
  assert.equal(notifier.enabled, false);
  assert.equal(await notifier.send({ content: 'test' }), false);
});

test('a webhook posts JSON and redacts registered secrets', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 204, text: async () => '' };
  };

  try {
    addSecret('webhook-test-secret-123');
    const notifier = new WebhookNotifier({
      url: 'https://discord.com/api/webhooks/123/token',
      logger: null,
    });

    assert.equal(await notifier.send({ content: 'value=webhook-test-secret-123' }), true);
    assert.match(captured.url, /^https:\/\/discord\.com\/api\/webhooks\/123\/token/);

    const body = JSON.parse(captured.options.body);
    assert.equal(body.content.includes('webhook-test-secret-123'), false);
    assert.match(body.content, /\[REDACTED\]/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('a webhook send includes components when provided', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 204, text: async () => '' };
  };

  try {
    const notifier = new WebhookNotifier({
      url: 'https://discord.com/api/webhooks/123/token',
      logger: null,
    });
    const components = [
      { type: 1, components: [{ type: 2, style: 5, label: 'Open', url: 'https://github.com/codespaces' }] },
    ];

    assert.equal(await notifier.send({ content: 'offline', components }), true);
    assert.match(captured.url, /with_components=true$/);

    const body = JSON.parse(captured.options.body);
    assert.deepEqual(body.components, components);
  } finally {
    global.fetch = originalFetch;
  }
});

test('activity tracker reports idle time and resets after activity', () => {
  let clock = 1_000;
  const tracker = new ActivityTracker({ now: () => clock });
  assert.equal(tracker.idleMs(4_000), 3_000);

  tracker.idleNotified = true;
  clock = 2_000;
  tracker.touch('command');

  assert.equal(tracker.idleNotified, false);
  assert.equal(tracker.lastReason, 'command');
  assert.equal(tracker.idleMs(5_000), 3_000);
});
