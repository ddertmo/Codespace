'use strict';

const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { ActivityType, Client, Events, GatewayIntentBits } = require('discord.js');

const { config } = require('./config');
const { getCommand } = require('./commands');
const { restartOpenCode } = require('./commands/restart');
const { ActivityTracker } = require('./lib/activity');
const { idleComponents, idleFallbackComponents } = require('./lib/buttons');
const { stopCodespace } = require('./lib/codespace-api');
const { openCodespaceComponents } = require('./lib/codespace');
const { startDashboard } = require('./lib/dashboard');
const { formatDuration } = require('./lib/format');
const { startHeartbeat } = require('./lib/heartbeat');
const keepalive = require('./lib/keepalive');
const { createLogger } = require('./lib/logger');
const { redact } = require('./lib/redaction');
const { WebhookNotifier } = require('./lib/webhook');
const { OpenCodeClient } = require('./opencode/client');
const { OpenCodeEventMonitor } = require('./opencode/events');
const { PermissionBroker } = require('./opencode/permissions');
const { TaskManager } = require('./opencode/tasks');
const { registerCommands } = require('./register');

const baseLogger = createLogger(config.logLevel);
const logger = baseLogger.child('bot');
const activity = new ActivityTracker();
const startedAt = Date.now();

const webhook = new WebhookNotifier({
  url: config.notifications.webhookUrl,
  logger: baseLogger.child('webhook'),
});

async function notify(key, content, cooldownMs = 0, { components } = {}) {
  return webhook.send({ key, content, cooldownMs, components });
}

let dashboard = { stop() {}, update: async () => false };
let openCodeEventMonitor = null;
let controlsChannel = null;

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  allowedMentions: { parse: [], repliedUser: false },
});

const opencode = new OpenCodeClient({
  logger: baseLogger.child('opencode'),
  url: config.code.url,
  password: config.code.password,
  serviceFile: config.code.serviceFile,
  model: config.code.model,
});

const broker = new PermissionBroker({
  opencode,
  allowedUserIds: config.discord.allowedUserIds,
  logger: baseLogger.child('permissions'),
});

const tasks = new TaskManager({
  client,
  opencode,
  broker,
  config,
  activity,
  logger: baseLogger.child('tasks'),
});

const ctx = { client, config, logger, opencode, broker, tasks, activity };

async function replySafely(interaction, payload) {
  try {
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply(payload);
    } else if (interaction.replied) {
      await interaction.followUp({ ...payload, ephemeral: true });
    } else {
      await interaction.reply({ ...payload, ephemeral: true });
    }
  } catch (error) {
    logger.debug('Could not deliver error reply', { error: error.message });
  }
}

function openCodeSessionsView(monitor) {
  if (!monitor?.store) return { monitoring: false, totalConfirmedSessions: 0, sessions: [] };
  const sessions = monitor.store.list();
  return {
    monitoring: Boolean(monitor.isMonitoring()),
    totalConfirmedSessions: monitor.sessionListReady ? sessions.length : 0,
    sessions,
  };
}

