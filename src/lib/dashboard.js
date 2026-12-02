'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { EmbedBuilder } = require('discord.js');

const { STATES } = require('../opencode/events');

const { dashboardComponents } = require('./buttons');
const { openCodespaceComponents } = require('./codespace');
const { formatBytes, formatDuration } = require('./format');
const { collectStats } = require('./system');

function stateFile(root) {
  return path.join(root, '.data', 'webhook-dashboard.json');
}

function readState(root) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(root), 'utf8'));
  } catch {
    return null;
  }
}

function writeState(root, state) {
  try {
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    fs.writeFileSync(stateFile(root), JSON.stringify(state), { mode: 0o600 });
  } catch {
    // Non-fatal: the dashboard will simply post a new message next time.
  }
}

function remoteLabel(url, route) {
  if (!url) return 'Not connected';
  let name = route;
  if (!name) {
    try {
      name = new URL(url).hostname.split('.')[0];
    } catch {
      name = url;
    }
  }
  return `Connected\n\`${name}\``;
}

function keepAwakeState(enabled, running) {
  if (!enabled) return 'DISABLED';
  return running ? 'ENABLED + RUNNING' : 'ENABLED + NOT RUNNING';
}

/**
 * Build the live dashboard embed.
 *
 * @param {object} options
 * @param {string} options.host
 * @param {number} options.startedAt epoch ms when the bot process started
 * @param {number} options.activeTasks
 * @param {number} options.maxTasks
 * @param {boolean} [options.keepAwakeEnabled] saved preference marker (.data/keepalive.enabled)
 * @param {boolean} [options.keepAwakeRunning] actual keepalive process running
 * @param {boolean} options.opencodeOk
 * @param {string} [options.opencodeVersion]
 * @param {string} [options.opencodeError]
 * @param {string} [options.opencodeRemoteUrl]
 * @param {string} [options.opencodeRemoteRoute]
 * @param {boolean} [options.openCodeMonitoring] SSE + authoritative resync active
 * @param {number} [options.totalConfirmedSessions]
 * @param {Array<{sessionID:string,state:string,activeTool?:string|null,pendingPermissionCount?:number|null,pendingFormCount?:number|null,lastActivityAt?:number|null}>} [options.openCodeSessions]
 * @param {string} options.cwd
 * @param {object} options.stats
 */
const OPENCODE_SESSION_DISPLAY_LIMIT = 3;
const OPENCODE_SESSION_STALE_MS = 15 * 60_000;

function safeToolName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80);
  return name.length > 0 ? name : null;
}

