'use strict';

const { spawn } = require('node:child_process');

const { isSensitiveName } = require('../lib/redaction');

const STRIPPED_EXACT = new Set([
  'DISCORD_BOT_TOKEN',
  'DISCORD_CLIENT_ID',
  'DISCORD_GUILD_ID',
  'DISCORD_OWNER_ID',
  'OPENCODE_PASSWORD',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'NPM_TOKEN',
]);

/**
 * Build an environment for terminal commands that cannot contain the bot's
 * own credentials. The OpenCode CLI still works because it reads its service
 * password from the user's config file, not from an environment variable.
 */
function buildSafeEnvironment(env = process.env) {
  const safe = {};

  for (const [key, value] of Object.entries(env)) {
    if (STRIPPED_EXACT.has(key)) continue;
    if (/^(?:DISCORD_|OPENCODE_)/i.test(key)) continue;
    if (isSensitiveName(key)) continue;
    safe[key] = value;
  }

  safe.TERM = 'dumb';
  safe.NO_COLOR = '1';
  safe.PAGER = 'cat';
  safe.GIT_PAGER = 'cat';
  safe.GIT_TERMINAL_PROMPT = '0';
  safe.BOT_TERMINAL = '1';
  safe.PATH = safe.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

  return safe;
}

function runTerminalCommand(command, { cwd, timeoutMs, maxOutputBytes }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let child;

    try {
      // Use `bash -c`, not `bash -l`, so a user's ~/.bashrc cannot inject
      // output, change PATH, or start duplicate boot processes. The bot already
      // has a clean PATH; secrets are stripped from the child environment.
      child = spawn('/bin/bash', ['-c', command], {
        cwd,
        env: buildSafeEnvironment(),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({
        ok: false,
        exitCode: null,
        signal: null,
        timedOut: false,
        truncated: false,
        outputLimitHit: false,
        durationMs: Date.now() - startedAt,
        output: `Failed to start command: ${error.message}`,
      });
      return;
    }

    let output = '';
    let size = 0;
    let truncated = false;
    let outputLimitHit = false;
    let timedOut = false;
    let settled = false;
    let killTimer = null;

    const terminate = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // Process already exited.
        }
      }
    };

    const requestStop = () => {
      terminate('SIGTERM');
      killTimer = setTimeout(() => terminate('SIGKILL'), 2_000);
      killTimer.unref?.();
    };

    const append = (chunk) => {
      if (size >= maxOutputBytes) return;
      const remaining = maxOutputBytes - size;
      if (chunk.length > remaining) {
        output += chunk.toString('utf8', 0, remaining);
        size = maxOutputBytes;
        truncated = true;
        if (!outputLimitHit) {
          outputLimitHit = true;
          requestStop();
        }
        return;
      }
      output += chunk.toString('utf8');
      size += chunk.length;
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timeout = setTimeout(() => {
      timedOut = true;
      requestStop();
    }, timeoutMs);

    const finish = (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        ok: exitCode === 0 && !timedOut && !outputLimitHit,
        exitCode,
        signal,
        timedOut,
        truncated,
        outputLimitHit,
        durationMs: Date.now() - startedAt,
        output,
      });
    };

    child.on('error', (error) => {
      append(Buffer.from(`\nFailed to run command: ${error.message}\n`));
      finish(null, null);
    });

    child.on('close', (code, signal) => finish(code, signal));
  });
}

module.exports = { buildSafeEnvironment, runTerminalCommand };
