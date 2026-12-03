'use strict';

const { EmbedBuilder } = require('discord.js');

const { redact } = require('../lib/redaction');
const { formatDuration, sleep, splitMessage, truncate } = require('../lib/format');
const { createNotifier } = require('./notifier');
const { autoCommitPush } = require('./git');
const { isRateLimitError } = require('./client');

const MAX_FINAL_EMBED_CHARS = 3_500;

function promptForTask(task, directory) {
  return [
    '[Task assigned through the Discord bot by the Codespace owner]',
    task,
    '',
    `Working directory: ${directory}`,
    '',
    'Complete the task using your normal tools. Do not print, commit, or otherwise expose tokens, API keys, environment variables, or OpenCode configuration. Do not install a second OpenCode instance.',
    'When you finish, reply with a concise plain-text summary of what changed and what you verified. If you are blocked, say exactly what is needed.',
  ].join('\n');
}

function pickToolDetail(input) {
  if (!input || typeof input !== 'object') return '';
  const keys = ['command', 'description', 'filePath', 'path', 'pattern', 'query', 'url', 'prompt'];
  for (const key of keys) {
    if (typeof input[key] === 'string' && input[key].trim()) {
      return truncate(input[key].replace(/\s+/g, ' ').trim(), 180);
    }
  }
  return '';
}

function describeLatestActivity(message) {
  if (!message || !Array.isArray(message.content)) return null;

  for (let index = message.content.length - 1; index >= 0; index -= 1) {
    const item = message.content[index];

    if (item.type === 'tool') {
      const status = item.state?.status ?? 'running';
      const detail = pickToolDetail(item.state?.input);
      return {
        kind: 'tool',
        text: `Tool **${redact(String(item.name ?? 'unknown'))}** (${redact(status)})${detail ? `: ${redact(detail)}` : ''}`,
      };
    }

    if (item.type === 'text' && item.text?.trim()) {
      return { kind: 'text', text: truncate(redact(item.text.trim()), 500) };
    }
  }

  return null;
}

function collectFinalText(messages, startedAt) {
  const relevant = messages
    .filter((message) => (message.time?.created ?? 0) >= startedAt - 1_500)
    .reverse();

  const parts = [];
  let errorText = '';

  for (const message of relevant) {
    if (message.error?.message) errorText = message.error.message;
    if (!Array.isArray(message.content)) continue;
    const text = message.content
      .filter((item) => item.type === 'text' && item.text?.trim())
      .map((item) => item.text.trim())
      .join('\n')
      .trim();
    if (text) parts.push(text);
  }

  return {
    text: parts.slice(-4).join('\n\n').trim(),
    error: errorText,
  };
}

class TaskManager {
  constructor({ client, opencode, broker, config, activity, logger }) {
    this.client = client;
    this.opencode = opencode;
    this.broker = broker;
    this.config = config;
    this.activity = activity;
    this.logger = logger;
    this.jobs = new Map();
    this.starting = 0;
    this.modelPromise = null;
  }

  get activeCount() {
    return this.jobs.size + this.starting;
  }

  async getModel() {
    if (!this.modelPromise) {
      this.modelPromise = this.opencode
        .resolveModel(this.config.code.cwd)
        .catch((error) => {
          this.modelPromise = null;
          throw error;
        });
    }
    return this.modelPromise;
  }

