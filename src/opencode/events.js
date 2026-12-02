'use strict';

const { redact } = require('../lib/redaction');

// Phase 1: pure SSE parsing + reduction. No network, no Discord, no task control.

const STATES = Object.freeze({
  LIVE: 'LIVE',
  THINKING: 'THINKING',
  WAITING: 'WAITING',
  IDLE: 'IDLE',
  UNKNOWN: 'UNKNOWN',
  ERROR: 'ERROR',
  CANCELLED: 'CANCELLED',
});

function parseSseFrame(frame) {
  const lines = String(frame ?? '').replace(/\r\n?/g, '\n').split('\n');
  let event = null;
  let id = null;
  let retry = null;
  let sawField = false;
  let sawData = false;
  let comment = false;
  const dataLines = [];

  for (const line of lines) {
    if (line.length === 0) continue;
    if (line.charCodeAt(0) === 58) {
      comment = true; // ':' comment / heartbeat
      continue;
    }

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    switch (field) {
      case 'data':
        dataLines.push(value);
        sawData = true;
        sawField = true;
        break;
      case 'event':
        event = value;
        sawField = true;
        break;
      case 'id':
        id = value;
        sawField = true;
        break;
      case 'retry':
        if (/^\d+$/.test(value)) retry = Number(value);
        sawField = true;
        break;
      default:
        // Unknown SSE fields are ignored per SSE semantics.
        break;
    }
  }

  if (!sawField) {
    return comment
      ? { event: null, id: null, retry: null, data: null, malformed: false, comment: true, heartbeat: true }
      : null;
  }

  let data = null;
  let malformed = false;
  if (sawData) {
    const raw = dataLines.join('\n');
    if (raw.trim() === '') {
      data = null;
    } else {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
        malformed = true;
      }
    }
  }

  return { event, id, retry, data, malformed, comment };
}

function safeSessionID(value) {
  const id = String(value ?? '').trim();
  return id.length > 0 ? id.slice(0, 128) : null;
}

function safeToolName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80);
  return name.length > 0 ? name : null;
}

function eventType(event) {
  return String(event?.type ?? event?.event ?? event?.data?.type ?? '');
}

function eventData(event) {
  const data = event?.data && typeof event.data === 'object' ? event.data : null;
  if (!data) return {};
  // SSE parse output wraps the native OpenCode event: event.data = {id,created,type,data:{...}}.
  if (data.data && typeof data.data === 'object' && ('type' in data || 'created' in data || 'id' in data)) {
    return data.data;
  }
  return data;
}

function extractSessionID(event) {
  const data = eventData(event);
  const candidates = [
    data.sessionID,
    data.sessionId,
    event?.sessionID,
    event?.sessionId,
    data.session?.id,
  ];
  for (const value of candidates) {
    const id = safeSessionID(value);
    if (id) return id;
  }
  if (eventType(event).startsWith('session.')) {
    return safeSessionID(data.id);
  }
  return null;
}

function eventTimestamp(event) {
  const data = eventData(event);
  const created =
    event?.created ??
    event?.time?.created ??
    event?.data?.created ??
    data.created ??
    data.time?.created;
  return typeof created === 'number' && Number.isFinite(created) ? created : Date.now();
}

function blankSession(sessionID) {
  return {
    sessionID,
    state: STATES.UNKNOWN,
    activeTool: null,
    pendingPermissionCount: null,
    pendingFormCount: null,
    lastActivityAt: null,
  };
}

function cloneSession(session) {
  return {
    sessionID: session.sessionID,
    state: session.state,
    activeTool: session.activeTool,
    pendingPermissionCount: session.pendingPermissionCount,
    pendingFormCount: session.pendingFormCount,
    lastActivityAt: session.lastActivityAt,
  };
}

function isWaiting(session) {
  return session.pendingPermissionCount > 0 || session.pendingFormCount > 0;
}

function applyPending(session, at) {
  const out = cloneSession(session);
  if (isWaiting(out) && out.state !== STATES.ERROR && out.state !== STATES.CANCELLED) {
    out.state = STATES.WAITING;
  }
  out.lastActivityAt = at;
  return out;
}

function clearTerminal(session, state, at) {
  return applyPending(
    {
      sessionID: session.sessionID,
      state,
      activeTool: null,
      pendingPermissionCount: session.pendingPermissionCount ?? null,
      pendingFormCount: session.pendingFormCount ?? null,
      lastActivityAt: at,
    },
    at,
  );
}

