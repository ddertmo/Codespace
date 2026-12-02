'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const { addSecret, redact } = require('../lib/redaction');

const execFileAsync = promisify(execFile);

function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:') return false;
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function locationQuery(directory) {
  const params = new URLSearchParams({ 'location[directory]': directory });
  return params.toString();
}

function splitSseFrames(buffer) {
  const frames = [];
  let rest = buffer;
  const boundary = /\r\n\r\n|\n\n|\r\r/;
  let match;
  while ((match = boundary.exec(rest)) !== null) {
    frames.push(rest.slice(0, match.index));
    rest = rest.slice(match.index + match[0].length);
  }
  return { frames, rest };
}

function parseModelRef(value) {
  if (!value) return null;
  const [providerID, rest] = value.split('/');
  if (!providerID || !rest) return null;
  const [id, variant] = rest.split('#');
  if (!id) return null;
  return variant ? { providerID, id, variant } : { providerID, id };
}

function isRateLimited(model) {
  const status = String(model?.status ?? '').toLowerCase();
  return (
    model?.rateLimited === true ||
    model?.rate_limited === true ||
    model?.rateLimit?.remaining === 0 ||
    status === 'rate-limited' ||
    status === 'rate_limited' ||
    status === 'rate limited' ||
    status === 'limited'
  );
}

function isUsableModel(model) {
  if (!model) return false;
  if (model.type !== 'chat') return false;
  if (model.enabled === false) return false;
  if (model.status && model.status !== 'active') return false;
  if (model.capabilities?.tools === false) return false;
  if (isRateLimited(model)) return false;
  return Boolean(model.providerID && (model.id || model.modelID));
}

function isFreeModel(model) {
  const costs = Array.isArray(model?.cost) ? model.cost : [];
  if (costs.length === 0) return false;
  return costs.every(
    (cost) =>
      Number(cost?.input ?? 0) === 0 &&
      Number(cost?.output ?? 0) === 0 &&
      Number(cost?.cache?.read ?? 0) === 0 &&
      Number(cost?.cache?.write ?? 0) === 0,
  );
}

