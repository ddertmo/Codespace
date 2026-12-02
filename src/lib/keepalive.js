'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, '.data');
const PID_FILE = path.join(DATA_DIR, 'keepalive.pid');
const MARKER = path.join(DATA_DIR, 'keepalive.enabled');

function script(name) {
  return path.join(ROOT, 'scripts', name);
}

async function run(name) {
  const { stdout, stderr } = await execFileAsync('bash', [script(name)], {
    cwd: ROOT,
    timeout: 30_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
  return `${stdout || ''}${stderr || ''}`.trim();
}

function isEnabled() {
  return fs.existsSync(MARKER);
}

function isRunning() {
  let pid;
  try {
    pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;

  try {
    process.kill(pid, 0);
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('keepalive-bg.sh');
  } catch {
    return false;
  }
}

async function start() {
  return run('keepalive-start.sh');
}

async function stop() {
  return run('keepalive-stop.sh');
}

async function disable() {
  return run('keepalive-disable.sh');
}

/**
 * Make sure the preference and the process agree. Called at startup and by the
 * watchdog, so a crashed keepalive cannot silently let the Codespace stop.
 */
async function ensure() {
  if (!isEnabled() || isRunning()) return false;
  await start();
  return true;
}

module.exports = {
  isEnabled,
  isRunning,
  start,
  stop,
  disable,
  ensure,
};