function shortSessionID(value) {
  const id = String(value ?? '').trim().replace(/[^A-Za-z0-9_.:-]/g, '');
  if (!id) return 'unknown';
  return id.length <= 12 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`;
}

function safeOpenCodeState(value) {
  return Object.values(STATES).includes(value) ? value : STATES.UNKNOWN;
}

function openCodeStateLabel(value) {
  const state = safeOpenCodeState(value);
  const indicators = {
    [STATES.LIVE]: '🔴 LIVE',
    [STATES.THINKING]: '🔵 THINKING',
    [STATES.WAITING]: '🟡 WAITING',
    [STATES.IDLE]: '⚪ IDLE',
    [STATES.ERROR]: '🔴 ERROR',
    [STATES.CANCELLED]: '🟠 CANCELLED',
    [STATES.UNKNOWN]: '⚫ UNKNOWN',
  };
  return indicators[state] ?? '⚫ UNKNOWN';
}

function pendingCount(value) {
  return Number.isInteger(value) && value >= 0 ? String(value) : 'unknown';
}

function sessionActivityLine(session, now) {
  const last = typeof session.lastActivityAt === 'number' && Number.isFinite(session.lastActivityAt) ? session.lastActivityAt : null;
  if (!last) return 'last unknown';
  const ageMs = Math.max(0, now - last);
  const stale = ageMs > OPENCODE_SESSION_STALE_MS ? ' · stale' : '';
  return `last ${formatDuration(ageMs)}${stale}`;
}

function buildDashboardEmbed({
  host,
  startedAt,
  activeTasks,
  maxTasks,
  keepAwakeEnabled = false,
  keepAwakeRunning = false,
  opencodeOk,
  opencodeVersion,
  opencodeError,
  opencodeRemoteUrl,
  opencodeRemoteRoute,
  openCodeMonitoring = false,
  totalConfirmedSessions = 0,
  openCodeSessions = [],
  cwd,
  stats,
}) {
  const now = Date.now();
  const uptimeMs = now - startedAt;
  const discordUptime = `<t:${Math.floor(startedAt / 1_000)}:R>`;
  const state = activeTasks > 0 ? `Working (${activeTasks})` : 'Idle';

  const sessions = Array.isArray(openCodeSessions) ? openCodeSessions.slice(0, OPENCODE_SESSION_DISPLAY_LIMIT) : [];
  const confirmedSessions = Number.isFinite(Number(totalConfirmedSessions))
    ? Math.max(0, Math.floor(Number(totalConfirmedSessions)))
    : 0;
  const sessionLines = sessions.map((session) => {
    const tool = safeToolName(session?.activeTool);
    return [
      `\`${shortSessionID(session?.sessionID)}\``,
      openCodeStateLabel(session?.state),
      tool ? `tool \`${tool}\`` : 'tool unconfirmed',
      `permissions ${pendingCount(session?.pendingPermissionCount)} · forms ${pendingCount(session?.pendingFormCount)}`,
      sessionActivityLine(session, now),
    ].join(' · ');
  });
  const openCodeSessionsValue = [
    `Confirmed sessions: **${confirmedSessions}**`,
    sessionLines.length ? sessionLines.join('\n') : 'No session rows confirmed',
  ].join('\n');

  return new EmbedBuilder()
    .setTitle('🟢 MOD is running')
    .setColor(0x57f287)
    .setDescription(
      `**Uptime:** ${formatDuration(uptimeMs)} (since ${discordUptime})\n` +
        'This message updates automatically so you can see the VM is alive.',
    )
    .addFields(
      {
        name: 'OpenCode server',
        value: `**${opencodeOk ? 'ONLINE' : 'OFFLINE'}**`,
        inline: false,
      },
      {
        name: 'SSE monitoring',
        value: `**${openCodeMonitoring ? 'MONITORING' : 'NOT MONITORING'}**`,
        inline: false,
      },
      {
        name: 'OpenCode Sessions',
        value: openCodeSessionsValue,
        inline: false,
      },
      {
        name: 'CPU',
        value: [
          `Usage: **${stats.cpu.toFixed(1)}%**`,
          `Cores: ${stats.cpuCount}`,
          `Load: ${stats.load.map((value) => value.toFixed(2)).join(' / ')}`,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Memory',
        value: [
          `Used: **${stats.memory.usedLabel}** / ${stats.memory.totalLabel}`,
          `Usage: ${stats.memory.percent}`,
        ].join('\n'),
        inline: false,
      },
      {
        name: 'Disk',
        value: stats.disk
          ? [
              `Used: **${formatBytes(stats.disk.used)}** / ${formatBytes(stats.disk.total)}`,
              `Available: ${formatBytes(stats.disk.available)}`,
            ].join('\n')
          : 'Unavailable',
        inline: false,
      },
      {
        name: 'Discord Tasks',
        value: `${activeTasks} / ${maxTasks} active\nState: **${state}**`,
        inline: false,
      },
      {
        name: 'Keep awake',
        value: keepAwakeState(keepAwakeEnabled, keepAwakeRunning),
        inline: false,
      },
      {
        name: 'OpenCode local',
        value: opencodeOk
          ? `Connected${opencodeVersion ? ` (v${opencodeVersion})` : ''}`
          : `Unreachable${opencodeError ? `: ${opencodeError}` : ''}`,
        inline: false,
      },
      {
        name: 'OpenCode remote',
        value: remoteLabel(opencodeRemoteUrl, opencodeRemoteRoute),
        inline: false,
      },
      {
        name: 'Working directory',
        value: `\`${cwd}\``,
        inline: false,
      },
      {
        name: 'Host',
        value: `\`${host}\`\nPID: ${process.pid}`,
        inline: false,
      },
      {
        name: 'Last update',
        value: `<t:${Math.floor(now / 1_000)}:R>`,
        inline: false,
      },
    )
    .setFooter({ text: 'Live dashboard · buttons work while the bot is online' })
    .setTimestamp(new Date(now));
}