function numberOrInfinity(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

function bySmallestTokenFootprint(a, b) {
  const freeDiff = Number(isFreeModel(b)) - Number(isFreeModel(a));
  if (freeDiff !== 0) return freeDiff;
  const contextDiff = numberOrInfinity(a.limit?.context) - numberOrInfinity(b.limit?.context);
  if (contextDiff !== 0) return contextDiff;
  return numberOrInfinity(a.limit?.output) - numberOrInfinity(b.limit?.output);
}

function modelId(model) {
  return model.id || model.modelID;
}

class OpenCodeClient {
  constructor(options) {
    this.options = options;
    this.service = null;
    this.servicePromise = null;
    this.logger = options.logger;
  }

  invalidateService() {
    this.service = null;
    this.servicePromise = null;
  }

  async getService() {
    if (this.service) return this.service;
    if (!this.servicePromise) {
      this.servicePromise = this.discoverService().catch((error) => {
        this.servicePromise = null;
        throw error;
      });
    }
    this.service = await this.servicePromise;
    return this.service;
  }

  async discoverService() {
    let url = this.options.url;
    let password = this.options.password;

    if (!url) {
      const candidates = [
        process.env.OPENCODE_BIN,
        'opencode',
        path.join(os.homedir(), '.opencode', 'bin', 'opencode'),
      ].filter(Boolean);

      for (const binary of candidates) {
        try {
          const { stdout } = await execFileAsync(binary, ['service', 'status'], {
            timeout: 5_000,
            windowsHide: true,
            maxBuffer: 64 * 1024,
          });
          const match = stdout.match(/https?:\/\/[^\s]+/);
          if (match) {
            url = match[0].replace(/[),.;]+$/, '');
            break;
          }
        } catch (error) {
          // The service may not be running. Try the next candidate, then fall
          // back to the conventional local address below so the error the user
          // sees is actionable.
          this.logger?.debug('Could not query OpenCode service status', {
            binary,
            error: error.message,
          });
        }
      }
    }

    if (!password) {
      try {
        const raw = fs.readFileSync(this.options.serviceFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (typeof parsed.password === 'string' && parsed.password.length > 0) {
          password = parsed.password;
        }
      } catch (error) {
        this.logger?.debug('Could not read OpenCode service file', {
          error: error.message,
        });
      }
    }

    if (!url) url = 'http://127.0.0.1:49374';

    if (!isLoopbackUrl(url)) {
      throw new Error(
        'Refusing to use a non-loopback OpenCode URL. The bot only talks to the local OpenCode service.',
      );
    }

    if (!password) {
      throw new Error(
        'Could not read the OpenCode service password. Start OpenCode once so ' +
          '~/.config/opencode/service.json exists, or set OPENCODE_PASSWORD.',
      );
    }

    addSecret(password);
    const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
    addSecret(auth);
    addSecret(auth.slice('Basic '.length));

    this.logger?.debug('Connected to local OpenCode service', { url });

    return {
      url: url.replace(/\/+$/, ''),
      auth,
    };
  }

  async request(method, path, options = {}) {
    const {
      body,
      timeoutMs = 30_000,
      signal,
      retry = method === 'GET' || method === 'HEAD',
    } = options;

    let lastError;

    for (let attempt = 0; attempt < (retry ? 2 : 1); attempt += 1) {
      const service = await this.getService();
      const timeoutController = new AbortController();
      const timeout = setTimeout(
        () => timeoutController.abort(new Error('OpenCode request timed out')),
        timeoutMs,
      );
      timeout.unref?.();

      const signals = [timeoutController.signal];
      if (signal) signals.push(signal);
      const combinedSignal =
        typeof AbortSignal.any === 'function'
          ? AbortSignal.any(signals)
          : timeoutController.signal;

      try {
        const headers = { Authorization: service.auth, Accept: 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';

        const response = await fetch(`${service.url}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: combinedSignal,
        });

        if (response.status === 204) return null;

        const text = await response.text();

        if (!response.ok) {
          if (response.status === 401) {
            this.invalidateService();
            throw new Error('OpenCode rejected the local service credentials (401).');
          }
          throw new Error(
            `OpenCode API ${method} ${path} failed (${response.status}): ${redact(text).slice(0, 800)}`,
          );
        }

        if (!text) return null;
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      } catch (error) {
        lastError = error;
        const isNetworkError =
          error?.name === 'TypeError' ||
          error?.name === 'AbortError' ||
          /fetch failed|ECONNREFUSED|socket/i.test(error?.message || '');

        if (isNetworkError) this.invalidateService();

        if (!retry || attempt > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError ?? new Error('OpenCode request failed.');
  }

  async health() {
    return this.request('GET', '/api/info', { timeoutMs: 3_000, retry: false });
  }

  async resolveModel(directory) {
    const configured = parseModelRef(this.options.model);
    const query = locationQuery(directory);
    const models = await this.request('GET', `/api/model?${query}`, { timeoutMs: 10_000 });
    const list = Array.isArray(models?.data) ? models.data : [];

    if (configured) {
      const match = list.find(
        (model) => model.providerID === configured.providerID && modelId(model) === configured.id,
      );

      if (!match) {
        throw new Error(
          `Configured OpenCode model ${configured.providerID}/${configured.id} is not available.`,
        );
      }

      if (!isUsableModel(match)) {
        throw new Error(
          `Configured OpenCode model ${configured.providerID}/${configured.id} is not active, cannot use tools, or is rate-limited.`,
        );
      }

      return {
        providerID: match.providerID,
        id: modelId(match),
        variant: configured.variant,
      };
    }

    // Prefer free, small-context, small-output models. OpenCode's current list
    // has no per-model remaining-rate-limit field; active + not rate-limited is
    // the strongest check the local API exposes.
    const chosen = list.filter(isUsableModel).sort(bySmallestTokenFootprint)[0];

    if (!chosen) {
      throw new Error('No usable OpenCode model is configured in this Codespace.');
    }

    return {
      providerID: chosen.providerID,
      id: modelId(chosen),
      variant: chosen.variants?.some((variant) => variant.id === 'low') ? 'low' : undefined,
    };
  }

  async createSession({ title, directory, agent, model }) {
    const body = {
      title,
      location: { directory },
      agent,
    };
    if (model) body.model = model;
    const response = await this.request('POST', '/api/session', { body, timeoutMs: 20_000 });
    return response?.data;
  }

  async sendPrompt(sessionID, text) {
    const response = await this.request(
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/prompt`,
      { body: { text }, timeoutMs: 30_000 },
    );
    return response?.data;
  }

  async getSession(sessionID) {
    const response = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}`,
      { timeoutMs: 10_000 },
    );
    return response?.data;
  }

  async getMessages(sessionID, { type, order = 'desc', limit = 50 } = {}) {
    const params = new URLSearchParams({ order, limit: String(limit) });
    if (type) params.set('type', type);
    const response = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}/message?${params.toString()}`,
      { timeoutMs: 15_000 },
    );
    return Array.isArray(response?.data) ? response.data : [];
  }

  async getActiveSessionIDs() {
    const response = await this.request('GET', '/api/session/active', { timeoutMs: 10_000 });
    const data = response?.data ?? {};
    return new Set(
      Object.entries(data)
        .filter(([, state]) => state?.type === 'running')
        .map(([id]) => id),
    );
  }

  async listSessionsPage({ limit = 50, order = 'desc', cursor = null } = {}) {
    const safeLimit = Math.max(1, Math.min(50, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 50));
    const params = new URLSearchParams({ order: String(order), limit: String(safeLimit) });
    if (cursor) params.set('cursor', String(cursor));
    const response = await this.request('GET', `/api/session?${params.toString()}`, { timeoutMs: 10_000 });
    return {
      sessions: Array.isArray(response?.data) ? response.data : [],
      cursor: {
        next: typeof response?.cursor?.next === 'string' ? response.cursor.next : null,
        previous: typeof response?.cursor?.previous === 'string' ? response.cursor.previous : null,
      },
    };
  }

  async listSessions({ limit = 50, order = 'desc' } = {}) {
    const page = await this.listSessionsPage({ limit, order });
    return page.sessions;
  }

  async listAllSessions({ limit = 50, order = 'desc', maxPages = 4, maxSessions = 200 } = {}) {
    const safeMaxPages = Math.max(1, Math.min(20, Number.isFinite(Number(maxPages)) ? Math.floor(Number(maxPages)) : 4));
    const safeMaxSessions = Math.max(
    1,
    Math.min(1_000, Number.isFinite(Number(maxSessions)) ? Math.floor(Number(maxSessions)) : 200),
  );
    const sessions = [];
    const seenCursors = new Set();
    let cursor = null;

    for (let page = 0; page < safeMaxPages && sessions.length < safeMaxSessions; page += 1) {
      const result = await this.listSessionsPage({ limit, order, cursor });
      sessions.push(...result.sessions);
      if (sessions.length >= safeMaxSessions) break;

      const next = result.cursor?.next ?? null;
      if (!next || seenCursors.has(next)) break;
      seenCursors.add(next);
      cursor = next;
    }

    return sessions.slice(0, safeMaxSessions);
  }

  async streamEvents({ onFrame, signal } = {}) {
    const service = await this.getService();
    let response;
    try {
      response = await fetch(`${service.url}/api/event`, {
        method: 'GET',
        headers: { Authorization: service.auth, Accept: 'text/event-stream' },
        signal,
      });
    } catch (error) {
      if (!signal?.aborted) {
        throw new Error(`OpenCode event stream failed: ${redact(error?.message || 'fetch failed').slice(0, 200)}`);
      }
      return;
    }

    if (!response.ok) {
      if (response.status === 401) this.invalidateService();
      throw new Error(`OpenCode event stream failed (${response.status}).`);
    }
    if (!response.body) throw new Error('OpenCode event stream has no body.');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal?.aborted) break;

        buffer += decoder.decode(value, { stream: true });
        const { frames, rest } = splitSseFrames(buffer);
        buffer = rest;
        for (const frame of frames) {
          if (frame.trim()) await onFrame?.(frame);
        }
      }

      buffer += decoder.decode();
      const { frames } = splitSseFrames(buffer);
      for (const frame of frames) {
        if (frame.trim()) await onFrame?.(frame);
      }
      if (!signal?.aborted && buffer.trim() && splitSseFrames(buffer).frames.length === 0) {
        await onFrame?.(buffer);
      }
    } finally {
      try {
        if (signal?.aborted) await reader.cancel().catch(() => {});
        reader.releaseLock();
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  async listPermissions(sessionID) {
    const response = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}/permission`,
      { timeoutMs: 10_000 },
    );
    return Array.isArray(response?.data) ? response.data : [];
  }

  async listForms(sessionID) {
    const response = await this.request(
      'GET',
      `/api/session/${encodeURIComponent(sessionID)}/form`,
      { timeoutMs: 10_000 },
    );
    return Array.isArray(response?.data) ? response.data : [];
  }

  async replyPermission(sessionID, requestID, decision, message) {
    const body = { decision };
    if (message) body.message = message;
    await this.request(
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
      { body, timeoutMs: 10_000 },
    );
  }

  async interrupt(sessionID) {
    return this.request(
      'POST',
      `/api/session/${encodeURIComponent(sessionID)}/interrupt`,
      { timeoutMs: 10_000 },
    );
  }
}

module.exports = { OpenCodeClient, isLoopbackUrl, parseModelRef };
