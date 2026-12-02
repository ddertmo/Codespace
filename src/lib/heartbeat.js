'use strict';

const { addSecret, redact } = require('./redaction');

function startHeartbeat({ url, intervalMs, logger }) {
  if (!url) return () => {};

  addSecret(url);

  let stopped = false;

  const ping = async () => {
    if (stopped) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    timer.unref?.();

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': 'moderate-bot-heartbeat/1.0' },
        signal: controller.signal,
      });
      if (!response.ok) {
        logger?.debug('Heartbeat endpoint returned an error', { status: response.status });
      }
    } catch (error) {
      logger?.debug('Heartbeat ping failed', { error: redact(error.message) });
    } finally {
      clearTimeout(timer);
    }
  };

  void ping();
  const timer = setInterval(ping, intervalMs);
  timer.unref?.();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

module.exports = { startHeartbeat };