function setBase(session, patch, at) {
  return applyPending({ ...cloneSession(session), ...patch }, at);
}

function decrement(count) {
  return typeof count === 'number' ? Math.max(0, count - 1) : null;
}

function busyState(session) {
  return session.activeTool || session.state === STATES.LIVE ? STATES.LIVE : STATES.THINKING;
}

function activeToolName(data) {
  const direct = safeToolName(data.name ?? data.native?.name);
  if (direct) return direct;
  // OpenCode v2.4.3 tool name is carried in session.message.content.updated content (Session.Message.Assistant.Tool.name).
  const items = Array.isArray(data.content) ? data.content : [];
  for (const item of items) {
    if (item?.state?.status === 'completed' || item?.state?.status === 'error') continue;
    const name = safeToolName(item?.name);
    if (name) return name;
  }
  return null;
}

function restoreAfterClear(session, at) {
  const out = cloneSession(session);
  if (isWaiting(out)) {
    out.state = STATES.WAITING;
  } else if (out.activeTool) {
    out.state = STATES.LIVE;
  } else if (out.state === STATES.WAITING) {
    out.state = STATES.UNKNOWN;
  }
  out.lastActivityAt = at;
  return out;
}

function applyEvent(previous, event) {
  const sessionID = extractSessionID(event);
  if (!sessionID) return previous ? cloneSession(previous) : null;

  const type = eventType(event);
  const data = eventData(event);
  const at = eventTimestamp(event);

  if (type === 'session.deleted') {
    return null;
  }

  const base = previous ? cloneSession(previous) : blankSession(sessionID);
  base.sessionID = sessionID;

  switch (type) {
    case 'session.created':
    case 'session.agent.selected':
    case 'session.model.selected':
    case 'session.renamed':
    case 'session.moved':
    case 'session.metadata.updated':
      return setBase(base, {}, at);

    case 'session.execution.started':
    case 'session.shell.started':
      return setBase(base, { state: STATES.LIVE }, at);

    case 'session.execution.succeeded':
    // (no session.execution.completed in OpenCode v2.4.3 schema)
      return clearTerminal(base, STATES.IDLE, at);

    case 'session.execution.failed':
    case 'session.step.failed':
    case 'session.compaction.failed':
      return clearTerminal(base, STATES.ERROR, at);

    case 'session.execution.interrupted':
      return clearTerminal(base, STATES.CANCELLED, at);

    case 'session.idle':
      return setBase(base, { state: STATES.IDLE, activeTool: null }, at);

    case 'session.status': {
      const status = data.status;
      const statusType = typeof status === 'string' ? status : status?.type;
      if (statusType === 'idle') return setBase(base, { state: STATES.IDLE, activeTool: null }, at);
      if (statusType === 'retry') return setBase(base, { state: busyState(base) }, at);
      if (statusType === 'busy') {
        return setBase(base, { state: busyState(base) }, at);
      }
      return setBase(base, {}, at);
    }

    case 'session.message.content.updated': {
      const activeTool = activeToolName(data) ?? base.activeTool;
      return setBase(base, { activeTool, state: activeTool ? STATES.LIVE : base.state }, at);
    }

    case 'session.step.started':
    case 'session.step.first-token':
    case 'session.step.streamed':
    case 'session.step.ended':
    case 'session.text.started':
    case 'session.text.delta':
    case 'session.text.ended':
    case 'session.reasoning.started':
    case 'session.reasoning.delta':
    case 'session.reasoning.ended':
      return setBase(base, { state: busyState(base) }, at);

    case 'session.tool.input.started':
    case 'session.tool.input.delta':
    case 'session.tool.input.ended':
    case 'session.tool.called':
    case 'session.tool.progress': {
      const activeTool = activeToolName(data) ?? base.activeTool;
      return setBase(base, { state: STATES.LIVE, activeTool }, at);
    }

    case 'session.tool.success':
    case 'session.shell.ended': {
      const activeTool = null;
      const state =
        base.state === STATES.ERROR || base.state === STATES.CANCELLED
          ? base.state
          : STATES.THINKING;
      return setBase(base, { activeTool, state }, at);
    }

    case 'session.tool.failed':
      return clearTerminal(base, STATES.ERROR, at);

    case 'permission.asked':
      return setBase(
        base,
        { pendingPermissionCount: (base.pendingPermissionCount ?? 0) + 1, state: STATES.WAITING },
        at,
      );

    case 'permission.replied':
      return restoreAfterClear(
        { ...base, pendingPermissionCount: decrement(base.pendingPermissionCount) },
        at,
      );

    case 'form.created':
      return setBase(base, { pendingFormCount: (base.pendingFormCount ?? 0) + 1, state: STATES.WAITING }, at);

    case 'form.replied':
    case 'form.cancelled':
      return restoreAfterClear({ ...base, pendingFormCount: decrement(base.pendingFormCount) }, at);

    default:
      return previous ? cloneSession(previous) : null; // unknown events are safe no-ops
  }
}

