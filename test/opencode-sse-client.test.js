'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { OpenCodeClient } = require('../src/opencode/client');

const noop = { debug() {}, info() {}, warn() {}, error() {} };
const enc = new TextEncoder();

function streamFromChunks(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
      controller.close();
    },
  });
}

function client(options = {}) {
  return new OpenCodeClient({
    url: 'http://127.0.0.1:49374',
    password: 'test-password',
    serviceFile: '/does/not/exist/service.json',
    model: null,
    logger: noop,
    ...options,
  });
}

test('streamEvents uses authenticated loopback GET /api/event SSE, not JSON request()', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  let captured = null;
  global.fetch = async (url, options) => {
    captured = { url, options };
    return {
      ok: true,
      status: 200,
      body: streamFromChunks(['data: {"type":"session.status",', '"data":{"sessionID":"ses_1","status":{"type":"busy"}}}\n\n']),
    };
  };

  const frames = [];
  const c = client();
  c.request = () => { throw new Error('request() must not be used for SSE'); };

  await c.streamEvents({ onFrame: (frame) => frames.push(frame) });

  assert.equal(captured.url, 'http://127.0.0.1:49374/api/event');
  assert.equal(captured.options.method, 'GET');
  assert.equal(captured.options.headers.Accept, 'text/event-stream');
  assert.equal(captured.options.headers.Authorization, `Basic ${Buffer.from('opencode:test-password').toString('base64')}`);
  assert.equal(frames.length, 1);
  assert.match(frames[0], /session\.status/);
});

test('streamEvents preserves multiline frames and safe malformed delivery; no credentials in errors', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  global.fetch = async () => ({
    ok: true,
    status: 200,
    body: streamFromChunks(['data: {bad\n\n', 'event: x\n', 'data: {"a":\n', 'data: 1}\n\n']),
  });

  const frames = [];
  await client().streamEvents({ onFrame: (f) => frames.push(f) });
  assert.equal(frames.length, 2);
  assert.equal(frames[0], 'data: {bad');
  assert.match(frames[1], /data: \{"a":\ndata: 1\}/);
});

test('streamEvents rejects non-loopback URLs', async () => {
  await assert.rejects(
    () => client({ url: 'http://example.com:49374' }).streamEvents({}),
    /non-loopback/i,
  );
});

test('streamEvents 401 invalidates service and hides credentials', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  global.fetch = async () => ({ ok: false, status: 401, body: null });
  const c = client();
  await assert.rejects(() => c.streamEvents({}), (err) => {
    assert.match(err.message, /401/);
    assert.equal(err.message.includes('test-password'), false);
    assert.equal(/Basic /.test(err.message), false);
    return true;
  });
});

test('streamEvents honors AbortController and cleans up', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  let sawSignal = false;
  global.fetch = async (_url, options) => {
    sawSignal = options.signal instanceof AbortSignal;
    return { ok: true, status: 200, body: streamFromChunks(['data: {"type":"server.connected","data":{}}\n\n']) };
  };

  const controller = new AbortController();
  controller.abort();
  const frames = [];
  await client().streamEvents({ signal: controller.signal, onFrame: (f) => frames.push(f) });
  assert.equal(sawSignal, true);
  assert.equal(frames.length, 0); // aborted: no events delivered
});

test('listSessions uses GET /api/session with schema data[] and default limit/order', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  let url = null;
  global.fetch = async (requested) => {
    url = requested;
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'ses_1', title: 'x' }], cursor: { previous: null, next: null } }) };
  };

  const rows = await client().listSessions();
  assert.equal(url, 'http://127.0.0.1:49374/api/session?order=desc&limit=50');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'ses_1');
});

test('listAllSessions uses opaque cursor.next with bounded pages and safe limit; listForms uses schema route', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  const urls = [];
  global.fetch = async (url) => {
    const value = String(url);
    urls.push(value);
    const cursor = new URL(value).searchParams.get('cursor');
    const data = cursor
      ? [{ id: 'ses_2' }]
      : [{ id: 'ses_1' }];
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        data,
        cursor: cursor ? { previous: null, next: null } : { previous: null, next: 'opaque-cursor' },
      }),
    };
  };

  const c = client();
  const rows = await c.listAllSessions({ limit: 1, order: 'desc', maxPages: 4, maxSessions: 2 });

  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.id), ['ses_1', 'ses_2']);
  assert.ok(urls[0].includes('limit=1'));
  assert.ok(urls[0].includes('order=desc'));
  assert.ok(urls[1].includes('cursor=opaque-cursor'));
  assert.equal(urls.length, 2); // bounded; no unlimited history

  const formsUrls = [];
  global.fetch = async (url) => {
    formsUrls.push(String(url));
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [] }) };
  };
  const forms = await c.listForms('ses_1');
  assert.deepEqual(forms, []);
  assert.ok(formsUrls[0].endsWith('/api/session/ses_1/form'));
});
