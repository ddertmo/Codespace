'use strict';

const { EmbedBuilder, SlashCommandBuilder } = require('discord.js');

const { truncate } = require('../lib/format');
const { redact } = require('../lib/redaction');

const LOOPBACK = ['127.0.0.1', 'localhost', '::1', '[::1]'];

function isLoopback(value) {
  try {
    return LOOPBACK.includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

function routeName(value) {
  try {
    return new URL(value).hostname.split('.')[0];
  } catch {
    return null;
  }
}

/**
 * `/opencode status` — show whether local OpenCode is live and connected to its
 * remote tunnel. Never prints the OpenCode password.
 */
async function buildStatusEmbed(ctx) {
  let info;
  try {
    info = await ctx.opencode.health();
  } catch (error) {
    return new EmbedBuilder()
      .setTitle('🔴 OpenCode is not responding')
      .setColor(0xed4245)
      .setDescription(
        [
          `Local API is unreachable: ${truncate(redact(error.message), 1_000)}`,
          '',
          'Try the **Restart OpenCode** button on the dashboard, or run `npm run boot`. In a terminal: `opencode service restart`.',
        ].join('\n'),
      )
      .setTimestamp(new Date());
  }

  const urls = Array.isArray(info?.urls) ? info.urls.map((value) => String(value)) : [];
  const localUrl =
    urls.find(isLoopback) ||
    (await ctx.opencode.getService().then((service) => service.url).catch(() => null)) ||
    'not reported';
  const remoteUrl = urls.find((value) => /^https:\/\//i.test(value)) || null;
  const remoteRoute = remoteUrl ? routeName(remoteUrl) : null;

  const fields = [
    {
      name: 'Local',
      value: `Connected${info?.version ? ` (v${info.version})` : ''}\n\`${redact(localUrl)}\``,
      inline: true,
    },
    {
      name: 'Remote tunnel',
      value: remoteUrl
        ? `Connected\n\`${remoteRoute}\`\n\`${redact(remoteUrl)}\``
        : 'Not connected',
      inline: true,
    },
  ];

  if (info?.pid) {
    fields.push({ name: 'PID', value: String(info.pid), inline: true });
  }

  return new EmbedBuilder()
    .setTitle('🟢 OpenCode is live')
    .setColor(0x57f287)
    .setDescription(
      remoteUrl
        ? 'Local API is answering and the remote tunnel is connected.'
        : 'Local API is answering, but no remote tunnel is reported.',
    )
    .addFields(...fields)
    .setFooter({ text: 'No secrets are shown. Restart with the dashboard button or /restart.' })
    .setTimestamp(new Date());
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('opencode')
    .setDescription('Check local OpenCode and its remote tunnel.')
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub.setName('status').setDescription('Show whether OpenCode is live and connected remotely.'),
    ),

  async execute(interaction, ctx) {
    if (!ctx.config.discord.isAllowed(interaction.user.id)) {
      await interaction.reply({ content: 'Not authorized. This bot is private.', ephemeral: true });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const embed = await buildStatusEmbed(ctx);
      await interaction.editReply({ embeds: [embed] });
    } catch (error) {
      ctx.logger.error('opencode status failed', { userId: interaction.user.id, error: error.message });
      await interaction.editReply({
        content: `❌ Could not read OpenCode status: ${truncate(redact(error.message), 1_500)}`,
      });
    }
  },
};
