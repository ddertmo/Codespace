'use strict';

const { addSecret, redact } = require('./redaction');

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

function isDiscordWebhookUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    if (!DISCORD_WEBHOOK_HOSTS.has(url.hostname.toLowerCase())) return false;
    return url.pathname.startsWith('/api/webhooks/');
  } catch {
    return false;
  }
}

class WebhookNotifier {
  constructor({ url, logger, username = 'MOD Watchdog' }) {
    this.url = url;
    this.logger = logger;
    this.username = username;
    this.enabled = Boolean(url);
    this.lastSent = new Map();

    if (url) addSecret(url);
  }

  #webhookRoute() {
    const parsed = new URL(this.url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    // ["api", "webhooks", id, token]
    if (parts.length < 4) throw new Error('Invalid Discord webhook URL.');
    return {
      base: `${parsed.origin}/api/webhooks/${parts[2]}/${parts[3]}`,
      origin: parsed.origin,
      id: parts[2],
      token: parts[3],
    };
  }

  #withComponents(path, components) {
    if (!Array.isArray(components) || components.length === 0) return path;
    // Discord ignores components on incoming webhooks unless this flag is set.
    const separator = path.includes('?') ? '&' : '?';
    return `${path}${separator}with_components=true`;
  }

  async #request({ method, path = '', body, timeoutMs = 10_000 }) {
    const route = this.#webhookRoute();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    try {
      const response = await fetch(`${route.base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        this.logger?.warn('Discord webhook returned an error', {
          status: response.status,
          body: redact(text).slice(0, 300),
        });
        return null;
      }

      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  async send({ content, embeds, components, key, cooldownMs = 0 }) {
    if (!this.enabled) return false;

    if (key && cooldownMs > 0) {
      const last = this.lastSent.get(key) ?? 0;
      if (Date.now() - last < cooldownMs) return false;
      this.lastSent.set(key, Date.now());
    }

    try {
      const response = await this.#request({
        method: 'POST',
        path: this.#withComponents('?wait=false', components),
        body: {
          username: this.username,
          content: redact(String(content ?? '')).slice(0, 1_900),
          embeds,
          components,
          allowed_mentions: { parse: [] },
        },
      });
      return Boolean(response);
    } catch (error) {
      this.logger?.warn('Could not send Discord webhook notification', {
        error: redact(error.message),
      });
      return false;
    }
  }

  /**
   * Post a message and return the created message object (requires `wait=true`).
   * Returns null on failure.
   */
  async post({ content, embeds, components }) {
    if (!this.enabled) return null;

    try {
      const response = await this.#request({
        method: 'POST',
        path: this.#withComponents('?wait=true', components),
        body: {
          username: this.username,
          content: redact(String(content ?? '')).slice(0, 1_900),
          embeds,
          components,
          allowed_mentions: { parse: [] },
        },
      });
      if (!response) return null;
      return await response.json().catch(() => null);
    } catch (error) {
      this.logger?.warn('Could not post Discord webhook message', {
        error: redact(error.message),
      });
      return null;
    }
  }

  /**
   * Resolve the channel that owns this webhook. The bot needs the channel ID to
   * post an application-owned dashboard message (webhook messages cannot
   * receive interactive button clicks).
   */
  async fetchChannelId() {
    if (!this.enabled) return null;

    try {
      const response = await this.#request({ method: 'GET' });
      if (!response) return null;
      const data = await response.json().catch(() => null);
      return data?.channel_id ? String(data.channel_id) : null;
    } catch (error) {
      this.logger?.warn('Could not read the Discord webhook channel', {
        error: redact(error.message),
      });
      return null;
    }
  }

  /**
   * Delete a message previously posted by this webhook.
   * Returns true on success, false on failure.
   */
  async deleteMessage(messageId) {
    if (!this.enabled || !messageId) return false;

    try {
      const response = await this.#request({
        method: 'DELETE',
        path: `/messages/${encodeURIComponent(messageId)}`,
      });
      return Boolean(response);
    } catch (error) {
      this.logger?.warn('Could not delete Discord webhook message', {
        error: redact(error.message),
      });
      return false;
    }
  }

  /**
   * Edit a message previously posted by this webhook.
   * Returns true on success, false on failure.
   */
  async editMessage(messageId, { content, embeds, components }) {
    if (!this.enabled || !messageId) return false;

    try {
      const response = await this.#request({
        method: 'PATCH',
        path: this.#withComponents(`/messages/${encodeURIComponent(messageId)}`, components),
        body: {
          content: content === undefined ? undefined : redact(String(content ?? '')).slice(0, 1_900),
          embeds,
          components,
          allowed_mentions: { parse: [] },
        },
      });
      return Boolean(response);
    } catch (error) {
      this.logger?.warn('Could not edit Discord webhook message', {
        error: redact(error.message),
      });
      return false;
    }
  }
}

module.exports = { isDiscordWebhookUrl, WebhookNotifier };