class SessionStore {
  constructor() {
    this.sessions = new Map();
  }

  get size() {
    return this.sessions.size;
  }

  get(sessionID) {
    const session = this.sessions.get(safeSessionID(sessionID));
    return session ? cloneSession(session) : null;
  }

  list() {
    return [...this.sessions.values()].map(cloneSession);
  }

  apply(event) {
    const sessionID = extractSessionID(event);
    if (!sessionID) return null;

    if (eventType(event) === 'session.deleted') {
      this.sessions.delete(sessionID);
      return null;
    }

    const next = applyEvent(this.sessions.get(sessionID) ?? null, event);
    if (next) this.sessions.set(sessionID, next);
    return next ? cloneSession(next) : null;
  }

  applyApiPending(sessionID, { pendingPermissionCount = null, pendingFormCount = null } = {}) {
    const id = safeSessionID(sessionID);
    const current = id ? this.sessions.get(id) : null;
    if (!id || !current) return null;

    let next = {
      ...current,
      pendingPermissionCount,
      pendingFormCount,
    };
    next = applyPending(next, Date.now());
    if (pendingPermissionCount === null || pendingFormCount === null) {
      next.state = STATES.UNKNOWN; // authoritative pending-list API unavailable
    }
    this.sessions.set(id, next);
    return cloneSession(next);
  }

  clear() {
    this.sessions.clear();
  }
}

const NOOP_LOGGER = { debug() {}, info() {}, warn() {}, error() {} };

class OpenCodeEventMonitor {
  constructor({
    opencode,
    logger = NOOP_LOGGER,
    store = new SessionStore(),
    backoffBaseMs = 500,
    maxBackoffMs = 30_000,
    jitter = Math.random,
  } = {}) {
    if (!opencode) throw new Error('OpenCode client is required.');
    this.opencode = opencode;
    this.logger = logger;
    this.store = store;
    this.backoffBaseMs = backoffBaseMs;
    this.maxBackoffMs = maxBackoffMs;
    this.jitter = jitter;
    this.started = false;
    this.stopped = true;
    this.sseConnected = false;
    this.apiReady = false;
    this.sessionListReady = false;
    this.activeReady = false;
    this.lastResyncAt = null;
    this.attempt = 0;
    this.retryMs = null;
    this.controller = null;
    this.sleepTimer = null;
    this.sleepResolve = null;
    this.current = null;
    this.resyncPromise = null;
  }

  isMonitoring() {
    return (
      this.started &&
      !this.stopped &&
      this.sseConnected &&
      this.apiReady &&
      this.sessionListReady &&
      this.activeReady
    );
  }

  start() {
    if (this.started) return this;
    this.started = true;
    this.stopped = false;
    this.current = this.run().catch(() => {});
    return this;
  }

  async stop() {
    this.stopped = true;
    this.sseConnected = false;
    this.apiReady = false;
    this.sessionListReady = false;
    this.activeReady = false;
    this.controller?.abort();
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    this.sleepResolve?.();
    this.sleepResolve = null;
    await this.current?.catch(() => {});
    this.started = false;
    this.current = null;
  }

  async run() {
    while (!this.stopped) {
      const controller = new AbortController();
      this.controller = controller;
      try {
        await this.opencode.streamEvents({
          signal: controller.signal,
          onFrame: (frame) => this.handleFrame(frame),
        });
      } catch (error) {
        if (!this.stopped) this.safeWarn('OpenCode event stream disconnected', error);
      } finally {
        this.sseConnected = false;
        this.controller = null;
      }

      if (this.stopped) break;
      this.attempt += 1;
      await this.wait(this.backoff(this.attempt - 1));
    }
  }

