'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { STATES, parseSseFrame, applyEvent, SessionStore } = require('../src/opencode/events');

const SESSION_KEYS = ['activeTool', 'lastActivityAt', 'pendingFormCount', 'pendingPermissionCount', 'sessionID', 'state'];

function ev(type, data = {}, extra = {}) {
  return { id: 'evt_1', created: 1_700_000_000_000, type, data, ...extra };
}

test('parseSseFrame supports data/event/id/retry and multiline data', () => {
  const parsed = parseSseFrame(
    [
      'event: session.status',
      'id: evt-42',
      'retry: 2500',
      'data: {"sessionID":"ses_1",',
      'data: "status":{"type":"busy"}}',
      ': ignored comment',
    ].join('\n'),
  );

  assert.equal(parsed.event, 'session.status');
  assert.equal(parsed.id, 'evt-42');
  assert.equal(parsed.retry, 2500);
  assert.deepEqual(parsed.data, { sessionID: 'ses_1', status: { type: 'busy' } });
  assert.equal(parsed.malformed, false);
});

test('parseSseFrame handles CRLF, unknown fields, empty data', () => {
  const parsed = parseSseFrame('event:x\r\nid:y\r\nunknown:z\r\ndata:\r\n');
  assert.equal(parsed.event, 'x');
  assert.equal(parsed.id, 'y');
  assert.equal(parsed.data, null);
  assert.equal(parsed.malformed, false);
});

test('parseSseFrame ignores comments/heartbeats and invalid retry', () => {
  assert.deepEqual(parseSseFrame(': heartbeat\n').heartbeat, true);
  assert.equal(parseSseFrame(': heartbeat').event, null);
  assert.equal(parseSseFrame(': heartbeat').data, null);
  assert.equal(parseSseFrame('\n'), null); // null for empty frame
  assert.equal(parseSseFrame(':x').comment, true);

  const badRetry = parseSseFrame('retry: nope\ndata: {"a":1}\n');
  assert.equal(badRetry.retry, null);
  assert.deepEqual(badRetry.data, { a: 1 });
});

test('parseSseFrame safe-handles malformed JSON without throwing', () => {
  const parsed = parseSseFrame('data: {not json}\n');
  assert.equal(parsed.malformed, true);
  assert.equal(parsed.data, null);
});

test('SessionStore keyed by sessionID; malformed/no-session events are no-ops', () => {
  const store = new SessionStore();
  store.apply(ev('session.created', { sessionID: 'ses_1', title: 'private prompt' }));
  store.apply(ev('session.execution.started', { sessionID: 'ses_2' }));
  store.apply(ev('session.status', { status: { type: 'busy' } })); // no session id
  store.apply({ type: 'session.status', data: { sessionID: 'ses_1', status: { type: 'busy' } } });

  assert.equal(store.size, 2);
  assert.deepEqual(store.list().map((s) => s.sessionID).sort(), ['ses_1', 'ses_2']);
  assert.deepEqual(Object.keys(store.get('ses_1')).sort(), SESSION_KEYS);
  assert.equal(JSON.stringify(store.list()).includes('private prompt'), false);
});

test('session state transitions: UNKNOWN -> LIVE -> THINKING -> IDLE', () => {
  let s = null;
  s = applyEvent(s, ev('session.created', { sessionID: 'ses_1' }));
  assert.equal(s.state, STATES.UNKNOWN); // session.created does not prove idle

  s = applyEvent(s, ev('session.execution.started', { sessionID: 'ses_1' }));
  assert.equal(s.state, STATES.LIVE);

  s = applyEvent(s, ev('session.status', { sessionID: 'ses_1', status: { type: 'busy' } }));
  assert.equal(s.state, STATES.LIVE); // no downgrade while execution active

  s = applyEvent(s, ev('session.tool.called', { sessionID: 'ses_1', id: 'call_1', input: {}, executed: true }));
  assert.equal(s.state, STATES.LIVE); // tool/execution running

  s = applyEvent(s, ev('session.message.content.updated', {
    sessionID: 'ses_1',
    messageID: 'msg_1',
    content: [{ type: 'tool', id: 'call_1', name: 'bash', state: { status: 'running', input: {}, metadata: {} }, time: { created: 1 } }],
  }));
  assert.equal(s.activeTool, 'bash');
  assert.equal(s.state, STATES.LIVE);

  s = applyEvent(s, ev('session.tool.success', { sessionID: 'ses_1', content: [{ type: 'text', text: 'secret output' }] }));
  assert.equal(s.activeTool, null);
  assert.equal(s.state, STATES.THINKING);

  s = applyEvent(s, ev('session.execution.succeeded', { sessionID: 'ses_1' }));
  assert.equal(s.state, STATES.IDLE);
});

