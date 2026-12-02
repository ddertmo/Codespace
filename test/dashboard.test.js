'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDashboardEmbed } = require('../src/lib/dashboard');

const stats = {
  cpu: 12.34,
  cpuCount: 4,
  load: [0.1, 0.2, 0.3],
  memory: {
    total: 8 * 1024 ** 3,
    free: 4 * 1024 ** 3,
    used: 4 * 1024 ** 3,
    percent: '50.0%',
    usedLabel: '4.0 GB',
    totalLabel: '8.0 GB',
    freeLabel: '4.0 GB',
  },
  disk: {
    total: 64 * 1024 ** 3,
    used: 16 * 1024 ** 3,
    free: 48 * 1024 ** 3,
    available: 40 * 1024 ** 3,
    percent: '25.0%',
  },
  systemUptimeMs: 86_400_000,
  botUptimeMs: 3_600_000,
  hostname: 'test-host',
};

test('buildDashboardEmbed includes live uptime and health', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now() - 65_000,
    activeTasks: 1,
    maxTasks: 2,
    opencodeOk: true,
    opencodeVersion: '1.2.3',
    cwd: '/home/codespace/moderate-bot',
    stats,
  });

  const json = embed.toJSON();
  assert.match(json.title, /running/i);
  assert.match(json.description, /Uptime/);
  assert.match(json.description, /<t:\d+:R>/);

  const fields = Object.fromEntries(json.fields.map((field) => [field.name, field.value]));
  assert.match(fields.Host, /test-host/);
  assert.match(fields.CPU, /12\.3%/);
  assert.match(fields.Memory, /4\.0 GB/);
  assert.match(fields.Tasks ?? fields['Discord Tasks'], /1 \/ 2/);
  assert.equal(fields['Keep awake'], 'DISABLED');
  assert.match(fields['OpenCode local'], /Connected \(v1\.2\.3\)/);
  assert.match(fields['OpenCode remote'], /Not connected/);
});

test('buildDashboardEmbed distinguishes keep-awake enabled/running states', () => {
  const base = {
    host: 'test-host',
    startedAt: Date.now(),
    activeTasks: 0,
    maxTasks: 2,
    opencodeOk: true,
    cwd: '/tmp',
    stats,
  };

  const field = (opts) =>
    Object.fromEntries(buildDashboardEmbed({ ...base, ...opts }).toJSON().fields.map((f) => [f.name, f.value]))[
      'Keep awake'
    ];

  assert.equal(field({ keepAwakeEnabled: false, keepAwakeRunning: false }), 'DISABLED');
  assert.equal(field({ keepAwakeEnabled: true, keepAwakeRunning: true }), 'ENABLED + RUNNING');
  assert.equal(field({ keepAwakeEnabled: true, keepAwakeRunning: false }), 'ENABLED + NOT RUNNING');
  // The saved marker alone must not claim the process is running.
  assert.notEqual(field({ keepAwakeEnabled: true, keepAwakeRunning: false }), 'ENABLED + RUNNING');
});

test('buildDashboardEmbed shows the local and remote OpenCode connections', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now(),
    activeTasks: 0,
    maxTasks: 2,
    opencodeOk: true,
    opencodeVersion: '2.4.3',
    opencodeRemoteUrl: 'https://89e5c600e6827b58.rbpys6qyi24d.opentunnel.xyz',
    opencodeRemoteRoute: '89e5c600e6827b58',
    cwd: '/tmp',
    stats,
  });

  const fields = Object.fromEntries(embed.toJSON().fields.map((field) => [field.name, field.value]));
  assert.match(fields['OpenCode local'], /Connected \(v2\.4\.3\)/);
  assert.match(fields['OpenCode remote'], /Connected/);
  assert.match(fields['OpenCode remote'], /89e5c600e6827b58/);
  assert.match(fields.Tasks ?? fields['Discord Tasks'], /Idle/);
});

test('buildDashboardEmbed reports an unreachable OpenCode', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now(),
    activeTasks: 0,
    maxTasks: 2,
    opencodeOk: false,
    opencodeError: 'connect ECONNREFUSED',
    cwd: '/tmp',
    stats,
  });

  const fields = Object.fromEntries(embed.toJSON().fields.map((field) => [field.name, field.value]));
  assert.match(fields['OpenCode local'], /Unreachable/);
  assert.match(fields['OpenCode local'], /ECONNREFUSED/);
  assert.match(fields['OpenCode remote'], /Not connected/);
});