function channelNotifier(channel) {
  return {
    async post(payload) {
      const message = await channel.send(payload);
      return message?.id ? { id: message.id } : null;
    },

    async editMessage(messageId, payload) {
      try {
        const message = await channel.messages.fetch(messageId);
        await message.edit(payload);
        return true;
      } catch {
        return false;
      }
    },

    async deleteMessage(messageId) {
      try {
        const message = await channel.messages.fetch(messageId);
        await message.delete();
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Keep one dashboard message alive with live status.
 *
 * When a bot channel is available the message is application-owned, so its
 * buttons work. Otherwise it falls back to the webhook message, which can only
 * carry link buttons.
 *
 * @param {object} options
 * @param {import('./webhook').WebhookNotifier} options.webhook
 * @param {object} [options.channel] Discord text channel for interactive buttons
 * @param {string} options.root project root used to persist the message id
 * @param {number} options.intervalMs how often to edit the dashboard
 * @param {string} options.host
 * @param {string} options.cwd
 * @param {() => number} options.activeTasks
 * @param {() => number} options.maxTasks
 * @param {() => boolean} [options.keepAwakeEnabled] saved preference marker
 * @param {() => boolean} [options.keepAwakeRunning] actual keepalive process running
 * @param {() => {monitoring?:boolean,totalConfirmedSessions?:number,sessions?:Array<object>}} [options.openCodeActivity]
 * @param {() => Promise<{version?:string, urls?:string[]}>} options.opencodeHealth
 * @param {import('./logger')} options.logger
 * @param {number} [options.startedAt]
 */
function startDashboard({
  webhook,
  channel,
  root,
  intervalMs,
  host,
  cwd,
  activeTasks,
  maxTasks,
  keepAwakeEnabled = () => false,
  keepAwakeRunning = () => false,
  openCodeActivity = () => ({}),
  opencodeHealth,
  logger,
  startedAt = Date.now(),
}) {
  const webhookUsable = Boolean(webhook?.enabled);
  let useChannel = Boolean(channel?.send && channel?.messages?.fetch);
  if ((!webhookUsable && !useChannel) || intervalMs <= 0) {
    return { stop() {}, update: async () => false };
  }

  const channelTarget = useChannel ? channelNotifier(channel) : null;
  const target = () => (useChannel ? channelTarget : webhook);
  const source = () => (useChannel ? 'bot' : 'webhook');
  const messageComponents = () =>
    useChannel ? dashboardComponents() : openCodespaceComponents();

  let stopped = false;
  let timer = null;
  let running = false;
  let lastUpdateAt = 0;
  const minUpdateMs = Math.max(0, Math.min(intervalMs, 5_000)); // debounce/throttle Discord edits

  const state = readState(root) || {};
  let messageId = state.source === source() ? state.messageId ?? null : null;
  const legacy =
    state.messageId && state.source !== source()
      ? { id: state.messageId, source: state.source || 'webhook' }
      : null;

  const dropLegacy = async () => {
    if (!legacy || messageId === legacy.id) return;
    if (legacy.source === 'webhook') {
      if (webhookUsable) await webhook.deleteMessage(legacy.id);
      return;
    }
    if (channelTarget) await channelTarget.deleteMessage(legacy.id);
  };

  const readOpenCodeActivity = () => {
    try {
      const value = openCodeActivity() || {};
      return {
        monitoring: Boolean(value.monitoring),
        totalConfirmedSessions: Number.isFinite(Number(value.totalConfirmedSessions))
          ? Math.max(0, Math.floor(Number(value.totalConfirmedSessions)))
          : 0,
        sessions: Array.isArray(value.sessions) ? value.sessions : [],
      };
    } catch {
      return { monitoring: false, totalConfirmedSessions: 0, sessions: [] };
    }
  };

  const collect = async () => {
    let health = { ok: false, error: 'unknown', remoteUrl: null, remoteRoute: null };
    try {
      const info = await opencodeHealth();
      const urls = Array.isArray(info?.urls) ? info.urls : [];
      const remoteUrl = urls.find((value) => /^https:\/\//i.test(String(value))) || null;
      let remoteRoute = null;
      if (remoteUrl) {
        try {
          remoteRoute = new URL(remoteUrl).hostname.split('.')[0];
        } catch {
          remoteRoute = null;
        }
      }
      health = { ok: true, version: info?.version, remoteUrl, remoteRoute };
    } catch (error) {
      health = {
        ok: false,
        error: String(error.message ?? error).slice(0, 120),
        remoteUrl: null,
        remoteRoute: null,
      };
    }

    const stats = await collectStats(cwd);
    const openCode = readOpenCodeActivity();
    return buildDashboardEmbed({
      host,
      startedAt,
      activeTasks: activeTasks(),
      maxTasks: maxTasks(),
      keepAwakeEnabled: Boolean(keepAwakeEnabled()),
      keepAwakeRunning: Boolean(keepAwakeRunning()),
      opencodeOk: health.ok,
      opencodeVersion: health.version,
      opencodeError: health.error,
      opencodeRemoteUrl: health.remoteUrl,
      opencodeRemoteRoute: health.remoteRoute,
      openCodeMonitoring: openCode.monitoring,
      totalConfirmedSessions: openCode.totalConfirmedSessions,
      openCodeSessions: openCode.sessions,
      cwd,
      stats,
    });
  };

  const update = async ({ force = false } = {}) => {
    if (stopped || running) return false;
    if (!force && Date.now() - lastUpdateAt < minUpdateMs) return false; // throttled
    running = true;

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const embed = await collect();
          const payload = { embeds: [embed], components: messageComponents() };

          if (messageId) {
            const edited = await target().editMessage(messageId, payload);
            if (edited) {
              lastUpdateAt = Date.now();
              await dropLegacy();
              return true;
            }
            logger?.warn('Live dashboard message could not be edited; posting a new one');
            messageId = null;
          }

          const posted = await target().post(payload);
          if (posted?.id) {
            lastUpdateAt = Date.now();
            messageId = posted.id;
            writeState(root, {
              messageId,
              source: source(),
              updatedAt: new Date().toISOString(),
            });
            await dropLegacy();
            return true;
          }
        } catch (error) {
          logger?.warn('Live dashboard update failed', { error: error.message });
        }

        if (!useChannel || !webhookUsable) break;
        useChannel = false;
        messageId = null;
        logger?.warn('Falling back to the webhook dashboard');
      }

      return false;
    } finally {
      running = false;
    }
  };

  void update();
  timer = setInterval(() => void update(), intervalMs);
  timer.unref?.();

  return {
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
    update,
  };
}

module.exports = { buildDashboardEmbed, startDashboard };