test('busy with no active tool is THINKING; retry is not ERROR', () => {
  let s = applyEvent(null, ev('session.created', { sessionID: 'ses_1' }));
  s = applyEvent(s, ev('session.status', { sessionID: 'ses_1', status: { type: 'busy' } }));
  assert.equal(s.state, STATES.THINKING);

  s = applyEvent(s, ev('session.status', { sessionID: 'ses_1', status: { type: 'retry', attempt: 1, message: 'rate limit', next: 2 } }));
  assert.equal(s.state, STATES.THINKING); // retry message not stored

  s = applyEvent(s, ev('session.reasoning.delta', { sessionID: 'ses_1', delta: 'private reasoning' }));
  assert.equal(s.state, STATES.THINKING);
  assert.equal(JSON.stringify(s).includes('private reasoning'), false);
});

test('ERROR vs CANCELLED/INTERRUPTED; tool failure is ERROR; idle clears', () => {
  const base = ev('session.execution.started', { sessionID: 'ses_1' });

  assert.equal(applyEvent(applyEvent(null, base), ev('session.execution.failed', { sessionID: 'ses_1' })).state, STATES.ERROR);
  assert.equal(applyEvent(applyEvent(null, base), ev('session.step.failed', { sessionID: 'ses_1' })).state, STATES.ERROR);
  assert.equal(applyEvent(applyEvent(null, base), ev('session.tool.failed', { sessionID: 'ses_1' })).state, STATES.ERROR);

  const interrupted = applyEvent(applyEvent(null, base), ev('session.execution.interrupted', { sessionID: 'ses_1' }));
  assert.equal(interrupted.state, STATES.CANCELLED);
  assert.notEqual(interrupted.state, STATES.ERROR);
  assert.equal(interrupted.activeTool, null);

  const idle = applyEvent(interrupted, ev('session.idle', { sessionID: 'ses_1' }));
  assert.equal(idle.state, STATES.IDLE);
});

test('permission pending: WAITING priority and clearing', () => {
  let s = applyEvent(null, ev('session.execution.started', { sessionID: 'ses_1' }));
  s = applyEvent(s, ev('session.tool.called', { sessionID: 'ses_1', id: 'call_1', input: {}, executed: true }));
  s = applyEvent(s, ev('session.message.content.updated', {
    sessionID: 'ses_1',
    messageID: 'msg_1',
    content: [{ type: 'tool', id: 'call_1', name: 'edit', state: { status: 'running', input: {}, metadata: {} }, time: { created: 1 } }],
  }));
  assert.equal(s.state, STATES.LIVE);

  s = applyEvent(s, ev('permission.asked', { sessionID: 'ses_1', id: 'perm_1', action: 'edit', resources: ['x'], message: 'secret', metadata: { token: 'secret' } }));
  assert.equal(s.state, STATES.WAITING);
  assert.equal(s.pendingPermissionCount, 1);
  assert.equal(s.activeTool, 'edit'); // waiting wins but active tool retained
  assert.equal(JSON.stringify(s).includes('secret'), false);

  s = applyEvent(s, ev('permission.asked', { sessionID: 'ses_1', id: 'perm_2' }));
  assert.equal(s.pendingPermissionCount, 2);

  s = applyEvent(s, ev('permission.replied', { sessionID: 'ses_1', id: 'perm_1', decision: 'once' }));
  assert.equal(s.pendingPermissionCount, 1);
  assert.equal(s.state, STATES.WAITING);

  s = applyEvent(s, ev('permission.replied', { sessionID: 'ses_1', id: 'perm_2', decision: 'reject' }));
  assert.equal(s.pendingPermissionCount, 0);
  assert.notEqual(s.state, STATES.WAITING);
  assert.equal(s.activeTool, 'edit');
});