test('OpenCode Sessions section distinguishes server/SSE and shows safe session state', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now(),
    activeTasks: 1,
    maxTasks: 2,
    opencodeOk: true,
    openCodeMonitoring: true,
    totalConfirmedSessions: 4,
    openCodeSessions: [
      {
        sessionID: 'ses_123456789abcdef',
        state: 'LIVE',
        activeTool: 'bash',
        pendingPermissionCount: 1,
        pendingFormCount: null,
        lastActivityAt: Date.now() - 1_000,
        title: 'secret prompt',
        message: 'secret',
        content: 'raw tool output',
      },
    ],
    cwd: '/tmp',
    stats,
  });

  const fields = Object.fromEntries(embed.toJSON().fields.map((f) => [f.name, f.value]));
  assert.match(fields['OpenCode server'], /ONLINE/);
  assert.match(fields['SSE monitoring'], /MONITORING/);
  assert.match(fields['OpenCode Sessions'], /Confirmed sessions: \*\*4\*\*/);
  assert.match(fields['OpenCode Sessions'], /ses_1234…cdef/);
  assert.match(fields['OpenCode Sessions'], /LIVE/);
  assert.match(fields['OpenCode Sessions'], /tool `bash`/);
  assert.match(fields['OpenCode Sessions'], /permissions 1 · forms unknown/);
  assert.match(fields['OpenCode Sessions'], /last 1s/);
  assert.equal((fields.Tasks ?? fields['Discord Tasks']).startsWith('1 / 2 active'), true); // Discord TaskManager separate
  assert.equal(fields['OpenCode Sessions'].includes('secret'), false);
  assert.equal(fields['OpenCode Sessions'].includes('raw tool output'), false);
  // No redesign: still a classic embed with existing controls handled elsewhere.
});

test('unknown/unconfirmed session data is labelled, not shown as idle or monitored', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now(),
    activeTasks: 0,
    maxTasks: 2,
    opencodeOk: false,
    openCodeMonitoring: false,
    totalConfirmedSessions: 0,
    openCodeSessions: [{ sessionID: 'ses_x', state: 'NOT_REAL', activeTool: 'not safe???', pendingPermissionCount: null, pendingFormCount: null, lastActivityAt: null }],
    cwd: '/tmp',
    stats,
  });

  const fields = Object.fromEntries(embed.toJSON().fields.map((f) => [f.name, f.value]));
  assert.match(fields['OpenCode server'], /OFFLINE/);
  assert.match(fields['SSE monitoring'], /NOT MONITORING/);
  assert.match(fields['OpenCode Sessions'], /UNKNOWN/);
  assert.match(fields['OpenCode Sessions'], /permissions unknown · forms unknown/);
  assert.match(fields['OpenCode Sessions'], /last unknown/);
  assert.notEqual(fields['OpenCode Sessions'].includes('IDLE'), true);
});

test('dashboard updates are throttled; explicit refresh forces an edit on same message', async () => {
  const { startDashboard } = require('../src/lib/dashboard');
  const edits = [];
  const channel = {
    async send(payload) { return { id: 'dash-msg', async edit() {} }; },
    messages: {
      async fetch(id) {
        return { id, async edit(payload) { edits.push(payload); }, async delete() {} };
      },
    },
  };

  const dashboard = startDashboard({
    webhook: { enabled: false },
    channel,
    root: '/tmp/mod-dashboard-throttle-test',
    intervalMs: 60_000,
    host: 'test-host',
    cwd: '/tmp',
    activeTasks: () => 0,
    maxTasks: () => 2,
    openCodeActivity: () => ({ monitoring: false, totalConfirmedSessions: 0, sessions: [] }),
    opencodeHealth: async () => ({ version: '2.4.3', urls: [] }),
    logger: null,
    startedAt: Date.now(),
  });

  await new Promise((resolve) => setTimeout(resolve, 500)); // collectStats samples CPU for 400ms; let initial update finish
  const throttled = await dashboard.update();
  assert.equal(throttled, false);
  const forced = await dashboard.update({ force: true });
  assert.equal(forced, true);
  assert.equal(edits.length >= 1, true); // same dashboard message edited; no duplicate posts on throttle
  dashboard.stop();
});

test('Phase 3.2 mobile hierarchy: important fields are full-width and ordered', () => {
  const embed = buildDashboardEmbed({
    host: 'test-host',
    startedAt: Date.now() - 60_000,
    activeTasks: 0,
    maxTasks: 2,
    opencodeOk: true,
    openCodeMonitoring: true,
    totalConfirmedSessions: 0,
    openCodeSessions: [],
    cwd: '/tmp',
    stats,
  });

  const json = embed.toJSON();
  const names = json.fields.map((field) => field.name);
  const order = [
    'OpenCode server',
    'SSE monitoring',
    'OpenCode Sessions',
    'CPU',
    'Memory',
    'Disk',
    'Discord Tasks',
    'Keep awake',
    'OpenCode local',
    'OpenCode remote',
    'Working directory',
    'Last update',
  ];
  let previous = -1;
  for (const name of order) {
    const index = names.indexOf(name);
    assert.ok(index > previous, `${name} order`);
    previous = index;
  }
  assert.equal(json.fields.every((field) => field.inline === false), true);
  assert.match(json.description, /Uptime/);
  assert.ok(names.includes('Last update'));
});
