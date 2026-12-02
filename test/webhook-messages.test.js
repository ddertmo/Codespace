'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { WebhookNotifier } = require('../src/lib/webhook');

const WEBHOOK_URL = 'https://discord.com/api/webhooks/123456789/fake-token-value';

test('post returns the created message and uses wait=true', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: '999', content: 'hello' }),
      text: async () => '',
    };
  };

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    const components = [
      { type: 1, components: [{ type: 2, style: 5, label: 'Open', url: 'https://github.com/codespaces/x' }] },
    ];
    const message = await notifier.post({ content: 'hello', components });

    assert.equal(message.id, '999');
    assert.equal(captured.options.method, 'POST');
    assert.match(captured.url, /\/api\/webhooks\/123456789\/fake-token-value\?wait=true&with_components=true$/);
    assert.equal(JSON.parse(captured.options.body).content, 'hello');
    assert.deepEqual(JSON.parse(captured.options.body).components, components);
  } finally {
    global.fetch = originalFetch;
  }
});

test('editMessage patches the stored message id', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  };

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    const edited = await notifier.editMessage('999', { content: 'updated' });

    assert.equal(edited, true);
    assert.equal(captured.options.method, 'PATCH');
    assert.match(captured.url, /\/messages\/999$/);
    assert.equal(JSON.parse(captured.options.body).content, 'updated');
  } finally {
    global.fetch = originalFetch;
  }
});

test('editMessage asks Discord to include components', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  };

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    const components = [{ type: 1, components: [] }];
    const edited = await notifier.editMessage('999', { content: 'updated', components });

    assert.equal(edited, true);
    assert.match(captured.url, /\/messages\/999\?with_components=true$/);
    assert.deepEqual(JSON.parse(captured.options.body).components, components);
  } finally {
    global.fetch = originalFetch;
  }
});

test('a failed edit returns false without throwing', async () => {
  const originalFetch = global.fetch;

  global.fetch = async () => ({
    ok: false,
    status: 404,
    json: async () => ({}),
    text: async () => 'Unknown Message',
  });

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    assert.equal(await notifier.editMessage('missing', { content: 'x' }), false);
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetchChannelId reads the channel that owns the webhook', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: '123456789', channel_id: '555' }),
      text: async () => '',
    };
  };

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    assert.equal(await notifier.fetchChannelId(), '555');
    assert.equal(captured.options.method, 'GET');
    assert.match(captured.url, /\/api\/webhooks\/123456789\/fake-token-value$/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('deleteMessage removes the old dashboard message', async () => {
  const originalFetch = global.fetch;
  let captured = null;

  global.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 204, json: async () => ({}), text: async () => '' };
  };

  try {
    const notifier = new WebhookNotifier({ url: WEBHOOK_URL, logger: null });
    assert.equal(await notifier.deleteMessage('999'), true);
    assert.equal(captured.options.method, 'DELETE');
    assert.match(captured.url, /\/messages\/999$/);
  } finally {
    global.fetch = originalFetch;
  }
});