test('form pending and clearing; status priority not claiming prompts', () => {
  let s = applyEvent(null, ev('session.execution.started', { sessionID: 'ses_1' }));
  s = applyEvent(s, ev('form.created', { sessionID: 'ses_1', id: 'form_1', prompt: 'what now?', fields: [] }));
  assert.equal(s.state, STATES.WAITING);
  assert.equal(s.pendingFormCount, 1);
  assert.equal(JSON.stringify(s).includes('what now'), false);

  s = applyEvent(s, ev('form.replied', { sessionID: 'ses_1', id: 'form_1', reply: 'secret' }));
  assert.equal(s.pendingFormCount, 0);
  assert.notEqual(s.state, STATES.WAITING);
  assert.equal(JSON.stringify(s).includes('secret'), false);

  s = applyEvent(s, ev('form.created', { sessionID: 'ses_1', id: 'form_2' }));
  s = applyEvent(s, ev('form.cancelled', { sessionID: 'ses_1', id: 'form_2' }));
  assert.equal(s.pendingFormCount, 0);
  assert.notEqual(s.state, STATES.WAITING);
});

test('session.deleted removes only that session; unknown events are safe no-ops on state', () => {
  const store = new SessionStore();
  store.apply(ev('session.created', { sessionID: 'ses_1' }));
  store.apply(ev('session.created', { sessionID: 'ses_2' }));

  store.apply(ev('session.deleted', { sessionID: 'ses_1' }));
  assert.equal(store.get('ses_1'), null);
  assert.equal(store.size, 1);

  const before = store.get('ses_2');
  store.apply(ev('session.unknown.future', { sessionID: 'ses_2', message: 'x', content: 'y' }));
  assert.equal(store.get('ses_2').state, before.state);
});

test('PRIVACY: no prompts, user messages, reasoning, raw tool output, or secrets in metadata', () => {
  const secret = 'SUPER_SECRET_TOKEN_ABCDEF';
  const store = new SessionStore();
  store.apply(ev('session.created', { sessionID: 'ses_1', title: `prompt ${secret}`, metadata: { token: secret } }));
  store.apply(ev('session.text.delta', { sessionID: 'ses_1', delta: `user text ${secret}`, text: `msg ${secret}` }));
  store.apply(ev('session.reasoning.delta', { sessionID: 'ses_1', delta: `reasoning ${secret}`, reasoning: `chain ${secret}` }));
  store.apply(ev('session.tool.called', { sessionID: 'ses_1', name: 'bash', input: { command: secret, prompt: secret }, output: secret, content: [{ type: 'text', text: secret }] }));
  store.apply(ev('session.tool.success', { sessionID: 'ses_1', content: [{ type: 'text', text: `raw ${secret}` }], output: secret }));
  store.apply(ev('permission.asked', { sessionID: 'ses_1', id: 'perm_1', action: 'x', resources: [secret], message: secret, metadata: { secret } }));

  const session = store.get('ses_1');
  assert.deepEqual(Object.keys(session).sort(), SESSION_KEYS);
  const blob = JSON.stringify(session);
  assert.equal(blob.includes(secret), false);
  for (const forbidden of ['prompt', 'title', 'message', 'reasoning', 'delta', 'content', 'output', 'input', 'resources', 'metadata', 'rawToolOutput', 'text']) {
    assert.equal(forbidden in session, false, `must not store ${forbidden}`);
  }
  assert.equal(session.activeTool, null); // tool finished; name not retained after completion
});
