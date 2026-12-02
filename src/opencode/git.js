'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');

const { redact } = require('../lib/redaction');

const execFileAsync = promisify(execFile);

async function runGit(args, cwd) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout: 60_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return `${stdout || ''}${stderr || ''}`.trim();
}

function isSecretPath(file) {
  const base = path.basename(file);
  if (base === '.env' || base === '.envrc') return true;
  if (base.startsWith('.env.') && !base.endsWith('.example')) return true;
  if (base === 'service.json' && file.includes('.config/opencode')) return true;
  if (['.git-credentials', '.npmrc', 'id_rsa', 'id_ed25519', 'id_ecdsa'].includes(base)) return true;
  return false;
}

async function unstageSecrets(repo) {
  let staged = '';
  try {
    staged = await runGit(['diff', '--cached', '--name-only'], repo);
  } catch {
    return;
  }

  const files = staged.split('\n').map((value) => value.trim()).filter(Boolean);
  for (const file of files) {
    if (!isSecretPath(file)) continue;
    await runGit(['reset', '--quiet', '--', file], repo).catch(() => {});
  }
}

async function findRepo(cwd) {
  try {
    return (await runGit(['rev-parse', '--show-toplevel'], cwd)).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Commit all non-secret changes and push. Never prints secrets. Best-effort:
 * returns a result object instead of throwing.
 */
async function autoCommitPush({
  cwd,
  remote = 'origin',
  branch = null,
  message = 'MOD /code task',
} = {}) {
  const repo = await findRepo(cwd);
  if (!repo) return { ok: false, pushed: false, reason: 'not a git repository' };

  try {
    const status = await runGit(['status', '--porcelain'], repo);
    if (!status.trim()) return { ok: true, pushed: false, reason: 'nothing to commit', repo };

    await runGit(['add', '-A'], repo);
    await unstageSecrets(repo);

    const staged = await runGit(['diff', '--cached', '--name-only'], repo);
    if (!staged.trim()) {
      return { ok: true, pushed: false, reason: 'nothing safe to commit', repo };
    }

    await runGit(['commit', '-m', message], repo);

    const currentBranch = (await runGit(['branch', '--show-current'], repo)).trim();
    const targetBranch = branch || currentBranch;
    if (!targetBranch) {
      return { ok: true, pushed: false, reason: 'committed, but no branch to push', repo };
    }

    await runGit(['push', remote, targetBranch], repo);
    return { ok: true, pushed: true, reason: `pushed ${targetBranch}`, repo, branch: targetBranch };
  } catch (error) {
    return { ok: false, pushed: false, reason: redact(error.message).slice(0, 500), repo };
  }
}

module.exports = { autoCommitPush, isSecretPath };
