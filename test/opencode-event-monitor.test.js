'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { OpenCodeEventMonitor, STATES } = require('../src/opencode/events');

const noop = { debug() {}, info() {}, warn() {}, error() {} };

function fakeOpenCode(overrides = {}) {
  return {
    calls: { health: 0, active: 0, list: 0 },
    async health() { this.calls.health += 1; return { version: '2.4.3', pid: 1, hostname: null, urls: [], paths: { tmp: '/tmp' }, capabilities: null }; },
    async getActiveSessionIDs() { this.calls.active += 1; return new Set(['ses_1']); },
    async listSessions() { this.calls.list += 1; return [{ id: 'ses_1', title: 'secret prompt', time: { created: 1, updated: 1 } }]; },
    async listPermissions() { return []; },
    async listForms() { return []; },
    ...overrides,
  };
}

function serverConnected() {
  return 'data: {"id":"evt_1","type":"server.connected","data":{"stream":"s"}}\n\n';
}

test('server.connected triggers read-only resync using /api/info, /api/session/active, session list', async () => {
  const opencode = fakeOpenCode();
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true;
  monitor.stopped = false;

  await monitor.handleFrame(serverConnected());

  assert.equal(opencode.calls.health, 1);
  assert.equal(opencode.calls.active, 1);
  assert.equal(opencode.calls.list, 1);
  assert.equal(monitor.sseConnected, true);
  assert.equal(monitor.apiReady, true);
  assert.equal(monitor.isMonitoring(), true);
  assert.ok(monitor.lastResyncAt > 0);

  const session = monitor.store.get('ses_1');
  assert.equal(session.sessionID, 'ses_1');
  assert.equal(session.state, STATES.LIVE); // /api/session/active type=running
  assert.equal(JSON.stringify(session).includes('secret prompt'), false);
});

test('unknown and malformed events are safe no-ops; read-only (no mutation APIs called)', async () => {
  const opencode = fakeOpenCode();
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });

  await monitor.handleFrame('data: {bad\n\n');
  await monitor.handleFrame('data: {"id":"evt_2","type":"future.event","data":{"sessionID":"ses_1","message":"secret","content":"raw"}}\n\n');
  await monitor.handleFrame(': heartbeat\n');

  assert.equal(monitor.store.size, 0); // no confirmation yet
  assert.equal(opencode.calls.health, 0);
  // No prompt/permission/interrupt/session mutation methods exist on fake; none called.
  assert.equal(typeof opencode.replyPermission, 'undefined');
  assert.equal(typeof opencode.interrupt, 'undefined');
  assert.equal(typeof opencode.sendPrompt, 'undefined');
  assert.equal(typeof opencode.createSession, 'undefined');
});

test('not claiming monitored if API resync is not confirmed', async () => {
  const opencode = fakeOpenCode({
    async health() { throw new Error('down'); },
    async getActiveSessionIDs() { throw new Error('down'); },
    async listSessions() { throw new Error('down'); },
  });
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true; monitor.stopped = false;

  await monitor.handleFrame(serverConnected());
  assert.equal(monitor.sseConnected, true); // event stream connected
  assert.equal(monitor.apiReady, false); // but API not confirmed
  assert.equal(monitor.isMonitoring(), false);
  assert.equal(monitor.store.size, 0);
});

test('event payloads are reduced without storing private content', async () => {
  const opencode = fakeOpenCode();
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  await monitor.handleFrame(serverConnected());

  await monitor.handleFrame(
    'data: {"id":"evt_3","created":1700000000000,"type":"session.message.content.updated","data":{"sessionID":"ses_1","messageID":"msg_1","prompt":"secret","message":"secret","reasoning":"secret","output":"secret","content":[{"type":"tool","id":"call_1","name":"bash","state":{"status":"running","input":{"command":"secret"},"metadata":{}},"time":{"created":1},"output":"secret"}]}}\n\n',
  );

  const s = monitor.store.get('ses_1');
  assert.equal(s.activeTool, 'bash');
  assert.equal(s.lastActivityAt, 1_700_000_000_000);
  const blob = JSON.stringify(s);
  assert.equal(blob.includes('secret'), false);
  assert.deepEqual(Object.keys(s).sort(), ['activeTool', 'lastActivityAt', 'pendingFormCount', 'pendingPermissionCount', 'sessionID', 'state']);
});

