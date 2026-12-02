'use strict';

const { redact, redactObject } = require('./redaction');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function timestamp() {
  return new Date().toISOString();
}

function write(level, message, meta) {
  const line = `${timestamp()} ${level.toUpperCase().padEnd(5)} ${redact(String(message))}`;
  if (meta === undefined) {
    console.log(line);
  } else {
    console.log(line, redact(JSON.stringify(redactObject(meta))));
  }
}

function createLogger(minLevel = 'info') {
  const threshold = LEVELS[minLevel] ?? LEVELS.info;

  return {
    debug(message, meta) {
      if (threshold <= LEVELS.debug) write('debug', message, meta);
    },
    info(message, meta) {
      if (threshold <= LEVELS.info) write('info', message, meta);
    },
    warn(message, meta) {
      if (threshold <= LEVELS.warn) write('warn', message, meta);
    },
    error(message, meta) {
      if (threshold <= LEVELS.error) write('error', message, meta);
    },
    child(prefix) {
      const inner = createLogger(minLevel);
      const scoped = {
        debug: (m, meta) => inner.debug(`[${prefix}] ${m}`, meta),
        info: (m, meta) => inner.info(`[${prefix}] ${m}`, meta),
        warn: (m, meta) => inner.warn(`[${prefix}] ${m}`, meta),
        error: (m, meta) => inner.error(`[${prefix}] ${m}`, meta),
      };
      scoped.child = (nestedPrefix) => {
        const nested = scoped;
        return {
          debug: (m, meta) => nested.debug(`[${nestedPrefix}] ${m}`, meta),
          info: (m, meta) => nested.info(`[${nestedPrefix}] ${m}`, meta),
          warn: (m, meta) => nested.warn(`[${nestedPrefix}] ${m}`, meta),
          error: (m, meta) => nested.error(`[${nestedPrefix}] ${m}`, meta),
        };
      };
      return scoped;
    },
  };
}

module.exports = { createLogger, redact };