  async handleFrame(frame) {
    try {
      const parsed = parseSseFrame(frame);
      if (!parsed) return;
      if (typeof parsed.retry === 'number' && Number.isFinite(parsed.retry)) {
        this.retryMs = Math.max(0, Math.min(parsed.retry, this.maxBackoffMs));
      }

      const type = parsed.event ?? parsed.data?.type ?? null;
      if (type === 'server.connected') {
        this.sseConnected = true;
        this.attempt = 0;
        await this.resync();
        return;
      }

      this.store.apply(parsed);
    } catch (error) {
      this.safeWarn('OpenCode event ignored', error);
    }
  }

  async resync() {
    if (this.resyncPromise) return this.resyncPromise;
    this.resyncPromise = this.performResync().finally(() => {
      this.resyncPromise = null;
    });
    return this.resyncPromise;
  }

  async performResync() {
    const listAll =
      typeof this.opencode.listAllSessions === 'function'
        ? (...args) => this.opencode.listAllSessions(...args)
        : (...args) => this.opencode.listSessions(...args);

    const [info, active, sessions] = await Promise.allSettled([
      this.opencode.health(),
      this.opencode.getActiveSessionIDs(),
      listAll({ limit: 50, order: 'desc', maxPages: 4, maxSessions: 200 }),
    ]);

    const infoOk = info.status === 'fulfilled';
    const activeOk = active.status === 'fulfilled' && active.value instanceof Set;
    const sessionsOk = sessions.status === 'fulfilled' && Array.isArray(sessions.value);

    const activeIDs = activeOk ? active.value : null;
    const rows = sessionsOk ? sessions.value : [];

    if (!sessionsOk) {
      this.apiReady = infoOk;
      this.sessionListReady = false;
      this.activeReady = activeOk;
      this.markUnknown();
      this.lastResyncAt = Date.now();
      return this.store.list();
    }

    const ids = new Set(
      rows.map((session) => String(session?.id ?? session?.sessionID ?? '')).filter(Boolean),
    );

    // Bounded fan-out; per-session pending-list failures become UNKNOWN, not cleared counts.
    const pending = await Promise.all(
      rows.map(async (session) => {
        const sessionID = String(session?.id ?? session?.sessionID ?? '');
        if (!sessionID) return null;
        const [permission, form] = await Promise.allSettled([
          Promise.resolve().then(() => this.opencode.listPermissions(sessionID)),
          Promise.resolve().then(() => this.opencode.listForms(sessionID)),
        ]);
        return {
          sessionID,
          pendingPermissionCount:
            permission.status === 'fulfilled' && Array.isArray(permission.value) ? permission.value.length : null,
          pendingFormCount: form.status === 'fulfilled' && Array.isArray(form.value) ? form.value.length : null,
        };
      }),
    );

    const temp = new SessionStore();
    for (const session of rows) {
      const sessionID = String(session?.id ?? session?.sessionID ?? '');
      if (!sessionID || !ids.has(sessionID)) continue;
      temp.apply({ type: 'session.created', data: { sessionID } });
    }

    if (activeOk) {
      for (const sessionID of activeIDs) {
        const id = String(sessionID || '');
        if (id && ids.has(id)) temp.apply({ type: 'session.execution.started', data: { sessionID: id } });
      }
    }

    for (const item of pending) {
      if (!item) continue;
      temp.applyApiPending(item.sessionID, item);
    }

    this.store = temp;
    this.apiReady = infoOk;
    this.sessionListReady = true;
    this.activeReady = activeOk;
    this.lastResyncAt = Date.now();
    return this.store.list();
  }

  markUnknown() {
    for (const [sessionID, session] of this.store.sessions) {
      this.store.sessions.set(sessionID, {
        ...session,
        state: STATES.UNKNOWN,
        pendingPermissionCount: null,
        pendingFormCount: null,
      });
    }
  }

  backoff(attempt) {
    const base = Math.max(0, this.retryMs ?? this.backoffBaseMs);
    const exponential = Math.min(this.maxBackoffMs, base * 2 ** Math.max(0, attempt));
    const jitterMs = exponential * 0.25 * this.jitter();
    return Math.max(0, Math.min(this.maxBackoffMs, Math.floor(exponential + jitterMs)));
  }

  wait(ms) {
    return new Promise((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.sleepResolve = null;
        resolve();
      }, Math.max(0, ms));
      this.sleepTimer.unref?.();
    });
  }

  safeWarn(message, error) {
    const text = redact(String(error?.message ?? error ?? 'unknown')).slice(0, 200);
    this.logger?.warn?.(message, { error: text });
  }
}

module.exports = {
  STATES,
  parseSseFrame,
  applyEvent,
  SessionStore,
  OpenCodeEventMonitor,
};
