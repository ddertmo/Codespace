'use strict';

const { codespaceName } = require('./codespace');
const { addSecret } = require('./redaction');

function apiBase() {
  return String(process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
}

function token() {
  return String(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
}

async function request(method, endpoint, body) {
  const auth = token();
  if (!auth) {
    throw new Error(
      'No GitHub token is available. Add GITHUB_TOKEN to the Codespaces secrets or sign in with gh.',
    );
  }
  addSecret(auth);

  const response = await fetch(`${apiBase()}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text().catch(() => '');
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const detail = data?.message || text.slice(0, 200) || `HTTP ${response.status}`;
    throw new Error(`GitHub API ${method} ${endpoint} failed (${response.status}): ${detail}`);
  }

  return data;
}

function requireName(name = codespaceName()) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    throw new Error('The Codespace name is not available. Run npm run boot once.');
  }
  return trimmed;
}

async function getCodespace(name = codespaceName()) {
  const code = requireName(name);
  return request('GET', `/user/codespaces/${encodeURIComponent(code)}`);
}

/**
 * Stop the Codespace. GitHub's public API cannot change the idle timeout of an
 * existing Codespace, so "Keep awake" uses a persistent SSH session instead
 * (see scripts/keepalive-bg.sh).
 */
async function stopCodespace(name = codespaceName()) {
  const code = requireName(name);
  return request('POST', `/user/codespaces/${encodeURIComponent(code)}/stop`);
}

module.exports = {
  getCodespace,
  stopCodespace,
};