async function handleControlButton(interaction) {
  if (interaction.guildId !== config.discord.guildId) {
    await replySafely(interaction, {
      content: 'This bot only responds in its configured server.',
    });
    return;
  }

  if (!config.discord.isAllowed(interaction.user.id)) {
    logger.warn('Rejected control button from unauthorized user', {
      userId: interaction.user.id,
      customId: interaction.customId,
    });
    await replySafely(interaction, { content: 'Not authorized. This bot is private.' });
    return;
  }

  const id = interaction.customId;
  logger.info('Control button pressed', { userId: interaction.user.id, customId: id });

  try {
    if (id === 'ctl:refresh') {
      await interaction.deferReply({ ephemeral: true });
      const updated = await dashboard.update({ force: true });
      await interaction.editReply({
        content: updated
          ? '🔄 Dashboard updated.'
          : 'The dashboard is already updating. Try again in a moment.',
      });
      return;
    }

    if (id === 'ctl:restart-opencode') {
      await interaction.deferReply({ ephemeral: true });
      const details = await restartOpenCode(ctx);
      opencode.invalidateService();
      await dashboard.update();
      await interaction.editReply({
        content: [
          '🔧 **OpenCode restarted.**',
          `Local: ${details.url ? `\`${details.url}\`` : 'not reported'}`,
          `Remote: ${details.remote ? `\`${details.remote}\`` : 'not reported'}`,
        ].join('\n'),
      });
      activity.touch('button:restart-opencode');
      return;
    }

    if (id === 'ctl:restart-bot') {
      await interaction.reply({
        content: '🔁 Restarting the bot in 2 seconds. It should be back automatically.',
        ephemeral: true,
      });
      spawn('bash', [path.join(config.paths.root, 'scripts', 'restart-bg.sh')], {
        cwd: config.paths.root,
        detached: true,
        stdio: 'ignore',
        env: process.env,
      }).unref();
      activity.touch('button:restart-bot');
      return;
    }

    if (id === 'ctl:keepawake') {
      await interaction.deferReply({ ephemeral: true });
      await keepalive.start();
      activity.touch('button:keepawake');
      activity.idleNotified = false;
      await interaction.editReply({
        content: [
          '☕ **Keep awake is on.**',
          'The bot keeps an SSH session to this Codespace open and sends a line every 4 minutes. GitHub counts that as activity, so the normal idle timeout is reset.',
          'Codespaces still stop after 12 hours of total runtime. After that, the Start button and the automatic boot steps bring everything back.',
          'Press **Stop Codespace** to stop now, or re-run this button if the session ever drops.',
        ].join('\n'),
      });
      await dashboard.update();
      return;
    }

    if (id === 'ctl:stop-codespace') {
      await interaction.reply({
        content: '⏹️ Stopping the Codespace now. Start it again with the link when needed.',
        ephemeral: true,
      });
      // Stop the keep-awake session first, otherwise it would fight the stop.
      await keepalive.disable().catch((error) => {
        logger.warn('Could not disable keep awake before stopping', {
          error: error.message,
        });
      });
      if (controlsChannel) {
        await controlsChannel
          .send({
            content:
              '⏹️ **Stopping the Codespace** to save resources. ' +
              'Use the **Start / Open Codespace** link when you need it again.',
            allowedMentions: { parse: [] },
          })
          .catch(() => {});
      }
      // Let Discord deliver the reply before the VM goes away.
      setTimeout(() => {
        void stopCodespace().catch((error) => {
          logger.error('Stop Codespace failed', { error: redact(error.message) });
        });
      }, 2_000);
      return;
    }

    await replySafely(interaction, { content: 'Unknown control button.' });
  } catch (error) {
    logger.error('Control button failed', {
      customId: id,
      error: error.stack || error.message,
    });
    await replySafely(interaction, {
      content: `❌ ${redact(error.message).slice(0, 1_500)}`,
    });
  }
}

async function handleInteraction(interaction) {
  if (interaction.isButton()) {
    if (config.discord.isAllowed(interaction.user.id)) activity.touch('button');
    if (interaction.customId.startsWith('perm:')) {
      await broker.handleButton(interaction);
      return;
    }
    if (interaction.customId.startsWith('ctl:')) {
      await handleControlButton(interaction);
      return;
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  if (interaction.guildId !== config.discord.guildId) {
    await replySafely(interaction, {
      content: 'This bot only responds in its configured server.',
    });
    return;
  }

  if (!config.discord.isAllowed(interaction.user.id)) {
    logger.warn('Rejected command from unauthorized user', {
      userId: interaction.user.id,
      command: interaction.commandName,
    });
    await replySafely(interaction, {
      content: 'Not authorized. This bot is private.',
    });
    return;
  }

  activity.touch(`command:${interaction.commandName}`);

  const command = getCommand(interaction.commandName);
  if (!command) {
    await replySafely(interaction, { content: 'Unknown command.' });
    return;
  }

  try {
    await command.execute(interaction, ctx);
  } catch (error) {
    logger.error('Command failed', {
      command: interaction.commandName,
      error: error.stack || error.message,
    });
    await replySafely(interaction, {
      content: `❌ Command failed: ${redact(error.message).slice(0, 1_500)}`,
    });
  }
}

client.on(Events.InteractionCreate, (interaction) => {
  void handleInteraction(interaction).catch((error) => {
    logger.error('Unhandled interaction error', { error: error.stack || error.message });
  });
});

client.on(Events.Error, (error) => {
  logger.error('Discord client error', { error: error.stack || error.message });
  void notify('discord-client-error', `🔴 **Discord client error**\n${redact(error.message)}`, 60_000, {
    components: openCodespaceComponents(),
  });
});

client.on(Events.Warn, (message) => {
  logger.warn('Discord client warning', { message });
});

client.on(Events.ShardDisconnect, (event, shardId) => {
  logger.warn('Discord gateway disconnected', { shardId, code: event?.code });
  void notify(
    'discord-disconnect',
    [
      '🔴 **Discord connection lost**',
      `Shard: ${shardId}`,
      `Code: ${event?.code ?? 'unknown'}`,
      `Reason: ${event?.reason || 'unknown'}`,
      'The bot will keep trying to reconnect.',
    ].join('\n'),
    30_000,
    { components: openCodespaceComponents() },
  );
});

client.on(Events.ShardReconnecting, (shardId) => {
  logger.warn('Discord gateway reconnecting', { shardId });
  void notify('discord-reconnecting', `🟡 **Discord reconnecting**\nShard: ${shardId}`, 30_000);
});

client.on(Events.ShardResume, (shardId, replayedEvents) => {
  logger.info('Discord gateway resumed', { shardId, replayedEvents });
  void notify(
    'discord-resumed',
    `🟢 **Discord connection restored**\nShard: ${shardId}\nReplayed events: ${replayedEvents}`,
    30_000,
  );
});

client.on(Events.ShardError, (error, shardId) => {
  logger.error('Discord gateway error', { shardId, error: error.stack || error.message });
  void notify(
    'discord-shard-error',
    `🔴 **Discord gateway error**\nShard: ${shardId}\n${redact(error.message)}`,
    60_000,
    { components: openCodespaceComponents() },
  );
});

client.once(Events.ClientReady, async (readyClient) => {
  activity.touch('bot-ready');

  logger.info('Connected to Discord', {
    user: readyClient.user.tag,
    userId: readyClient.user.id,
    guildId: config.discord.guildId,
    ownerId: config.discord.ownerId,
    allowedUserIds: config.discord.allowedUserIds,
  });

  logger.info('Runtime configuration', {
    terminalCwd: config.paths.terminalCwd,
    codeCwd: config.code.cwd,
    agent: config.code.agent,
    maxConcurrentTasks: config.code.maxConcurrent,
    terminalTimeoutMs: config.terminal.timeoutMs,
  });

  logger.info('Notification configuration', {
    webhook: Boolean(config.notifications.webhookUrl),
    idleNotifyMinutes: config.notifications.idleNotifyMs / 60_000,
    dashboardIntervalMinutes: config.notifications.dashboardIntervalMs / 60_000,
    heartbeat: Boolean(config.notifications.heartbeatUrl),
    heartbeatIntervalMinutes: config.notifications.heartbeatIntervalMs / 60_000,
  });

  readyClient.user.setPresence({
    status: 'online',
    activities: [{ name: 'the Codespace', type: ActivityType.Watching }],
  });

  if (config.notifications.webhookUrl) {
    void notify(
      'online',
      [
        '🟢 **MOD is online**',
        `User: ${readyClient.user.tag}`,
        `Host: ${process.env.CODESPACE_NAME || os.hostname()}`,
        `PID: ${process.pid}`,
        `Guild: ${config.discord.guildId}`,
        `Authorized users: ${config.discord.allowedUserIds.length}`,
      ].join('\n'),
    );
  }

  if (config.notifications.webhookUrl) {
    try {
      const channelId = await webhook.fetchChannelId();
      if (channelId) {
        const channel = await readyClient.channels.fetch(channelId);
        if (channel?.send && channel?.messages?.fetch) {
          controlsChannel = channel;
        }
      }
    } catch (error) {
      logger.warn('Could not load the dashboard channel; using the webhook dashboard', {
        error: error.message,
      });
    }
  }

  try {
    await keepalive.ensure();
  } catch (error) {
    logger.warn('Could not start the keep-awake session', { error: error.message });
  }

  // Start exactly one read-only SSE monitor before rendering; no SSE event edits Discord directly.
  if (openCodeEventMonitor) await openCodeEventMonitor.stop();
  openCodeEventMonitor = new OpenCodeEventMonitor({
    opencode,
    logger: baseLogger.child('events'),
  });
  openCodeEventMonitor.start();

  dashboard = startDashboard({
    webhook,
    channel: controlsChannel,
    root: config.paths.root,
    intervalMs: config.notifications.dashboardIntervalMs,
    host: process.env.CODESPACE_NAME || os.hostname(),
    cwd: config.code.cwd,
    activeTasks: () => tasks.activeCount,
    maxTasks: () => config.code.maxConcurrent,
    keepAwakeEnabled: () => keepalive.isEnabled(),
    keepAwakeRunning: () => keepalive.isRunning(),
    openCodeActivity: () => openCodeSessionsView(openCodeEventMonitor),
    opencodeHealth: () => opencode.health(),
    logger: baseLogger.child('dashboard'),
    startedAt,
  });

  try {
    await registerCommands({
      token: config.discord.token,
      clientId: config.discord.clientId,
      guildId: config.discord.guildId,
      logger,
    });
  } catch {
    logger.warn('Bot is online but slash command registration failed. Run "npm run deploy" to retry.');
  }
});

let shuttingDown = false;

async function sendIdleNotice(content) {
  if (controlsChannel) {
    try {
      await controlsChannel.send({
        content,
        components: idleComponents(),
        allowedMentions: { parse: [] },
      });
      return true;
    } catch (error) {
      logger.warn('Could not send the idle message to the channel; using the webhook', {
        error: error.message,
      });
    }
  }

  return notify('idle', content, 0, { components: idleFallbackComponents() });
}

let idleTimer = null;
if (config.notifications.idleNotifyMs > 0) {
  idleTimer = setInterval(() => {
    if (activity.idleNotified) return;
    const idleMs = activity.idleMs();
    if (idleMs < config.notifications.idleNotifyMs) return;
    if (tasks.activeCount > 0) return;

    activity.idleNotified = true;
    const interactive = Boolean(controlsChannel);
    void sendIdleNotice(
      [
        `😴 **Nothing to do for ${formatDuration(idleMs)}**`,
        `Last activity: ${activity.lastReason}`,
        `Host: ${process.env.CODESPACE_NAME || os.hostname()}`,
        'OpenCode has no active tasks.',
        interactive
          ? 'GitHub may stop the Codespace after its idle timeout. Use **Keep awake** to keep a GitHub session open, or **Stop Codespace** to stop it now.'
          : 'GitHub may stop the Codespace after its idle timeout. Open it with the link below and run a command to reset the timer.',
      ].join('\n'),
    );
  }, 60_000);
  idleTimer.unref?.();
}

const stopHeartbeat = startHeartbeat({
  url: config.notifications.heartbeatUrl,
  intervalMs: config.notifications.heartbeatIntervalMs,
  logger: baseLogger.child('heartbeat'),
});

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('Shutting down', { signal });

  if (idleTimer) clearInterval(idleTimer);
  dashboard.stop();
  await openCodeEventMonitor?.stop();
  stopHeartbeat();

  if (config.notifications.webhookUrl) {
    await notify(
      'shutdown',
      [
        '⚫ **MOD is shutting down**',
        `Host: ${process.env.CODESPACE_NAME || os.hostname()}`,
        `PID: ${process.pid}`,
        `Signal: ${signal}`,
        'Click **Start / Open Codespace** to start it again. The normal startup steps run automatically.',
      ].join('\n'),
      0,
      { components: openCodespaceComponents() },
    );
  }

  try {
    await client.destroy();
  } catch {
    // Ignore shutdown errors.
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.stack || reason.message : String(reason);
  logger.error('Unhandled promise rejection', { error: message });
  void notify('unhandled-rejection', `🔴 **Unhandled promise rejection**\n${redact(message)}`, 60_000, {
    components: openCodespaceComponents(),
  });
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error: error.stack || error.message });
  void notify('uncaught-exception', `🔴 **Uncaught exception**\n${redact(error.stack || error.message)}`, 60_000, {
    components: openCodespaceComponents(),
  });
});

logger.info('Starting moderation/control bot', {
  node: process.version,
  codeCwd: config.code.cwd,
  terminalCwd: config.paths.terminalCwd,
});

client.login(config.discord.token).catch((error) => {
  logger.error('Discord login failed', { error: error.message });
  void notify('login-failed', `🔴 **Discord login failed**\n${redact(error.message)}`, 0, {
    components: openCodespaceComponents(),
  });
  process.exitCode = 1;
});
