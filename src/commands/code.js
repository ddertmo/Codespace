'use strict';

const { EmbedBuilder, SlashCommandBuilder } = require('discord.js');

const { truncate } = require('../lib/format');
const { redact } = require('../lib/redaction');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('code')
    .setDescription('Send a coding task to the local OpenCode installation (authorized users only).')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('task')
        .setDescription('What should OpenCode do?')
        .setRequired(true)
        .setMaxLength(4_000),
    ),

  async execute(interaction, ctx) {
    if (!ctx.config.discord.isAllowed(interaction.user.id)) {
      await interaction.reply({
        content: 'Not authorized. This bot is private.',
        ephemeral: true,
      });
      return;
    }

    const task = interaction.options.getString('task', true).trim();
    if (!task) {
      await interaction.reply({ content: 'The task cannot be empty.', ephemeral: true });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const result = await ctx.tasks.start({
        task,
        interaction,
        channel: interaction.channel,
        ownerId: interaction.user.id,
      });

      const destination =
        result.destination === 'DM'
          ? 'your DMs'
          : 'this channel (the bot could not open a DM)';

      const embed = new EmbedBuilder()
        .setTitle('🚀 Task sent to OpenCode')
        .setColor(0x57f287)
        .setDescription(truncate(redact(task), 1_500))
        .addFields(
          { name: 'Session', value: `\`${result.sessionID}\``, inline: false },
          {
            name: 'Model',
            value:
              result.model?.providerID && result.model?.id
                ? `\`${result.model.providerID}/${result.model.id}\``
                : 'OpenCode default',
            inline: true,
          },
          { name: 'Updates', value: destination, inline: true },
        )
        .setFooter({
          text: 'The bot keeps running in the background. You can send another task if a slot is free.',
        });

      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      ctx.logger.error('Failed to start coding task', { error: error.message });
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('❌ Could not start the task')
            .setColor(0xed4245)
            .setDescription(truncate(redact(error.message), 1_800)),
        ],
      });
    }
  },
};