test('reconnect: disconnect resets connected; reconnect re-resyncs; backoff capped at 30s; cancellation', async () => {
  let attempts = 0;
  let stopWait = null;
  const opencode = fakeOpenCode({
    async streamEvents({ onFrame, signal }) {
      attempts += 1;
      await onFrame(serverConnected());
      if (attempts === 1) throw new Error('drop');
      await new Promise((resolve) => {
        stopWait = resolve;
        signal.addEventListener('abort', resolve, { once: true });
      });
    },
  });

  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, backoffBaseMs: 0, maxBackoffMs: 1, jitter: () => 0 });
  monitor.start();
  for (let i = 0; i < 10 && attempts < 2; i += 1) await new Promise((r) => setImmediate(r));

  assert.equal(attempts >= 2, true);
  assert.ok(opencode.calls.health >= 2); // initial + reconnect resync
  assert.equal(monitor.sseConnected, true);

  await monitor.stop();
  if (stopWait) stopWait();
  assert.equal(monitor.isMonitoring(), false);
  assert.equal(monitor.stopped, true);

  const backoff = new OpenCodeEventMonitor({ opencode, logger: noop, backoffBaseMs: 100, maxBackoffMs: 30_000, jitter: () => 0 });
  assert.equal(backoff.backoff(0), 100);
  assert.equal(backoff.backoff(8), 25_600);
  assert.equal(backoff.backoff(20), 30_000); // capped
  assert.ok(backoff.backoff(3) <= 30_000);
});

test('Phase 2.1 resync recovers pending permission/form counts without storing content', async () => {
  const opencode = fakeOpenCode({
    async listSessions() {
      return [{
        id: 'ses_1',
        title: 'secret prompt',
        metadata: { token: 'secret' },
        time: { created: 1, updated: 1 },
      }];
    },
    async listPermissions() {
      return [{ id: 'perm_1', sessionID: 'ses_1', action: 'edit', resources: ['secret'], message: 'secret', metadata: { secret: 'x' } }];
    },
    async listForms() {
      return [{ id: 'form_1', sessionID: 'ses_1', title: 'secret form', fields: [{ secret: 'x' }], metadata: { secret: 'x' } }];
    },
  });
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true; monitor.stopped = false;

  await monitor.handleFrame(serverConnected());

  const s = monitor.store.get('ses_1');
  assert.equal(s.pendingPermissionCount, 1);
  assert.equal(s.pendingFormCount, 1);
  assert.equal(s.state, STATES.WAITING);
  assert.deepEqual(Object.keys(s).sort(), ['activeTool', 'lastActivityAt', 'pendingFormCount', 'pendingPermissionCount', 'sessionID', 'state']);
  const blob = JSON.stringify(s);
  assert.equal(blob.includes('secret'), false);
  assert.equal(blob.includes('perm_1'), false);
  assert.equal(blob.includes('form_1'), false);
});

test('Phase 2.1 pending-list API failure is UNKNOWN, not cleared counts or idle', async () => {
  const opencode = fakeOpenCode({
    async listPermissions() { throw new Error('unavailable'); },
    async listForms() { return []; },
  });
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true; monitor.stopped = false;

  await monitor.handleFrame(serverConnected());

  const s = monitor.store.get('ses_1');
  assert.equal(s.pendingPermissionCount, null);
  assert.equal(s.pendingFormCount, 0);
  assert.equal(s.state, STATES.UNKNOWN);
  assert.notEqual(s.state, STATES.IDLE);
});

test('Phase 2.1 session-list failure preserves no false idle/monitored state', async () => {
  const opencode = fakeOpenCode({ async listSessions() { throw new Error('down'); } });
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true; monitor.stopped = false;
  monitor.store.apply({ type: 'session.created', data: { sessionID: 'ses_1' } });
  monitor.store.applyApiPending('ses_1', { pendingPermissionCount: 1, pendingFormCount: 0 });

  await monitor.handleFrame(serverConnected());

  assert.equal(monitor.sessionListReady, false);
  assert.equal(monitor.isMonitoring(), false);
  assert.equal(monitor.store.get('ses_1').state, STATES.UNKNOWN);
  assert.equal(monitor.store.get('ses_1').pendingPermissionCount, null);
});

test('Phase 2.1 active-list API failure is UNKNOWN, not inactive/idle', async () => {
  const opencode = fakeOpenCode({ async getActiveSessionIDs() { throw new Error('down'); } });
  const monitor = new OpenCodeEventMonitor({ opencode, logger: noop, jitter: () => 0 });
  monitor.started = true; monitor.stopped = false;

  await monitor.handleFrame(serverConnected());

  assert.equal(monitor.activeReady, false);
  assert.equal(monitor.isMonitoring(), false);
  assert.equal(monitor.store.get('ses_1').state, STATES.UNKNOWN);
});
