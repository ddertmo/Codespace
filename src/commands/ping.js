'use strict';

const { EmbedBuilder, SlashCommandBuilder } = require('discord.js');

const { formatDuration } = require('../lib/format');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check whether the bot is online.')
    .setDMPermission(false),

  async execute(interaction, ctx) {
    const latency = Math.max(0, Math.round(interaction.client.ws.ping));
    const embed = new EmbedBuilder()
      .setTitle('🏓 Pong')
      .setColor(0x57f287)
      .setDescription('The bot is online and connected to Discord.')
      .addFields(
        { name: 'WebSocket latency', value: `${latency} ms`, inline: true },
        { name: 'Bot uptime', value: formatDuration(process.uptime() * 1_000), inline: true },
        { name: 'OpenCode tasks', value: `${ctx.tasks.activeCount} running`, inline: true },
      )
      .setTimestamp(new Date());

    await interaction.reply({ embeds: [embed], ephemeral: true });
  },
};
