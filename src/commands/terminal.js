'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  SlashCommandBuilder,
} = require('discord.js');

const { formatDuration, truncate } = require('../lib/format');
const { redact } = require('../lib/redaction');
const { runTerminalCommand } = require('../terminal/runner');
const { validateCommand } = require('../terminal/validate');

function safeFence(text) {
  return String(text).replace(/```/g, '``\u200b`');
}

function resultPayload(command, result, cwd) {
  const status = result.timedOut
    ? 'Timed out'
    : result.outputLimitHit
      ? 'Stopped at output limit'
      : result.ok
        ? 'Success'
        : `Failed${result.exitCode === null ? '' : ` (exit ${result.exitCode})`}`;

  const title = result.ok ? '✅ Command finished' : '⚠️ Command finished';
  const output = result.output.trim() ? redact(result.output.trim()) : '(no output)';
  const details = [
    `**$ ${redact(command)}**`,
    `${status} in ${formatDuration(result.durationMs)}${result.truncated ? ' · output truncated' : ''}`,
  ].join('\n');

  const description = `${details}\n\`\`\`\n${truncate(safeFence(output), 3_300)}\n\`\`\``;

  return {
    embeds: [
      new EmbedBuilder()
        .setTitle(title)
        .setColor(result.ok ? 0x57f287 : 0xf0b232)
        .setDescription(truncate(description, 4_000))
        .setFooter({ text: `Working directory: ${redact(cwd)}` })
        .setTimestamp(new Date()),
    ],
    components: [],
  };
}

async function executeCommand(interaction, ctx, validation, editTarget) {
  const cwd = ctx.config.paths.terminalCwd;
  const result = await runTerminalCommand(validation.command, {
    cwd,
    timeoutMs: ctx.config.terminal.timeoutMs,
    maxOutputBytes: ctx.config.terminal.maxOutputBytes,
  });

  ctx.logger.info('Terminal command finished', {
    userId: interaction.user.id,
    command: redact(validation.command),
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    truncated: result.truncated,
    durationMs: result.durationMs,
  });

  await editTarget.editReply(resultPayload(validation.command, result, cwd));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('terminal')
    .setDescription('Run a terminal command inside the Codespace (authorized users only). Use: /terminal command:<cmd>')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('command')
        .setDescription('Command to run in the fixed working directory. Do not type bash first.')
        .setRequired(true)
        .setMaxLength(1_500),
    ),

  async execute(interaction, ctx) {
    if (!ctx.config.discord.isAllowed(interaction.user.id)) {
      await interaction.reply({
        content: 'Not authorized. This bot is private.',
        ephemeral: true,
      });
      return;
    }

    const rawCommand = interaction.options.getString('command', true);
    const validation = validateCommand(rawCommand, {
      maxLength: ctx.config.terminal.maxCommandLength,
    });

    if (!validation.ok) {
      ctx.logger.warn('Blocked terminal command', {
        userId: interaction.user.id,
        reason: validation.reason,
        command: redact(rawCommand),
      });
      await interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setTitle('🚫 Command blocked')
            .setColor(0xed4245)
            .setDescription(truncate(validation.reason, 1_500))
            .addFields({
              name: 'Command',
              value: `\`\`\`\n${truncate(safeFence(redact(rawCommand)), 900)}\n\`\`\``,
            }),
        ],
        ephemeral: true,
      });
      return;
    }

    if (!validation.requiresConfirmation) {
      await interaction.deferReply({ ephemeral: true });
      await executeCommand(interaction, ctx, validation, interaction);
      return;
    }

    const reasonList = validation.reasons.map((reason) => `• ${reason}`).join('\n');
    const confirmEmbed = new EmbedBuilder()
      .setTitle('⚠️ Confirm sensitive command')
      .setColor(0xf0b232)
      .setDescription(
        [
          'This command is considered sensitive and needs explicit confirmation.',
          '',
          '**Command**',
          `\`\`\`\n${truncate(safeFence(redact(validation.command)), 900)}\n\`\`\``,
          '**Why**',
          reasonList,
          '',
          `Working directory: \`${ctx.config.paths.terminalCwd}\``,
        ].join('\n'),
      )
      .setFooter({ text: 'Only the command author can confirm. This prompt expires.' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('terminal:confirm')
        .setLabel('Run command')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('terminal:cancel')
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary),
    );

    const message = await interaction.reply({
      embeds: [confirmEmbed],
      components: [row],
      ephemeral: true,
      fetchReply: true,
    });

    let button;
    try {
      button = await message.awaitMessageComponent({
        filter: (component) => component.user.id === interaction.user.id,
        time: ctx.config.terminal.confirmTimeoutMs,
      });
    } catch {
      await interaction
        .editReply({
          content: '⌛ Confirmation timed out. The command was not run.',
          embeds: [],
          components: [],
        })
        .catch(() => {});
      return;
    }

    if (button.customId === 'terminal:cancel') {
      await button.update({ content: '❌ Command cancelled.', embeds: [], components: [] });
      ctx.logger.info('Terminal command cancelled', {
        userId: interaction.user.id,
        command: redact(validation.command),
      });
      return;
    }

    await button.update({ content: '⏳ Running confirmed command…', embeds: [], components: [] });

    try {
      await executeCommand(interaction, ctx, validation, button);
    } catch (error) {
      ctx.logger.error('Confirmed terminal command failed', {
        userId: interaction.user.id,
        command: redact(validation.command),
        error: error.message,
      });
      await button
        .editReply({
          content: `❌ Command failed: ${truncate(redact(error.message), 1_500)}`,
          embeds: [],
          components: [],
        })
        .catch(() => {});
    }
  },
};
