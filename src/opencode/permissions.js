'use strict';

const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');

const { redact } = require('../lib/redaction');
const { truncate } = require('../lib/format');

class PermissionBroker {
  constructor({ opencode, allowedUserIds, logger, timeoutMs = 5 * 60_000 }) {
    this.opencode = opencode;
    this.allowedUserIds = new Set(allowedUserIds ?? []);
    this.logger = logger;
    this.timeoutMs = timeoutMs;
    this.pending = new Map(); // nonce -> record
    this.byRequest = new Map(); // sessionID:requestID -> nonce
    this.resolved = new Set(); // sessionID:requestID already answered
  }

  async ensure({ sessionID, request, notifier, taskLabel }) {
    const requestKey = `${sessionID}:${request.id}`;
    if (this.byRequest.has(requestKey) || this.resolved.has(requestKey)) return;

    const nonce = crypto.randomUUID();
    const record = {
      nonce,
      requestKey,
      sessionID,
      requestId: request.id,
      action: request.action,
      resources: request.resources ?? [],
      taskLabel,
      message: null,
      timer: null,
      resolved: false,
    };

    this.byRequest.set(requestKey, nonce);
    this.pending.set(nonce, record);

    const resources = record.resources
      .map((item) => redact(String(item)))
      .join('\n')
      .slice(0, 1_000);

    const embed = new EmbedBuilder()
      .setTitle('OpenCode needs permission')
      .setColor(0xf0b232)
      .setDescription(
        [
          `**Task:** ${truncate(taskLabel, 200)}`,
          `**Session:** \`${sessionID}\``,
          `**Action:** ${truncate(redact(record.action), 500)}`,
          resources ? `**Resource(s):**\n\`\`\`\n${resources}\n\`\`\`` : null,
          '',
          'This request comes from your OpenCode session. Approve it only if it matches what you asked for.',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .setFooter({ text: 'Only authorized users can answer. Expires in 5 minutes.' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`perm:once:${nonce}`)
        .setLabel('Allow once')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`perm:always:${nonce}`)
        .setLabel('Always allow')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`perm:reject:${nonce}`)
        .setLabel('Deny')
        .setStyle(ButtonStyle.Danger),
    );

    try {
      record.message = await notifier.send({ embeds: [embed], components: [row] });
    } catch (error) {
      this.logger.error('Could not deliver OpenCode permission request to Discord', {
        error: error.message,
      });
    }

    record.timer = setTimeout(() => {
      void this.resolve(nonce, 'reject', { expired: true });
    }, this.timeoutMs);
    record.timer.unref?.();
  }

  async handleButton(interaction) {
    const [prefix, decision, nonce] = interaction.customId.split(':');
    if (prefix !== 'perm' || !nonce) return false;
    if (!['once', 'always', 'reject'].includes(decision)) return false;

    if (!this.allowedUserIds.has(interaction.user.id)) {
      await interaction
        .reply({ content: 'Not authorized. This permission request belongs to another user.', ephemeral: true })
        .catch(() => {});
      return true;
    }

    const record = this.pending.get(nonce);
    if (!record || record.resolved) {
      await interaction
        .reply({ content: 'This permission request has already been handled.', ephemeral: true })
        .catch(() => {});
      return true;
    }

    await interaction.deferUpdate().catch(() => {});
    await this.resolve(nonce, decision, { interaction });
    return true;
  }

  async resolve(nonce, decision, { expired = false } = {}) {
    const record = this.pending.get(nonce);
    if (!record || record.resolved) return;
    record.resolved = true;

    if (record.timer) clearTimeout(record.timer);
    this.pending.delete(nonce);
    this.byRequest.delete(record.requestKey);
    this.resolved.add(record.requestKey);

    try {
      await this.opencode.replyPermission(
        record.sessionID,
        record.requestId,
        decision,
        expired ? 'Permission request expired without a response.' : undefined,
      );
    } catch (error) {
      this.logger.error('Could not send permission reply to OpenCode', {
        sessionID: record.sessionID,
        error: error.message,
      });
    }

    if (!record.message) return;

    const label = expired
      ? '⌛ Permission request expired and was denied.'
      : decision === 'reject'
        ? '❌ Permission denied.'
        : decision === 'always'
          ? '✅ Permission allowed and remembered.'
          : '✅ Permission allowed once.';

    try {
      await record.message.edit({
        embeds: [
          new EmbedBuilder()
            .setTitle('OpenCode permission')
            .setColor(decision === 'reject' || expired ? 0xed4245 : 0x57f287)
            .setDescription(
              `${label}\n**Task:** ${truncate(record.taskLabel, 200)}\n**Session:** \`${record.sessionID}\``,
            ),
        ],
        components: [],
      });
    } catch (error) {
      this.logger.debug('Could not update permission message', { error: error.message });
    }
  }

  async rejectAllForSession(sessionID) {
    const records = [...this.pending.values()].filter((record) => record.sessionID === sessionID);
    await Promise.all(records.map((record) => this.resolve(record.nonce, 'reject')));
  }
}

module.exports = { PermissionBroker };