  async start({ task, interaction, channel, ownerId }) {
    if (this.activeCount >= this.config.code.maxConcurrent) {
      throw new Error(
        `There are already ${this.activeCount} coding task(s) running. ` +
          `Wait for one to finish (limit: ${this.config.code.maxConcurrent}).`,
      );
    }

    this.starting += 1;
    this.activity?.touch('task-start');

    try {
      const model = await this.getModel();
      const title = `Discord: ${truncate(task.replace(/\s+/g, ' ').trim(), 80)}`;

      const session = await this.opencode.createSession({
        title,
        directory: this.config.code.cwd,
        agent: this.config.code.agent,
        model,
      });

      if (!session?.id) throw new Error('OpenCode did not return a session ID.');

      const notifier = await createNotifier({
        client: this.client,
        ownerId,
        fallbackChannel: channel,
        logger: this.logger,
      });

      const startEmbed = new EmbedBuilder()
        .setTitle('🧠 OpenCode task started')
        .setColor(0x5865f2)
        .setDescription(truncate(redact(task), 1_800))
        .addFields(
          { name: 'Session', value: `\`${session.id}\``, inline: false },
          {
            name: 'Model',
            value:
              model?.providerID && model?.id
                ? `\`${model.providerID}/${model.id}\``
                : 'OpenCode default',
            inline: true,
          },
          { name: 'Directory', value: `\`${this.config.code.cwd}\``, inline: true },
        )
        .setFooter({
          text:
            notifier.destination === 'DM'
              ? 'Updates and permission requests will arrive here in DM.'
              : 'DM unavailable; updates and permission requests will be posted in the command channel.',
        })
        .setTimestamp(new Date());

      const startMessage = await notifier.send({ embeds: [startEmbed] });

      const startedAt = Date.now();
      const prompt = promptForTask(task, this.config.code.cwd);
      try {
        await this.opencode.sendPrompt(session.id, prompt);
      } catch (error) {
        if (isRateLimitError(error)) {
          const tried = new Set(model ? [`${model.providerID}/${model.id}`] : []);
          let started = false;
          let lastError = error;

          // Keep trying other active, tool-capable models until one accepts it.
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const fallback = await this.opencode
              .resolveModel(this.config.code.cwd, { ignoreConfigured: true, exclude: [...tried] })
              .catch(() => null);
            if (!fallback) break;

            const key = `${fallback.providerID}/${fallback.id}`;
            if (tried.has(key)) break;
            tried.add(key);

            try {
              await this.opencode.switchModel(session.id, fallback);
              await this.opencode.sendPrompt(session.id, prompt);
              model = fallback;
              started = true;
              break;
            } catch (retryError) {
              lastError = retryError;
              if (!isRateLimitError(retryError)) break;
            }
          }

          if (!started) {
            await notifier
              .edit(startMessage, {
                embeds: [
                  new EmbedBuilder()
                    .setTitle('❌ Could not start OpenCode task')
                    .setColor(0xed4245)
                    .setDescription(truncate(redact(lastError.message), 1_800)),
                ],
              })
              .catch(() => {});
            throw lastError;
          }
        } else {
          await notifier
            .edit(startMessage, {
              embeds: [
                new EmbedBuilder()
                  .setTitle('❌ Could not start OpenCode task')
                  .setColor(0xed4245)
                  .setDescription(truncate(redact(error.message), 1_800)),
              ],
            })
            .catch(() => {});
          throw error;
        }
      }

      const job = {
        sessionID: session.id,
        task,
        title,
        startedAt,
        notifier,
        startMessage,
        model,
        ownerId,
        channelId: channel?.id ?? null,
      };

      this.jobs.set(session.id, job);

      void this.monitor(job).catch((error) => {
        this.logger.error('Coding task monitor crashed', {
          sessionID: session.id,
          error: error.message,
        });
        notifier
          .edit(startMessage, {
            embeds: [
              new EmbedBuilder()
                .setTitle('❌ Task monitor failed')
                .setColor(0xed4245)
                .setDescription(truncate(redact(error.message), 1_800)),
            ],
          })
          .catch(() => {});
      });

      this.logger.info('Started OpenCode task', {
        sessionID: session.id,
        model: model ? `${model.providerID}/${model.id}` : 'default',
        destination: notifier.destination,
      });

      return { sessionID: session.id, destination: notifier.destination, model };
    } finally {
      this.starting -= 1;
    }
  }

  async updateProgress(job, elapsedMs, activity) {
    const embed = new EmbedBuilder()
      .setTitle('🧠 OpenCode task running')
      .setColor(0x5865f2)
      .setDescription(truncate(redact(job.task), 1_200))
      .addFields(
        { name: 'Elapsed', value: formatDuration(elapsedMs), inline: true },
        { name: 'Session', value: `\`${job.sessionID}\``, inline: true },
        {
          name: 'Last activity',
          value: activity?.text ? truncate(activity.text, 1_000) : 'Starting OpenCode…',
        },
      )
      .setFooter({ text: 'I will keep working after this message updates.' })
      .setTimestamp(new Date());

    await job.notifier.edit(job.startMessage, { embeds: [embed] }).catch((error) => {
      this.logger.debug('Could not update task progress message', { error: error.message });
    });
  }

  async monitor(job) {
    const { sessionID, startedAt, notifier } = job;

    const deadline = startedAt + this.config.code.timeoutMs;
    let lastProgressAt = 0;
    let consecutiveErrors = 0;
    let idleMessage = null;
    let timedOut = false;

    try {
      while (true) {
        this.activity?.touch('task-active');

        if (Date.now() > deadline) {
          timedOut = true;
          this.logger.warn('OpenCode task timed out; interrupting', { sessionID });
          await this.opencode.interrupt(sessionID).catch((error) => {
            this.logger.debug('Could not interrupt timed-out task', { error: error.message });
          });
          await sleep(2_000);
          break;
        }

        try {
          const [activeIDs, idleMessages, permissions] = await Promise.all([
            this.opencode.getActiveSessionIDs(),
            this.opencode.getMessages(sessionID, { type: 'idle', order: 'desc', limit: 5 }),
            this.opencode.listPermissions(sessionID),
          ]);

          consecutiveErrors = 0;

          for (const permission of permissions) {
            if (permission?.id) {
              await this.broker.ensure({
                sessionID,
                request: permission,
                notifier,
                taskLabel: job.task,
              });
            }
          }

          idleMessage =
            idleMessages.find((message) => (message.time?.created ?? 0) >= startedAt - 1_500) ??
            null;

          if (idleMessage) break;

          const active = activeIDs.has(sessionID);
          const elapsed = Date.now() - startedAt;

          if (active && Date.now() - lastProgressAt >= this.config.code.progressIntervalMs) {
            lastProgressAt = Date.now();
            const latest = await this.opencode.getMessages(sessionID, {
              type: 'assistant',
              order: 'desc',
              limit: 3,
            });
            const activity = describeLatestActivity(latest[0]);
            await this.updateProgress(job, elapsed, activity);
          }

          if (!active && elapsed > 20_000) {
            // The execution never showed up as active and no idle record was
            // written. Ask OpenCode for the session outcome before giving up.
            const info = await this.opencode.getSession(sessionID);
            if (info?.outcome) {
              idleMessage = {
                outcome: info.outcome,
                error: info.error,
                time: { created: Date.now() },
              };
              break;
            }

            const busy = info?.time?.busy;
            const idleAt = info?.time?.idle;
            const looksBusy = typeof busy === 'number' && (!idleAt || busy > idleAt);

            if (!looksBusy && elapsed > 60_000) {
              throw new Error('OpenCode did not start the task. Check that a model is configured.');
            }
          }
        } catch (error) {
          consecutiveErrors += 1;
          this.logger.warn('Task monitor poll failed', {
            sessionID,
            attempt: consecutiveErrors,
            error: error.message,
          });
          if (consecutiveErrors >= 5) throw error;
        }

        await sleep(this.config.code.pollIntervalMs);
      }

      await this.finish(job, { idleMessage, timedOut });
    } finally {
      this.jobs.delete(sessionID);
    }
  }

  async finish(job, { idleMessage, timedOut }) {
    this.activity?.touch('task-finished');
    const outcome = timedOut ? 'interrupted' : (idleMessage?.outcome ?? 'failed');
    const elapsedMs = Date.now() - job.startedAt;

    let final;
    try {
      const messages = await this.opencode.getMessages(job.sessionID, {
        type: 'assistant',
        order: 'desc',
        limit: 12,
      });
      final = collectFinalText(messages, job.startedAt);
    } catch (error) {
      final = { text: '', error: error.message };
    }

    const errorText = final.error || idleMessage?.error?.message || '';
    const rawText = final.text || (outcome === 'succeeded' ? 'OpenCode finished without a text reply.' : 'No result text was produced.');
    const resultText = redact(rawText).trim();
    const errorDisplay = errorText ? redact(String(errorText)).trim() : '';

    const title =
      outcome === 'succeeded'
        ? '✅ Coding task finished'
        : timedOut
          ? '⌛ Coding task timed out and was interrupted'
          : '❌ Coding task failed';

    const color = outcome === 'succeeded' ? 0x57f287 : timedOut ? 0xf0b232 : 0xed4245;

    const description =
      resultText.length > MAX_FINAL_EMBED_CHARS
        ? resultText.slice(0, MAX_FINAL_EMBED_CHARS)
        : truncate(resultText, MAX_FINAL_EMBED_CHARS);

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setColor(color)
      .setDescription(description)
      .addFields(
        { name: 'Duration', value: formatDuration(elapsedMs), inline: true },
        { name: 'Session', value: `\`${job.sessionID}\``, inline: true },
        {
          name: 'Model',
          value:
            job.model?.providerID && job.model?.id
              ? `\`${job.model.providerID}/${job.model.id}\``
              : 'OpenCode default',
          inline: true,
        },
      )
      .setTimestamp(new Date());

    if (outcome === 'succeeded' && this.config.code.autoCommitPush) {
      const git = await autoCommitPush({
        cwd: this.config.code.cwd,
        remote: this.config.code.gitRemote,
        branch: this.config.code.gitBranch,
        message: this.config.code.gitCommitMessage,
      });
      embed.addFields({
        name: 'Git',
        value: truncate(redact(`${git.ok ? (git.pushed ? '✅ ' : 'ℹ️ ') : '⚠️ '}${git.reason}`), 500),
        inline: false,
      });
      this.logger.info('Auto commit/push result', { ok: git.ok, pushed: git.pushed, reason: git.reason });
    }

    if (errorDisplay) {
      embed.addFields({ name: 'Error', value: truncate(errorDisplay, 1_000), inline: false });
    }

    if (resultText.length > MAX_FINAL_EMBED_CHARS) {
      embed.setFooter({ text: 'The rest of the result is in the following messages.' });
    }

    try {
      await job.notifier.edit(job.startMessage, { embeds: [embed], components: [] });
    } catch (error) {
      this.logger.warn('Could not edit the final task message', { error: error.message });
      await job.notifier.send({ embeds: [embed] }).catch(() => {});
    }

    if (resultText.length > MAX_FINAL_EMBED_CHARS) {
      const remainder = resultText.slice(MAX_FINAL_EMBED_CHARS);
      for (const chunk of splitMessage(remainder, 1_900)) {
        await job.notifier.send({ content: chunk }).catch((error) => {
          this.logger.warn('Could not send a result chunk', { error: error.message });
          return null;
        });
      }
    }

    this.logger.info('OpenCode task finished', {
      sessionID: job.sessionID,
      outcome,
      durationMs: elapsedMs,
    });
  }
}

module.exports = { TaskManager, describeLatestActivity, collectFinalText };
